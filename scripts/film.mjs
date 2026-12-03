#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { prepareProject } from "./project.mjs";
import { mediaEnvironment, requireFfmpeg } from "./media-env.mjs";

function npmCli() {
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

// An OS-owned local IPC name guards the editable project while the renderer is
// reading it. The operating system releases the name if the process exits.
function projectLock(project) {
  const id = createHash("sha256").update(process.platform === "win32" ? project.toLowerCase() : project).digest("hex").slice(0, 24);
  const name = process.platform === "win32" ? "\\\\.\\pipe\\knowledge-video-" + id : path.join(os.tmpdir(), "knowledge-video-" + id + ".sock");
  const lock = createServer(socket => socket.end());
  return new Promise((resolve, reject) => {
    lock.once("error", err => reject(err.code === "EADDRINUSE" ? Error("同一工程正在生成，请等上一轮完成后再运行。") : err));
    lock.listen(name, () => resolve(lock));
  });
}

// HyperFrames mixes tracks without touching loudness. A film with both voice
// and score is mastered to -16 LUFS in two passes; video is copied untouched.
function normalizeLoudness(file, env) {
  const run = args => spawnSync("ffmpeg", ["-hide_banner","-nostdin","-nostats",...args], { env, encoding:"utf8", windowsHide:true });
  const measure = run(["-i",file,"-af","loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json","-f","null","-"]);
  const report = measure.stderr?.match(/\{\s*"input_i"[\s\S]*?\}/);
  if (measure.error || measure.status !== 0 || !report) throw Error(measure.stderr?.trim() || measure.error?.message || "读不出响度测量结果。");
  const m = JSON.parse(report[0]);
  const filter = `loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  const staged = file + ".norm.mp4";
  const apply = run(["-y","-v","error","-i",file,"-af",filter,"-c:v","copy","-c:a","aac","-b:a","192k","-movflags","+faststart",staged]);
  const ok = !apply.error && apply.status === 0 && existsSync(staged) && statSync(staged).size;
  if (ok) renameSync(staged, file);
  else rmSync(staged, { force: true });
  return { ok, detail: apply.error?.message || apply.stderr?.trim() };
}

async function run() {
  const [folder, mode] = process.argv.slice(2);
  if (!folder || !["preview", "full"].includes(mode) || process.argv.length !== 4) throw Error("用法：node film.mjs <工程目录> preview|full");
  if (Number(process.versions.node.split(".")[0]) < 22) throw Error("需要 Node.js 22 或更新版本。");
  const project = realpathSync(path.resolve(folder));
  const cli = npmCli();
  const lock = await projectLock(project);
  try {
    const env = { ...mediaEnvironment(), HYPERFRAMES_PLUGIN_CWD: project, HYPERFRAMES_NO_UPDATE_CHECK: "1" };
    requireFfmpeg(env);
    const { seconds, coverAt, changes, previewEntry, mixed } = prepareProject(project, mode);
    const out = path.join(project, "out");
    mkdirSync(out, { recursive: true });
    const partial = "out/" + mode + "-" + randomUUID() + ".mp4";
    const args = [cli, "exec", "--yes", "--prefer-offline", "--package=hyperframes@0.9.96", "--",
      "hyperframes", "render", ".", "--fps", "30", "--quality", "standard", "--workers", "2", "--output", partial];
    if (previewEntry) args.push("--composition", previewEntry);
    else if (mode === "preview") args.push("--start", "0", "--end", String(Math.min(15, seconds)));
    if (process.platform === "win32") {
      // Windows Chrome commonly lacks the headless BeginFrame transport.
      // Its supported screenshot transport avoids probing every render chunk.
      env.PRODUCER_FORCE_SCREENSHOT ??= "true";
    }
    console.log("已准备可编辑工程，更新 " + changes + " 个文件。正在渲染 " + (mode === "preview" ? Math.min(15, seconds) : seconds) + " 秒。");
    const job = spawnSync(process.execPath, args, { cwd: os.homedir(), env, stdio: "inherit", windowsHide: true });
    if (job.error) throw job.error;
    const generated = path.join(project, partial);
    if (job.status !== 0 || !existsSync(generated) || !statSync(generated).size) throw Error("HyperFrames 未完成渲染。请处理上方错误后重试，已有成片保留。");
    const deliver = path.join(out, mode + ".mp4");
    renameSync(generated, deliver);
    // A failed master leaves the mixed film in place; only its loudness is off.
    if (mixed) {
      try {
        normalizeLoudness(deliver, env);
      } catch (err) {
        console.error("响度归一失败，成片保留但音量可能偏大或偏小：" + err.message + "。");
      }
    }
    console.log(deliver);
    // The cover is the fully revealed opening shot; a failure here must not fail the finished film.
    const cover = path.join(out, "cover.png");
    const still = spawnSync("ffmpeg", ["-y","-v","error","-nostdin","-ss",String(coverAt),"-i",deliver,"-frames:v","1","-update","1",cover], { env, encoding:"utf8", windowsHide:true });
    if (still.error || still.status !== 0 || !existsSync(cover)) console.error("封面截取失败，成片不受影响：" + (still.stderr?.trim() || still.error?.message || "未知原因") + "。可运行 ffmpeg -ss 0.5 -i " + mode + ".mp4 -frames:v 1 cover.png 手动截取。");
    else console.log(cover);
  } finally {
    lock.close();
  }
}

run().catch(err => { console.error(err.message); process.exitCode = 1; });
