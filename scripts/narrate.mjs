import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { mediaEnvironment } from "./media-env.mjs";
import { normalizeSubtitles } from "./project.mjs";

const sampleRate = 24000;
const maxBytes = 24 * 1024 * 1024;
const samplesPerFrame = sampleRate / 30;
const trimEdge = "silenceremove=start_periods=1:start_duration=0.025:start_threshold=-48dB:start_silence=0.035";

// Synthesize in one process. User text travels as JSON over stdin.
const speechCommand = [
  "$ErrorActionPreference = 'Stop'",
  "[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)",
  "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)",
  "try {",
  "$lines = ([Console]::In.ReadToEnd() | ConvertFrom-Json).lines",
  "Add-Type -AssemblyName System.Speech",
  "$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer",
  "try {",
  "  $voice = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN' } | Select-Object -First 1",
  "  if (!$voice) { throw '请在 Windows 语言设置中安装简体中文语音，或使用自备旁白。' }",
  "  $synth.SelectVoice($voice.VoiceInfo.Name)",
  "  $sounds = foreach ($line in $lines) {",
  "    if (!$line) { ''; continue }",
  "    $memory = [IO.MemoryStream]::new()",
  "    try { $synth.SetOutputToWaveStream($memory); $synth.Speak($line); $synth.SetOutputToNull(); [Convert]::ToBase64String($memory.ToArray()) } finally { $memory.Dispose() }",
  "  }",
  "  [Console]::Write((@{voice=$voice.VoiceInfo.Name; sounds=@($sounds)} | ConvertTo-Json -Depth 3 -Compress))",
  "} finally { $synth.Dispose() }",
  "} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }"
].join("\n");

function execute(executable, args, input, env) {
  const result = spawnSync(executable, args, {input, env, windowsHide:true, maxBuffer:maxBytes});
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(executable + "：" + result.stderr.toString("utf8").trim());
  return result.stdout;
}

function pcm(args, audio, env) {
  return execute("ffmpeg", ["-v","error","-nostdin",...args,"-ac","1","-ar",String(sampleRate),"-f","s16le","pipe:1"], audio, env);
}

function windowsSpeech(lines, env) {
  const encoded = Buffer.from(speechCommand,"utf16le").toString("base64");
  const response = execute("powershell.exe", ["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",encoded], Buffer.from(JSON.stringify({lines})), env);
  return JSON.parse(response.toString("utf8").replace(/^\uFEFF/,""));
}

async function mimoSpeech(segments) {
  const key = process.env.MIMO_API_KEY?.trim();
  if (!key) throw Error("MiMo 需要先在当前环境配置 MIMO_API_KEY。");
  const voice = process.env.MIMO_TTS_VOICE?.trim() || "茉莉";
  const sounds = [];
  for (const segment of segments) {
    if (!segment.text) {
      sounds.push("");
      continue;
    }
    let response;
    try {
      response = await fetch("https://api.xiaomimimo.com/v1/chat/completions", {
        method:"POST",
        headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
        redirect:"error",
        signal:AbortSignal.timeout(75000),
        body:JSON.stringify({
          model:"mimo-v2.5-tts",
          messages:[
            {role:"user",content:"用自然的普通话讲解知识，清楚、有交流感，按照原台词和标点说，语速适中。"},
            {role:"assistant",content:segment.text},
          ],
          audio:{format:"wav",voice},
          stream:false,
        }),
      });
    } catch {
      throw Error(segment.name + " 的 MiMo 请求未完成，请检查网络后重试。");
    }
    if (!response.ok) throw Error(segment.name + " 的 MiMo 调用失败（HTTP " + response.status + "）。");
    const body = await response.json().catch(() => null);
    const result = body?.choices?.[0];
    if (result?.finish_reason && result.finish_reason !== "stop") {
      throw Error(segment.name + " 的 MiMo 合成未完整结束。");
    }
    const data = result?.message?.audio?.data;
    if (typeof data !== "string" || !data || data.length > maxBytes) {
      throw Error(segment.name + " 缺少可读取的 MiMo WAV 数据。");
    }
    sounds.push(data);
  }
  return {voice:"MiMo · "+voice,sounds};
}

async function main() {
  const [folder, ...options] = process.argv.slice(2);
  const flags = new Set(options);
  if (!folder || options.length !== flags.size || options.some(flag => !["--subtitles","--mimo"].includes(flag)) || process.platform !== "win32") {
    throw Error("在 Windows 上运行：node narrate.mjs <工程目录> [--subtitles] [--mimo]");
  }
  const project = realpathSync(path.resolve(folder));
  const film = JSON.parse(readFileSync(path.join(project,"film.json"),"utf8").replace(/^\uFEFF/,""));
  if (!Array.isArray(film.scenes) || !film.scenes.length) throw Error("需要包含 scenes 的 film.json。");
  const lengths = film.scenes.map(scene => Math.round(scene.seconds * 30));
  const total = lengths.reduce((a,b) => a+b,0) * samplesPerFrame;
  if (!lengths.every(n => Number.isSafeInteger(n) && n > 0) || total < 60*sampleRate || total > 90*sampleRate) throw Error("分镜总时长须为 60–90 秒。");
  const segments = [];
  let sceneStart = 0;
  for (const [i, scene] of film.scenes.entries()) {
    const frames = lengths[i];
    if (flags.has("--subtitles") && scene.subtitles != null) {
      normalizeSubtitles(scene, frames);
      for (const [index, cue] of scene.subtitles.entries()) {
        const start = Math.round(cue.start * 30), end = Math.round(cue.end * 30);
        segments.push({ name:scene.id + " 第 " + (index + 1) + " 句", start:sceneStart + start,
          length:end - start, text:cue.text.trim().replace(/([，。！？、；])\s*\n\s*/g, "$1"), aligned:true });
      }
    } else {
      const text = scene.voiceover ?? scene.caption;
      if (typeof text !== "string") throw Error(scene.id + " 缺少口播文字。");
      segments.push({ name:scene.id, start:sceneStart, length:frames, text:text.trim() });
    }
    sceneStart += frames;
  }
  const lines = segments.map(segment => segment.text);
  if (!lines.some(Boolean)) throw Error("请填写至少一镜的 voiceover 或 caption。");
  const env = mediaEnvironment();
  const {voice, sounds} = flags.has("--mimo")
    ? await mimoSpeech(segments)
    : windowsSpeech(lines, env);
  const track = Buffer.alloc(total * 2);
  for (const [i, segment] of segments.entries()) {
    if (!segment.text) continue;
    const start = segment.start * samplesPerFrame;
    const samples = segment.length * samplesPerFrame;
    const wav = Buffer.from(sounds[i],"base64");
    const filters = segment.aligned ? [trimEdge, "areverse", trimEdge, "areverse"] : [];
    const decode = () => pcm(["-i","pipe:0", ...(filters.length ? ["-af",filters.join(",")] : [])], wav, env);
    let clip = decode();
    const lead = Math.min(Math.round(sampleRate * (segment.aligned ? .04 : .12)), Math.floor(samples * .05));
    const room = samples - 2*lead;
    const pace = clip.length / (room * 2);
    if (pace > 1) {
      const speed = pace * 1.025;
      if (speed > 1.3) throw Error(segment.name + " 的旁白自然读长约 " + (clip.length/2/sampleRate).toFixed(1) + " 秒，请缩短台词或增加留给它的时间。");
      filters.push("atempo="+speed.toFixed(5));
      clip = decode();
    }
    if (!clip.some(Boolean)) throw Error(segment.name + " 未生成可听见的语音，请检查口播文本与系统音色。");
    if (clip.length > room*2) throw Error(segment.name + " 的旁白未能在分配时间内完整读完。");
    clip.copy(track, (start+lead)*2);
    console.log(segment.name + "  " + (start/sampleRate).toFixed(2) + "s 开始，口播 " + (clip.length/2/sampleRate).toFixed(2) + "s");
  }
  const wave = execute("ffmpeg", ["-v","error","-nostdin","-f","s16le","-ar",String(sampleRate),"-ac","1","-i","pipe:0","-af","loudnorm=I=-18:TP=-2:LRA=7","-ar",String(sampleRate),"-c:a","pcm_s16le","-f","s16le","pipe:1"],track,env);
  if (Math.abs(wave.length - track.length) > 2 * sampleRate / 30) throw Error("旁白导出长度异常，请检查编码器。");
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(36+track.length,4); header.write("WAVEfmt ",8);
  header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22);
  header.writeUInt32LE(sampleRate,24); header.writeUInt32LE(sampleRate*2,28);
  header.writeUInt16LE(2,32); header.writeUInt16LE(16,34); header.write("data",36); header.writeUInt32LE(track.length,40);
  const output = Buffer.concat([header,wave],44+track.length);
  const hash = createHash("sha256").update(output).digest("hex").slice(0,16);
  const assets = path.join(project,"assets");
  mkdirSync(assets,{recursive:true});
  if (path.dirname(realpathSync(assets)) !== project) throw Error("旁白应写入工程的 assets 目录。");
  const relative = "assets/narration-"+hash+".wav", dest = path.join(project,relative);
  if (!existsSync(dest)) {
    const temp = dest+"."+randomUUID()+".tmp";
    writeFileSync(temp,output,{flag:"wx"});
    renameSync(temp,dest);
  } else if (!output.equals(readFileSync(dest))) throw Error("旁白路径已被其他文件占用。");
  console.log((flags.has("--mimo") ? "云端音色：" : "离线音色：") + voice + "\n在 film.json 顶层设置 " + JSON.stringify({narration:relative}));
}

try { await main(); } catch(error) {console.error(error.message); process.exitCode=1;}
