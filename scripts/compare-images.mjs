import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, realpathSync, renameSync, lstatSync } from "node:fs";
import path from "node:path";
import { mediaEnvironment } from "./media-env.mjs";
import { projectFile } from "./project.mjs";
import { escapeHtml } from "./scene.mjs";

function runTool(name, args, env) {
  const run = spawnSync(name, args, { env, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
  if (run.error) throw run.error;
  if (run.status !== 0) throw Error(name + "：" + run.stderr.toString("utf8").trim());
  return run.stdout;
}

function drawPanel(project, item, crop, xOffset, env) {
  if (typeof item?.image !== "string" || typeof item.label !== "string" || !item.label.trim()) {
    throw Error("两张实图各需要 image（工程内相对路径）和 label。");
  }
  const file = projectFile(project, item.image);
  const metadata = runTool("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries",
    "stream=codec_name,width,height", "-of", "json", file], env);
  const stream = JSON.parse(metadata).streams[0];
  if (!stream || !["png","mjpeg"].includes(stream.codec_name)) throw Error("请使用 PNG 或 JPEG 实图：" + item.image);
  const [x,y,w,h] = crop;
  if (x+w > stream.width || y+h > stream.height) throw Error("裁框超出原始像素范围：" + item.image);
  const available = Math.min(360/w, 440/h);
  const scale = available >= 1 ? Math.floor(available) : available;
  const dw = Math.max(1,Math.round(w*scale)), dh = Math.max(1,Math.round(h*scale));
  // Crop in RGB first so subsampled JPEG does not round an odd crop origin to a chroma boundary.
  const filter = "format=rgba,crop=" + [w,h,x,y].join(":") + ":exact=1";
  const png = runTool("ffmpeg", ["-v","error","-nostdin","-noautorotate","-i",file,"-vf",filter,
    "-frames:v","1","-c:v","png","-pix_fmt","rgba","-f","image2pipe","pipe:1"], env);
  const left=xOffset+(360-dw)/2, top=87+(440-dh)/2;
  return '<text x="'+xOffset+'" y="53" font-size="38" font-weight="700">'+escapeHtml(item.label)+'</text>\n' +
    '<rect x="'+xOffset+'" y="81" width="360" height="452" fill="#e2e8de"/>\n' +
    '<image x="'+left+'" y="'+top+'" width="'+dw+'" height="'+dh+'" style="image-rendering:pixelated" xlink:href="data:image/png;base64,'+png.toString("base64")+'"/>';
}

function main() {
  const [folder,recipe] = process.argv.slice(2);
  if (process.argv.length!==4) throw Error("用法：node compare-images.mjs <工程目录> <工程内的对照配方.json>");
  const project=realpathSync(path.resolve(folder));
  const spec=JSON.parse(readFileSync(projectFile(project,recipe),"utf8").replace(/^\uFEFF/,""));
  if (!/^[a-z][a-z0-9-]{0,48}$/.test(spec.id || "") || !Array.isArray(spec.images) || spec.images.length!==2) {
    throw Error("需要英文小写 id 和两项 images。");
  }
  if (!Array.isArray(spec.crop) || spec.crop.length!==4 || !spec.crop.every(Number.isSafeInteger) ||
      spec.crop[0]<0 || spec.crop[1]<0 || spec.crop[2]<1 || spec.crop[3]<1) throw Error("crop 为原始像素 [左, 上, 宽, 高]。");
  const env=mediaEnvironment();
  const panels=spec.images.map((item,i)=>drawPanel(project,item,spec.crop,24+i*397,env));
  const marker="<!-- knowledge-video-maker: pair "+spec.id+" -->";
  const svg=marker+'\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 805 556" font-family="Microsoft YaHei, sans-serif" fill="#155246"><rect width="805" height="556" rx="15" fill="#f3f5ed"/>\n'+panels.join("\n")+"\n</svg>\n";
  const assets=path.join(project,"assets");
  mkdirSync(assets,{recursive:true});
  if (path.dirname(realpathSync(assets))!==project) throw Error("对照图应写入本工程的 assets 目录。");
  const relative="assets/"+spec.id+"-compare.svg", dest=path.join(project,relative);
  const existing=lstatSync(dest,{throwIfNoEntry:false});
  if (existing && (!existing.isFile() || !readFileSync(dest,"utf8").startsWith(marker+"\n"))) throw Error("目标已有其他文件，请换一个 id。");
  const tmp=dest+"."+randomUUID()+".tmp";
  writeFileSync(tmp,svg,{flag:"wx"});
  renameSync(tmp,dest);
  console.log(relative);
}

try { main(); } catch(error) { console.error(error.message); process.exitCode=1; }
