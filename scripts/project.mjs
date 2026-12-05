import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { indexHtml, sceneHtml, lastEntrance, FONT_DIR, FONT_FILES, MUSIC_DIR, SFX_DIR, SFX_FILES } from "./scene.mjs";
import { mediaEnvironment } from "./media-env.mjs";
import { ducking, loudnessOf, resolveScore, snapToGrid } from "./score.mjs";
import { ensureAssets } from "./assets.mjs";
import { analyzeBeats } from "./beats.mjs";

function requireValue(test, message) {
  if (!test) throw new Error(message);
}

const text = value => typeof value === "string" && value.trim().length > 0;
const sha = data => createHash("sha256").update(data).digest("hex");
const readJson = file => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

// 用了主题变量的 SVG 读成文字，由 scene.mjs 内联进画面；其余图片只记路径。
function themedSvg(file) {
  if (!/\.svg$/i.test(file)) return undefined;
  const svg = readFileSync(file, "utf8");
  return /var\(--/.test(svg) ? svg : undefined;
}

// 视频画面的宽高比。夜景的取景框按它收紧；读不到时返回 undefined，取景框退回整个画位。
function videoAspect(file) {
  const probe = spawnSync("ffprobe", ["-v","error","-select_streams","v:0","-show_entries","stream=width,height,sample_aspect_ratio:stream_side_data=rotation","-of","json",file], {env:mediaEnvironment(), encoding:"utf8", windowsHide:true});
  if (probe.error || probe.status !== 0) return undefined;
  const stream = JSON.parse(probe.stdout).streams?.[0];
  const [num, den] = String(stream?.sample_aspect_ratio || "1:1").split(":").map(Number);
  const turn = Math.round(Number(stream?.side_data_list?.find(item => item.rotation != null)?.rotation) || 0);
  const width = Number(stream?.width) * (num > 0 && den > 0 ? num / den : 1), height = Number(stream?.height);
  if (!(width > 0 && height > 0)) return undefined;
  return Math.abs(turn) === 90 ? height / width : width / height;
}

// 随包字体复制进工程的隐藏目录，工程复制给别人时字体跟着走。assets 是素材根目录。
function copyFonts(project, assets) {
  for (const name of FONT_FILES) {
    const target = path.join(project, FONT_DIR, name);
    mkdirSync(path.dirname(target), { recursive: true });
    if (!existsSync(target) || !statSync(target).isFile() || statSync(target).size !== statSync(path.join(assets, "fonts", name)).size) copyFileSync(path.join(assets, "fonts", name), target);
  }
}

// 选定的配乐同样复制进工程的隐藏目录。
function copyScore(project, score, assets) {
  const target = path.join(project, MUSIC_DIR, score.file);
  const source = path.join(assets, "music", score.file);
  mkdirSync(path.dirname(target), { recursive: true });
  if (!existsSync(target) || !statSync(target).isFile() || statSync(target).size !== statSync(source).size) copyFileSync(source, target);
}

// 开了音效时，把随包合成的两声音效复制进工程。
function copySoundEffects(project) {
  for (const name of SFX_FILES) {
    const target = path.join(project, SFX_DIR, name);
    mkdirSync(path.dirname(target), { recursive: true });
    if (!existsSync(target)) copyFileSync(fileURLToPath(new URL("../assets/sfx/" + name, import.meta.url)), target);
  }
}

export function projectFile(project, ref) {
  const inside = filename => {
    const rel = path.relative(project, filename);
    return rel && !path.isAbsolute(rel) && !rel.split(path.sep).includes("..");
  };
  const file = path.resolve(project, ref);
  requireValue(!path.isAbsolute(ref) && inside(file), "请使用工程内的相对文件路径：" + ref);
  requireValue(existsSync(file) && inside(realpathSync(file)) && statSync(file).isFile(), "工程内找不到文件：" + ref);
  return file;
}

export function normalizeSubtitles(scene, duration) {
  const issue = message => scene.id + "：" + message;
  requireValue(scene.visual?.type === "motion" && Array.isArray(scene.subtitles) && scene.subtitles.length, issue("分句字幕用于动态镜头，至少需要一条字幕。"));
  let previousEnd = 0;
  for (const cue of scene.subtitles) {
    requireValue(cue && Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.start >= 0 && text(cue.text), issue("字幕需要 start、end 和 text。"));
    const start = Math.round(cue.start * 30), end = Math.round(cue.end * 30);
    requireValue(start >= previousEnd && start < end && end <= duration, issue("字幕按时间排列，至少显示一帧，不能重叠或超出镜头。"));
    cue.start = start / 30;
    cue.end = end / 30;
    previousEnd = end;
    if (cue.emphasis != null) requireValue(text(cue.emphasis) && cue.text.includes(cue.emphasis), issue("强调词必须出现在本句字幕中。"));
    if (cue.focus != null) {
      requireValue(Array.isArray(cue.focus) && cue.focus.length === 3 &&
        cue.focus.every(value => Number.isFinite(value) && value >= 0 && value <= 100) && cue.focus[2] > 0,
        issue("高亮位置需要 [中心横向百分比, 中心纵向百分比, 直径百分比]。"));
    }
  }
}

function normalizeCamera(visual, duration, issue) {
  requireValue(visual.type === "motion" && Array.isArray(visual.camera) && visual.camera.length, issue("相机需要动态镜头和至少一个相机关键帧。"));
  let previous = -1;
  for (const key of visual.camera) {
    requireValue(key && Number.isFinite(key.at) && key.at >= 0, issue("相机关键帧需要非负的 at。"));
    requireValue([key.x, key.y].every(value => Number.isFinite(value) && value >= 0 && value <= 100), issue("相机坐标 x、y 须是 0–100 的百分比。"));
    requireValue(Number.isFinite(key.zoom) && key.zoom >= 1 && key.zoom <= 3, issue("相机 zoom 须为 1–3 倍。"));
    const frame = Math.round(key.at * 30);
    requireValue((previous >= 0 || frame === 0) && frame > previous && frame < duration, issue("首个相机关键帧从第 0 帧开始，其余在镜头内逐帧递增。"));
    key.at = frame / 30;
    previous = frame;
  }
}

function validate(project, film, assets, note) {
  requireValue(film && text(film.title), "film.json 缺少 title。");
  requireValue(film.byline == null || typeof film.byline === "string", "byline 应为字符串。");
  requireValue(film.theme == null || ["paper", "night"].includes(film.theme), "theme 只支持 paper 或 night。");
  requireValue(film.sfx == null || typeof film.sfx === "boolean", "sfx 应为 true 或 false。");
  requireValue(Array.isArray(film.sources) && film.sources.length, "请在 sources 中列出资料出处。");
  const sourceIds = new Set();
  for (const source of film.sources) {
    requireValue(source && [source.id, source.title, source.url, source.locator].every(text), "每个出处需要 id、title、url 和 locator。");
    requireValue(!sourceIds.has(source.id), "来源 ID 重复：" + source.id);
    sourceIds.add(source.id);
    if (/^https?:\/\//i.test(source.url)) {
      requireValue(new URL(source.url).hostname, "来源 URL 无效：" + source.url);
    } else {
      projectFile(project, source.url);
    }
  }
  requireValue(Array.isArray(film.scenes) && film.scenes.length, "film.json 缺少镜头。");
  const ids = new Set();
  let frames = 0;
  for (const scene of film.scenes) {
    requireValue(scene && typeof scene.id === "string" && /^[a-z][a-z0-9-]{0,62}$/.test(scene.id) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(scene.id), "镜头 ID 使用小写英文开头，后接小写英文字母、数字或连字符。");
    requireValue(!ids.has(scene.id), "镜头 ID 重复：" + scene.id);
    ids.add(scene.id);
    const issue = message => scene.id + "：" + message;
    requireValue(text(scene.headline) && text(scene.caption), issue("需要 headline 和 caption。"));
    requireValue(Number.isFinite(scene.seconds) && scene.seconds >= 1 / 30, issue("时长须至少一帧。"));
    const duration = Math.round(scene.seconds * 30);
    frames += duration;
    scene.seconds = duration / 30;
    requireValue(Array.isArray(scene.sourceIds) && scene.sourceIds.every(id => sourceIds.has(id)), issue("sourceIds 中存在未登记的出处。"));
    const visual = scene.visual;
    if (scene.subtitles != null) normalizeSubtitles(scene, duration);
    if (visual?.camera != null) normalizeCamera(visual, duration, issue);
    if (visual?.layout != null) {
      const portrait = visual?.type === "motion" && visual.layout === "portrait";
      const hero = ["steps", "compare"].includes(visual?.type) && visual.layout === "hero";
      requireValue(portrait || hero, issue("visual.layout 只支持动态镜头的 portrait，或带示意图的 steps、compare 镜头的 hero。"));
      if (hero) requireValue(text(visual.image), issue("hero 大图版式需要工程内的示意图 image。"));
    }
    if (visual?.type === "motion") {
      requireValue(text(visual.video) && (visual.label == null || typeof visual.label === "string"), issue("动态镜头需要工程内视频路径 video，可选短标注 label。"));
      const video = projectFile(project, visual.video);
      // 夜景给不带相机、也不是竖屏画板的动态镜头加取景框，先量素材的宽高比。
      if ((film.theme || "paper") === "night" && visual?.camera == null && visual?.layout !== "portrait") visual.aspect = videoAspect(video);
      visual.video = visual.video.replaceAll("\\", "/");
      continue;
    }
    if (visual?.type === "figure") {
      requireValue(Array.isArray(visual.frames) && visual.frames.length, issue("图解镜头需要至少一个画面状态。"));
      let previousFrame = -1;
      for (const frame of visual.frames) {
        requireValue(frame && Number.isFinite(frame.at) && frame.at >= 0 && text(frame.image) && text(frame.label), issue("图解状态需要 at、image 和 label。"));
        const start = Math.round(frame.at * 30);
        requireValue((previousFrame >= 0 || start === 0) && start > previousFrame && start < duration, issue("图解的首个状态从第 0 帧开始，其余起点在镜头内逐帧递增。"));
        projectFile(project, frame.image);
        const svg = themedSvg(path.resolve(project, frame.image));
        if (svg) frame.imageSvg = svg;
        frame.image = frame.image.replaceAll("\\", "/");
        frame.at = start / 30;
        previousFrame = start;
      }
      continue;
    }
    requireValue(visual && ["steps","bars","compare"].includes(visual.type) && Array.isArray(visual.items) && visual.items.length >= 1 && visual.items.length <= 4, issue("visual 需要 steps、bars 或 compare 与 1–4 项内容。"));
    if (visual.image != null) {
      requireValue(text(visual.image), issue("image 应为工程内的相对路径。"));
      projectFile(project, visual.image);
      const svg = themedSvg(path.resolve(project, visual.image));
      if (svg) visual.imageSvg = svg;
      visual.image = visual.image.replaceAll("\\", "/");
    }
    for (const item of visual.items) {
      requireValue(item && text(item.label) && (item.detail == null || typeof item.detail === "string"), issue("图中每项需要 label，可选 detail。"));
      if (visual.type === "bars") requireValue(Number.isFinite(item.value) && item.value >= 0, issue("条形图 value 必须为非负有限数值。"));
    }
  }
  // 自带曲子：没有配音时先量它的拍点，可靠就让镜头的结束和入场对齐它的小节线和拍点；量不出来就只当铺底。
  const music = resolveMusic(project, film);
  if (music && !film.narration) {
    try {
      const grid = analyzeBeats(music.local);
      // lag 是把跟拍得到的拍点挪到鼓点攻击上的修正量，拍点和小节线都要加上它。
      const played = times => times.filter(time => time + grid.lag >= music.start - 0.02).map(time => +(time + grid.lag - music.start).toFixed(4));
      if (grid.usable) {
        snapToGrid(film, { beats: played(grid.beats), bars: played(grid.bars) });
        music.bpm = grid.bpm;
        // 强拍把握不到 1.25：四个候选相位里最像第一拍的那个只比别的高不到四分之一。拍点是准的，但分不出哪一拍是小节的开头，要说给用户听。
        const clearDownbeat = grid.downbeatConfidence >= 1.25;
        note("自带配乐 " + Number(grid.bpm).toFixed(1) + " BPM，拍点可靠，切点都落在拍上" + (clearDownbeat ? "，镜头已对小节线。" : "。这首曲子的重音不明显，分不出小节的第一拍，切点不一定在乐句的开头；想让卡点更明显，换个起点或换一首重音清楚的曲子。"));
      } else {
        note("自带配乐" + (grid.bpm == null ? "的拍点没量出来（" + grid.reason + "）" : "约 " + Number(grid.bpm).toFixed(1) + " BPM，但拍点不稳") + "，镜头时长按手写的走，它只当铺底。");
      }
    } catch (error) {
      note("自带配乐的拍点没量出来，镜头时长按手写的走：" + error.message);
    }
  }
  // 配乐：没写 music 就按主题从随包曲库选一首。没有配音时，镜头的结束和入场按它的小节线、拍点对齐；有配音时人声是时钟，时长照手写的走。
  const score = resolveScore(film, frames, assets, note);
  if (score && !film.narration) snapToGrid(film, score);
  frames = film.scenes.reduce((sum, scene) => sum + Math.round(scene.seconds * 30), 0);
  requireValue(frames >= 15 * 30 && frames <= 90 * 30, "分镜时长须在 15–90 秒内，当前为 " + (frames / 30) + " 秒。");
  let narration;
  if (film.narration != null) {
    requireValue(text(film.narration), "narration 应为工程内音频文件的相对路径。");
    const file = projectFile(project, film.narration), seconds = audioSeconds(file, "旁白音频");
    requireValue(seconds <= (frames + 1) / 30, "旁白长于影片，请调整分镜时长或重新对齐旁白。");
    narration = { file, seconds };
    film.narration = film.narration.replaceAll("\\", "/");
  }
  if (music) {
    requireValue(music.seconds - music.start >= frames / 30 - 1, "自带配乐从第 " + music.start + " 秒起只剩 " + (music.seconds - music.start).toFixed(1) + " 秒，比影片短；换 start、换曲子，或缩短分镜。");
    if (!music.mute) music.volume = +(Math.min(3.98, Math.max(0.03, 10 ** ((-16 - loudnessOf(music.local)) / 20)))).toFixed(4);
  }
  // 配音和配乐同时有：量出人声的区段，说话时压低配乐。
  if (narration && score) score.duck = ducking(narration.file, narration.seconds, frames / 30, score);
  if (narration && music && !music.mute) music.duck = ducking(narration.file, narration.seconds, frames / 30, { lufs: loudnessOf(music.local) });
  return { seconds: frames / 30, score, music };
}

// film.music 可以是一个路径，或者 { file, start, mute }：start 是从曲子的第几秒开始放；mute 表示只借它的拍点，不把声音放进成片。
function resolveMusic(project, film) {
  if (film.music == null) return null;
  const spec = typeof film.music === "string" ? { file: film.music } : film.music;
  requireValue(spec && typeof spec === "object" && text(spec.file) && (spec.start == null || Number.isFinite(spec.start) && spec.start >= 0) && (spec.mute == null || typeof spec.mute === "boolean"), "music 应为工程内音频的相对路径，或 { file, start, mute } 这样的对象。");
  const local = projectFile(project, spec.file);
  const seconds = audioSeconds(local, "配乐");
  return { file: spec.file.replaceAll("\\", "/"), local, seconds, start: spec.start || 0, mute: Boolean(spec.mute) };
}

// 量音频文件的时长；打不开或没有音轨时报错。
function audioSeconds(file, what) {
  const probe = spawnSync("ffprobe", ["-v","error","-select_streams","a:0","-show_entries","stream=codec_type,duration:format=duration","-of","json",file], {env:mediaEnvironment(), encoding:"utf8", windowsHide:true});
  if (probe.error) throw probe.error;
  requireValue(probe.status === 0, "无法打开" + what + "：" + probe.stderr.trim());
  const metadata = JSON.parse(probe.stdout);
  const track = metadata.streams?.[0];
  const length = Number(track?.duration) || Number(metadata.format?.duration);
  requireValue(track?.codec_type === "audio" && Number.isFinite(length) && length > 0, what + "文件缺少可读取的音轨或时长。");
  return length;
}

function sourceNotes(film, score, music) {
  const blocks = ["# " + film.title + " · 出处与镜头", ""];
  let startFrame = 0;
  const timestamp = frame => {
    const total = Math.floor(frame / 30);
    return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
  };
  for (const scene of film.scenes) {
    const endFrame = startFrame + Math.round(scene.seconds * 30);
    const headline = scene.subtitles ? scene.headline.replace(/\s+/g, " ") : scene.headline;
    blocks.push("## " + timestamp(startFrame) + "–" + timestamp(endFrame) + "　" + headline + "　(" + scene.id + ")", "", scene.caption, "");
    startFrame = endFrame;
    if (scene.voiceover && scene.voiceover !== scene.caption) blocks.push("旁白稿　" + scene.voiceover, "");
    if (scene.visual.type === "motion") {
      const asset = scene.visual.video.split("/").map(encodeURIComponent).join("/");
      blocks.push("- [动态镜头素材](<" + asset + ">)　" + (scene.visual.label || ""));
      if (scene.visual.layout === "portrait") blocks.push("- 主画板　1080×1260 竖屏构图");
      for (const cue of scene.subtitles || []) {
        blocks.push("- 镜内 " + cue.start.toFixed(2) + "–" + cue.end.toFixed(2) + " 秒　" + cue.text.replace(/\s+/g, " "));
      }
      if (scene.visual.camera) {
        const camera = scene.visual.camera.map(({at,x,y,zoom}) => `${at.toFixed(2)} 秒 (${x}%, ${y}%) ×${zoom}`);
        blocks.push("- 相机关键帧　" + camera.join(" → "));
      }
    } else if (scene.visual.type === "figure") {
      for (const frame of scene.visual.frames) {
        const asset = frame.image.split("/").map(encodeURIComponent).join("/");
        blocks.push("- +" + frame.at + " 秒　[" + frame.label.replace(/([\\\[\]])/g, "\\$1") + "](<" + asset + ">)");
      }
    } else {
      for (const item of scene.visual.items) {
        const values = [item.label, item.value, item.detail].filter(value => value !== undefined && value !== "");
        blocks.push("- " + values.join("　"));
      }
    }
    blocks.push("");
    if (!scene.sourceIds.length) blocks.push("创作情景或示意。", "");
    for (const id of scene.sourceIds) {
      const src = film.sources.find(item => item.id === id);
      const link = /^https?:\/\//i.test(src.url) ? new URL(src.url).href : src.url.replaceAll("\\","/").split("/").map(encodeURIComponent).join("/");
      const label = src.title.replace(/([\\\[\]])/g, "\\$1");
      blocks.push("- [" + label + "](<" + link + ">)　" + src.locator);
    }
    blocks.push("");
  }
  if (score) {
    // 许可要求署名（CC BY 4.0），并注明改动；发布时这一行要原样进简介或文案。
    blocks.push("## 配乐", "",
      "- " + score.attribution,
      "- [" + score.title + "](<" + score.url + ">)　[CC BY 4.0](<" + score.licenseUrl + ">)，" + score.bpm + " BPM",
      "- 取原曲 " + score.excerpt.from + " 起约 " + score.excerpt.length + " 秒，截短并把响度调到 " + score.lufs + " LUFS，其余未改动。",
      "- 发布时把第一行署名原样写进视频简介或文案末尾。", "");
  }
  if (music) {
    blocks.push("## 配乐", "",
      "- 自带曲子 `" + music.file + "`，使用条件由使用者自己确认。" + (music.bpm ? "量得 " + Number(music.bpm).toFixed(1) + " BPM，镜头已按它的小节线对齐。" : ""),
      music.mute ? "- 成片里没有这首曲子的声音。发布时在平台里添加这首曲子，让曲子从第 " + music.start + " 秒开始（镜头已经按它的拍点对齐）。"
                  : "- 从曲子的第 " + music.start + " 秒开始放，音量已调到和其他成片一致，结尾两秒淡出。", "");
  }
  if (film.sfx) blocks.push("## 音效", "", "- 镜头切换的划音和条目入场的轻点由随包脚本合成（`assets/sfx/`），不是采样，没有版权问题。", "");
  return blocks.join("\n");
}

function atomicWrite(target, contents) {
  mkdirSync(path.dirname(target), { recursive: true });
  const partial = target + "." + randomUUID() + ".tmp";
  writeFileSync(partial, contents, { flag: "wx" });
  renameSync(partial, target);
}

export function prepareProject(project, mode) {
  const film = readJson(path.join(project, "film.json"));
  const notes = [];
  // 不写主题的老工程保持纸面的原样。
  const look = film.theme || "paper";
  // 夜景要用随包字体，没写 none 的配乐要用曲库：这两种情况才需要素材包；取不到也不拦着出片。
  const assets = look === "night" || film.score !== "none" ? ensureAssets({ log: line => notes.push(line) }) : { root: null };
  const fonts = Boolean(assets.root);
  if (look === "night" && !fonts) notes.push("随包字体没取到，这次夜景用本机字体。");
  const { seconds, score, music } = validate(project, film, assets.root, line => notes.push(line));
  if (look === "night" && fonts) copyFonts(project, assets.root);
  if (score) copyScore(project, score, assets.root);
  if (film.sfx) copySoundEffects(project);
  const manifestPath = path.join(project, ".knowledge-video", "generated.json");
  const previous = existsSync(manifestPath) ? readJson(manifestPath) : {};
  const files = new Map([
    ["index.html", indexHtml(film, seconds, score, music)],
    ["SOURCES.md", sourceNotes(film, score, music)],
    ...film.scenes.map((scene, i) => ["compositions/" + scene.id + ".html", sceneHtml(scene, film.byline, look, i === 0, fonts)]),
  ]);
  const next = { ...previous };
  const changes = [];
  for (const [name, contents] of files) {
    const target = path.join(project, name);
    const intended = sha(contents);
    next[name] = intended;
    if (existsSync(target)) {
      const actual = sha(readFileSync(target));
      if (actual === intended || previous[name] === intended) continue;
      requireValue(actual === previous[name], name + " 有手工编辑，同时新分镜改变了这一文件。请先备份并移走该文件，再从 film.json 生成并合并需要的修改。");
    }
    changes.push([target, contents]);
  }
  for (const [target, contents] of changes) atomicWrite(target, contents);
  let previewEntry;
  let writes = changes.length;
  if (mode === "preview" && sha(readFileSync(path.join(project, "index.html"))) === next["index.html"]) {
    const name = "knowledge-preview.html";
    const target = path.join(project, name);
    const saved = lstatSync(target, { throwIfNoEntry: false });
    // A buyer's custom root or occupied filename continues through the range renderer.
    if (!saved || (saved.isFile() && previous[name] && sha(readFileSync(target)) === previous[name])) {
      const contents = indexHtml(film, Math.min(15, seconds), score, music);
      const hash = sha(contents);
      if (!saved || hash !== previous[name]) {
        if (saved) atomicWrite(target, contents);
        else writeFileSync(target, contents, { flag: "wx" });
        writes++;
      }
      next[name] = hash;
      previewEntry = name;
    }
  }
  if (JSON.stringify(previous) !== JSON.stringify(next)) atomicWrite(manifestPath, JSON.stringify(next, null, 2) + "\n");
  // The cover is the opening shot after all of its rows have arrived and settled.
  const coverAt = Math.min(Math.max(0.5, lastEntrance(film.scenes[0]) + 0.45), Math.min(film.scenes[0].seconds - 0.2, seconds));
  // 配音和随包配乐混在一起时，成片要过一遍响度归一。
  return { seconds, coverAt, files: [...files.keys()], changes: writes, previewEntry, mixed: Boolean(score?.duck || music?.duck), notes };
}
