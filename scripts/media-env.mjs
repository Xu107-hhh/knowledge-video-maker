import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

export function mediaEnvironment() {
  const env = { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" };
  if (process.platform !== "win32") return env;
  const key = Object.keys(env).find(k => k.toLowerCase() === "path") || "Path";
  const config = env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "knowledge-video-maker", "ffmpeg-bin.txt");
  if (config && existsSync(config)) {
    const bin = readFileSync(config, "utf8").trim();
    if (!path.isAbsolute(bin) || /[\r\n]/.test(bin) || !["ffmpeg.exe", "ffprobe.exe"].every(name => statSync(path.join(bin, name), {throwIfNoEntry:false})?.isFile())) {
      throw Error("请在 " + config + " 中填写同时包含 ffmpeg.exe、ffprobe.exe 的单行绝对目录。");
    }
    env[key] = bin + path.delimiter + (env[key] || "");
  }
  for (const dir of (env[key] || "").split(path.delimiter)) {
    const file = path.join(dir, "ffmpeg.exe");
    if (path.isAbsolute(dir) && existsSync(file)) {
      env[key] = path.dirname(realpathSync.native(file)) + path.delimiter + env[key];
      break;
    }
  }
  return env;
}

// Check before the long dependency download, and say how to fix it.
export function requireFfmpeg(env) {
  const config = env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "knowledge-video-maker", "ffmpeg-bin.txt");
  for (const name of ["ffmpeg", "ffprobe"]) {
    const probe = spawnSync(name, ["-version"], { env, encoding: "utf8", windowsHide: true });
    if (probe.error || probe.status !== 0) {
      throw Error([
        "没有找到可运行的 " + name + "。渲染和配音都需要完整版 FFmpeg（含 ffprobe）。",
        "请先把它的 bin 目录加进 PATH；或把这个 bin 目录的绝对路径单行写进 " + (config || "%LOCALAPPDATA%\\knowledge-video-maker\\ffmpeg-bin.txt") + "。",
        "步骤见 first-run.md。",
      ].join("\n"));
    }
  }
}
