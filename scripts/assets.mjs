import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { mediaEnvironment } from "./media-env.mjs";

// 字体和配乐不放在技能里：上架平台限制单个文件不超过 512 KB、整包不超过 3 MB。
// 第一次用到时用 npm 取这个素材包，走使用者自己配置的 npm 源；取回来的 tarball 要和这里写的 SHA-256 一致才用。
const PACK = { name: "knowledge-video-maker-assets", version: "1.2.0", sha256: "4d130b86e5a2bd6108cf9bc18e0d11683ceede045c530a162dfaa70c173836a4" };
const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const hasAssets = root => existsSync(path.join(root, "music", "catalog.json")) && existsSync(path.join(root, "fonts", "NotoSerifSC-Black.woff2"));
const userCache = () => path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), ".cache"), "knowledge-video-maker", "assets", PACK.version);

export function npmCli() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, "node_modules/npm/bin/npm-cli.js"),
    path.join(nodeDir, "../lib/node_modules/npm/bin/npm-cli.js"),
    process.env.npm_execpath,
  ];
  const file = candidates.find(item => item && existsSync(item) && path.basename(item) === "npm-cli.js");
  if (!file) throw Error("找不到 npm，请安装带 npm 的 Node.js 22 或更新版。");
  return file;
}

// 素材根目录是含 fonts/ 和 music/ 的那一级。依次看：环境变量指定的、技能目录里的（完整包）、
// 仓库旁边开发用的、用户目录里先前取回来的。
function nearby() {
  const list = [];
  if (process.env.KNOWLEDGE_VIDEO_ASSETS) list.push({ root: path.resolve(process.env.KNOWLEDGE_VIDEO_ASSETS), status: "指定" });
  list.push({ root: path.join(SKILL, "assets"), status: "技能目录" });
  list.push({ root: path.resolve(SKILL, "..", "knowledge-video-maker-assets", "assets"), status: "开发目录" });
  list.push({ root: userCache(), status: "用户目录" });
  return list.find(item => hasAssets(item.root));
}

// 自己解 tarball：不依赖机器上有没有 tar、是哪一种 tar（Git Bash 里的 GNU tar 会把 C: 当成远程主机）。只认普通文件，目录按路径自动建。
function unpack(tarball, into) {
  const tar = gunzipSync(readFileSync(tarball));
  const base = path.resolve(into) + path.sep;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    const name = header.subarray(0, 100).toString("utf8").replace(/\0[\s\S]*$/, "");
    if (!name) break;
    const size = parseInt(header.subarray(124, 136).toString("utf8").replace(/\0[\s\S]*$/, "").trim(), 8) || 0;
    const kind = header[156];
    const target = path.resolve(into, name);
    if ((kind === 48 || kind === 0) && target.startsWith(base)) {
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, tar.subarray(at + 512, at + 512 + size));
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
}

// 从 npm 取素材包并装进用户目录。KNOWLEDGE_VIDEO_ASSETS_PACKAGE 指向一个本地的 tarball 时不走网络（离线安装用）。
function download(env) {
  const cache = path.dirname(userCache());
  mkdirSync(cache, { recursive: true });
  const work = mkdtempSync(path.join(cache, "fetch-"));
  try {
    const local = process.env.KNOWLEDGE_VIDEO_ASSETS_PACKAGE;
    let tarball = local ? path.resolve(local) : path.join(work, PACK.name + "-" + PACK.version + ".tgz");
    if (!local) {
      const pack = spawnSync(process.execPath, [npmCli(), "pack", PACK.name + "@" + PACK.version, "--pack-destination", work, "--loglevel", "error", "--fetch-retries", "1", "--fetch-retry-mintimeout", "1000", "--fetch-retry-maxtimeout", "5000", "--fetch-timeout", "20000", ...(process.env.KNOWLEDGE_VIDEO_REGISTRY ? ["--registry", process.env.KNOWLEDGE_VIDEO_REGISTRY] : [])], { cwd: os.homedir(), env, encoding: "utf8", windowsHide: true });
      if (pack.error || pack.status !== 0 || !existsSync(tarball)) throw Error("npm 没有取到素材包。" + (pack.stderr?.trim() ? "npm 的报错：" + pack.stderr.trim().slice(0, 300) : ""));
    }
    const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");
    if (digest !== PACK.sha256) throw Error("取回来的素材包校验不符（SHA-256 对不上），没有使用。");
    const unpacked = path.join(work, "package", "assets");
    unpack(tarball, work);
    if (!hasAssets(unpacked)) throw Error("素材包里没有预期的字体和曲库，没有使用。");
    // 先在旁边放好，再整个换进去：中途出错不会留下半个目录。
    const staged = path.join(cache, "assets-" + randomUUID());
    renameSync(unpacked, staged);
    rmSync(userCache(), { recursive: true, force: true });
    renameSync(staged, userCache());
    return userCache();
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// 拿到素材根目录；没有就取一次。取不到也不抛错，返回 root 为 null 和原因，调用方降级。
export function ensureAssets({ fetch = true, log = () => {} } = {}) {
  const found = nearby();
  if (found) return { ...found, root: realpathSync(found.root) };
  if (!fetch) return { root: null, status: "missing", detail: "素材包还没取到。" };
  try {
    const root = download(mediaEnvironment());
    log("已取回素材包（随包字体和配乐），存在 " + path.dirname(root) + "。");
    return { root, status: "fetched" };
  } catch (error) {
    return { root: null, status: "missing", detail: error.message + " 联网后可重试：node scripts/assets.mjs" };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = ensureAssets({ log: console.log });
  if (result.root) console.log("素材在：" + result.root + "（来自" + result.status + "）");
  else {
    console.error(result.detail);
    process.exitCode = 1;
  }
}
