// 核对生成出来的工程：镜头切点是否落在配乐的小节线上、条目入场和图解状态是否落在拍点上、署名有没有写进 SOURCES.md。
// 用法：node 核对生成.js <工程目录> <仓库里的 catalog.json>
const fs = require("fs");
const path = require("path");

const [project, catalogPath] = process.argv.slice(2);
const FPS = 30;
const read = name => fs.readFileSync(path.join(project, name), "utf8");
const film = JSON.parse(read("film.json"));
const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
const index = read("index.html");

const audio = index.match(/<audio[^>]*>/g) || [];
console.log("音轨元素：");
for (const tag of audio) console.log("  " + tag.replace(/data-automation='([^']{0,160})[^']*'/, "data-automation='$1…'"));

const clips = [...index.matchAll(/<div id="host-([a-z0-9-]+)" class="clip"[^>]*data-start="([\d.]+)" data-duration="([\d.]+)"/g)]
  .map(m => ({ id: m[1], start: Number(m[2]), duration: Number(m[3]) }));
const scoreTag = audio.find(tag => /id="score"/.test(tag));
const track = scoreTag ? catalog.tracks.find(item => scoreTag.includes("/" + item.file)) : null;
console.log(`\n选中的曲：${track ? track.id + "（" + track.bpm + " BPM，拍点强度 " + track.pulse + "）" : "无配乐"}`);
const nearest = (values, target) => values.reduce((best, value) => Math.abs(value - target) < Math.abs(best - target) ? value : best, values[0]);

let frame = 0;
console.log("\n镜头　　手写秒　实际秒　切点帧　最近小节线帧　差　条目入场（秒，括号里是离最近拍点的毫秒数）");
let worstBar = 0, worstBeat = 0, beatCount = 0;
for (const [i, clip] of clips.entries()) {
  const authored = film.scenes[i].seconds;
  const cut = Math.round((clip.start + clip.duration) * FPS);
  let line = `${clip.id.padEnd(12)} ${authored.toFixed(2).padStart(6)} ${clip.duration.toFixed(2).padStart(7)} ${String(cut).padStart(6)}`;
  if (track) {
    const bar = Math.round(nearest(track.bars, cut / FPS) * FPS);
    worstBar = Math.max(worstBar, Math.abs(bar - cut));
    line += ` ${String(bar).padStart(12)} ${String(cut - bar).padStart(3)}`;
  }
  const html = read("compositions/" + clip.id + ".html");
  const beatsIn = [...html.matchAll(/data-beat="([\d.]+)"/g)].map(m => Number(m[1])).filter(Boolean);
  const framesIn = [...html.matchAll(/class="clip figure-state" data-start="([\d.]+)"/g)].map(m => Number(m[1])).filter(Boolean);
  const parts = [];
  for (const value of [...beatsIn, ...framesIn]) {
    if (!track) continue;
    const local = clip.start + value;
    const beat = nearest(track.beats, local);
    worstBeat = Math.max(worstBeat, Math.abs(beat - local) * 1000);
    beatCount++;
    parts.push(value.toFixed(3) + "(" + Math.round((local - beat) * 1000) + ")");
  }
  console.log(line + "　" + parts.join(" "));
}
console.log(`\n合计 ${(frameOf(clips) / FPS).toFixed(2)} 秒；切点离小节线最多差 ${worstBar} 帧；${beatCount} 个入场或图解状态离拍点最多差 ${worstBeat.toFixed(1)} 毫秒`);
function frameOf(list) {
  return list.reduce((sum, clip) => sum + Math.round(clip.duration * FPS), 0);
}
const sources = read("SOURCES.md");
const at = sources.indexOf("## 配乐");
console.log("\nSOURCES.md 配乐一节：\n" + (at >= 0 ? sources.slice(at) : "（没有）"));
