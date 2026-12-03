// 把 剪片段.py 写出的条目合成仓库里的曲库目录 assets/music/catalog.json。
// 用法：node 合成曲库.js <条目目录> <输出的 catalog.json>
const fs = require("fs");
const path = require("path");

const [dir, out] = process.argv.slice(2);
const tracks = fs.readdirSync(dir).filter(f => /\.json$/.test(f)).sort().map(f => {
  const { check, ...entry } = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  return entry;
});
const catalog = {
  license: "CC-BY-4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
  artist: "Scott Buckley",
  attribution: "'{title}' by Scott Buckley - released under CC-BY 4.0. www.scottbuckley.com.au",
  tracks,
};
fs.writeFileSync(out, JSON.stringify(catalog, null, 1) + "\n");
for (const track of tracks) {
  console.log(track.id.padEnd(16), String(track.bpm).padStart(6), "BPM", "拍点强度", track.pulse, "主题", track.themes.join("/"), "情绪", track.moods.join("、"), "时长", track.seconds, "LUFS", track.lufs, "峰", track.true_peak_db);
}
console.log(tracks.length + " 首 →", out, fs.statSync(out).size, "字节");
