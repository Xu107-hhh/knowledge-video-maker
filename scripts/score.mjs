import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { mediaEnvironment } from "./media-env.mjs";

const FPS = 30;
const UP_BIAS = 0.08; // 手写的镜头结束时间正好在两根小节线中间时，取后面那根
const MAX_SHRINK = 0.5; // 对小节线时，一个镜头最多比手写的时长短半秒
const TOTAL = [15 * FPS, 90 * FPS];

function requireValue(test, message) {
  if (!test) throw new Error(message);
}

function hash(text) {
  return [...text].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) >>> 0, 7);
}

// 选定配乐。film.music 是自带的曲子，照旧用，不卡点；film.score 是 "none"、曲库里的编号，或不写（按主题自动选一首）。
// assets 是素材根目录；素材包没取到（assets 为 null）时自动选曲静默跳过，只在 note 里说一声，指定了编号才报错。
export function resolveScore(film, frames, assets, note = () => {}) {
  requireValue(film.score == null || typeof film.score === "string", "score 应为曲库里的曲目编号（见 references/music.md）或 none。");
  if (film.score === "none") return null;
  if (film.music) {
    requireValue(film.score == null, "music 和 score 只写一个：自带曲子写 music，用随包曲库写 score。");
    return null;
  }
  if (!assets) {
    requireValue(film.score == null, "素材包没取到，用不了曲库里的曲目。联网后运行 node scripts/assets.mjs 取回素材，或把 score 写成 none。");
    note("素材包没取到，这部片不加配乐。联网后运行 node scripts/assets.mjs 可以取回随包字体和配乐。");
    return null;
  }
  // 素材包的 music/catalog.json 记着每首的出处、拍点和小节线（相对片段开头，单位秒），曲子在同一个目录里。
  const catalog = JSON.parse(readFileSync(path.join(assets, "music", "catalog.json"), "utf8").replace(/^\uFEFF/, ""));
  const look = film.theme || "paper";
  let track;
  if (film.score == null) {
    // 同一主题下合用的曲目里按标题选一首：同一部片每次生成的相同，不同标题各不相同。
    const fit = catalog.tracks.filter(item => item.themes.includes(look) && item.seconds >= (frames + FPS) / FPS);
    requireValue(fit.length, "曲库里没有适合 " + look + " 主题、又够长的曲目，请用 score 指定编号或写 none。");
    track = fit[hash(film.title) % fit.length];
  } else {
    track = catalog.tracks.find(item => item.id === film.score);
    requireValue(track, "曲库里没有编号为 " + film.score + " 的曲目，可用编号见 references/music.md。");
  }
  requireValue(track.seconds >= (frames + FPS) / FPS, "配乐《" + track.title + "》只有 " + track.seconds + " 秒，比影片短；换一首、把 score 写成 none，或缩短分镜。");
  return { ...track, attribution: catalog.attribution.replace("{title}", track.title), licenseUrl: catalog.licenseUrl };
}

const gridFrames = times => [...new Set((times || []).map(time => Math.round(time * FPS)))].filter(Boolean).sort((a, b) => a - b);

// 没有配音时配乐是全片的时钟：每个镜头在小节线上结束，条目入场和图解状态落在拍点上。
export function snapToGrid(film, track) {
  const bars = gridFrames(track.bars);
  if (!bars.length) return;
  const beats = gridFrames(track.beats);
  const authored = film.scenes.map(scene => Math.round(scene.seconds * FPS));
  const plan = [];
  const starts = [];
  const ends = [];
  let start = 0;
  for (const [i] of film.scenes.entries()) {
    plan.push((plan[i - 1] || 0) + authored[i]);
    const target = plan[i] + UP_BIAS * FPS;
    let end = bars.reduce((best, bar) => Math.abs(bar - target) < Math.abs(best - target) ? bar : best, bars[0]);
    // 缩短超过半秒，或者短到放不下一帧，就改成本镜头之内、不比半秒更短的那根小节线。
    if (plan[i] - end > MAX_SHRINK * FPS || end <= start) end = bars.find(bar => bar > start && bar >= plan[i] - MAX_SHRINK * FPS) ?? end;
    starts.push(start);
    ends.push(end);
    start = end;
  }
  const total = () => ends[ends.length - 1];
  // 总长出了 15–90 秒：先把最后一镜加长到 15 秒；超长则从后往前，把缩短不超半秒的镜头各退回一根小节线。
  if (total() < TOTAL[0]) {
    const later = bars.find(bar => bar >= TOTAL[0]);
    if (later != null) ends[ends.length - 1] = later;
  }
  for (let i = film.scenes.length - 1; i >= 0 && total() > TOTAL[1]; i--) {
    let back;
    for (const bar of bars) {
      if (bar >= ends[i]) break;
      if (bar > starts[i] && plan[i] - bar <= MAX_SHRINK * FPS) back = bar;
    }
    if (back == null) continue;
    const shift = ends[i] - back;
    ends[i] = back;
    for (let j = i + 1; j < film.scenes.length; j++) {
      starts[j] -= shift;
      ends[j] -= shift;
    }
  }
  film.scenes.forEach((scene, i) => {
    scene.seconds = (ends[i] - starts[i]) / FPS;
    scene.beats = beats.filter(beat => beat > starts[i] && beat < ends[i]).map(beat => (beat - starts[i]) / FPS);
    // 图解状态落在它之后（或正好）的第一拍上；挤不下就整个镜头保持手写的时间。
    if (scene.visual?.type !== "figure") return;
    let previous = -1;
    const snapped = scene.visual.frames.map((frame, k) => {
      const authoredFrame = starts[i] + Math.round(frame.at * FPS);
      const hit = k === 0 ? authoredFrame : beats.find(beat => beat >= authoredFrame - 1 && beat > previous);
      previous = hit ?? authoredFrame;
      return previous;
    });
    if (snapped.every((value, k) => value < ends[i] && (k === 0 || value > snapped[k - 1]))) {
      scene.visual.frames.forEach((frame, k) => { frame.at = (snapped[k] - starts[i]) / FPS; });
    }
  });
}

function ffmpegProbe(args, env) {
  const probe = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-vn", ...args, "-f", "null", "-"], { env, encoding: "utf8", windowsHide: true });
  if (probe.error) throw probe.error;
  requireValue(probe.status === 0, "无法读取旁白音频：" + probe.stderr.trim());
  return probe.stderr;
}

// 整体响度（LUFS）；量不出来按 -20 算。
export function loudnessOf(file) {
  const found = [...ffmpegProbe(["-i", file, "-af", "ebur128"], mediaEnvironment()).matchAll(/I:\s*(-?[\d.]+)\s*LUFS/g)];
  return found.length ? Number(found[found.length - 1][1]) : -20;
}

// 有配音时量出人声的响度和说话的区段，给配乐写一条音量轨：说话时比人声低 11 dB；
// 停顿超过 1.3 秒才回升到比人声低 5 dB（更短的空隙保持压低，免得配乐在句间喘气）。track.lufs 是配乐自己的响度。
export function ducking(narration, narrationSeconds, seconds, track) {
  const env = mediaEnvironment();
  const levelText = ffmpegProbe(["-i", narration, "-af", "volumedetect,ebur128"], env);
  const last = (text, pattern) => {
    const found = [...text.matchAll(pattern)];
    return found.length ? Number(found[found.length - 1][1]) : NaN;
  };
  const measured = last(levelText, /I:\s*(-?[\d.]+)\s*LUFS/g);
  const voice = Number.isFinite(measured) ? measured : -20;
  const peak = last(levelText, /max_volume:\s*(-?[\d.]+)\s*dB/g);
  // 安静的门槛取人声峰值往下 25 dB：旁白轻也能量出停顿。
  const threshold = Math.max(-60, Math.min(-25, (Number.isFinite(peak) ? peak : 0) - 25));
  const silence = [];
  let opened;
  for (const match of ffmpegProbe(["-i", narration, "-af", `silencedetect=noise=${threshold.toFixed(1)}dB:d=0.3`], env).matchAll(/silence_(start|end):\s*(-?[\d.]+)/g)) {
    if (match[1] === "start") opened = Math.max(0, Number(match[2]));
    else if (opened != null) {
      silence.push([opened, Number(match[2])]);
      opened = undefined;
    }
  }
  if (opened != null) silence.push([opened, narrationSeconds]);
  const speech = [];
  let cursor = 0;
  for (const [from, to] of silence) {
    if (from > cursor) speech.push([cursor, Math.min(from, narrationSeconds)]);
    cursor = Math.max(cursor, to);
  }
  if (cursor < narrationSeconds) speech.push([cursor, narrationSeconds]);
  const gain = db => 10 ** (db / 20);
  const quiet = gain(voice - 11 - track.lufs);
  const open = gain(voice - 5 - track.lufs);
  // 片头先按回升的音量进；说话时压低；只有回升以后，下一句之前才需要再写一个“保持回升”的点。
  let lifted = true;
  const points = [{ t: 0, v: +open.toFixed(4) }];
  const add = (time, value) => {
    const t = Math.max(time, points[points.length - 1].t + 0.03);
    if (t <= seconds) points.push({ t: +t.toFixed(3), v: +value.toFixed(4) });
  };
  speech.forEach(([from, to], i) => {
    const last = i === speech.length - 1;
    if (lifted) add(from - 0.12, open);
    add(from + 0.04, quiet);
    lifted = false;
    if (last || speech[i + 1][0] - to > 1.3) {
      add(to + 0.3, quiet);
      add(to + 1.0, open);
      lifted = true;
    }
  });
  return { voice, threshold, speech, points, json: JSON.stringify({ version: 1, lanes: [{ target: "volume", points }] }) };
}
