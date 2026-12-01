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
