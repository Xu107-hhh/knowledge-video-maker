export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function barScale(items) {
  const largest = Math.max(...items.map(item => item.value));
  if (largest === 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(largest));
  return [1, 2, 5, 10].map(step => step * magnitude)
    .find(bound => Number.isFinite(bound) && bound >= largest) ?? largest;
}

// 全片主题。paper 是浅色纸面，night 是深色夜景；示意图用主题变量取色后两套通用。
const LOOKS = {
  paper: {
    steps:   { paper: "#f1f4ed", ink: "#173a34", accent: "#00715a", pale: "#d2e6d5", muted: "#5c6b66", card: "#ffffff", rgb: "0,113,90" },
    bars:    { paper: "#142e48", ink: "#f5f5e9", accent: "#f5ad60", pale: "#36516b", muted: "#9db4c8", card: "#1d3a57", rgb: "245,173,96" },
    compare: { paper: "#f7eee2", ink: "#402820", accent: "#a64023", pale: "#e9d5be", muted: "#8a6a5c", card: "#ffffff", rgb: "166,64,35" },
    figure:  { paper: "#f1f4ed", ink: "#173a34", accent: "#00715a", pale: "#d2e6d5", muted: "#5c6b66", card: "#ffffff", rgb: "0,113,90" },
  },
  night: {
    steps:   { paper: "#0a1322", ink: "#f6efe3", accent: "#f2c15c", pale: "#ffffff12", muted: "#9aa9b8", card: "#15243a", rgb: "242,193,92" },
    bars:    { paper: "#0a1322", ink: "#f6efe3", accent: "#f2c15c", pale: "#ffffff1c", muted: "#9aa9b8", card: "#15243a", rgb: "242,193,92" },
    compare: { paper: "#0a1322", ink: "#f6efe3", accent: "#ff8a5c", pale: "#ffffff12", muted: "#9aa9b8", card: "#15243a", rgb: "255,138,92" },
    figure:  { paper: "#0a1322", ink: "#f6efe3", accent: "#f2c15c", pale: "#ffffff12", muted: "#9aa9b8", card: "#15243a", rgb: "242,193,92" },
  },
};

const GRAIN = "data:image/svg+xml;utf8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="260" height="260"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`);

// 固定种子的星点：同一镜每次生成的一样。
function stars(id) {
  let state = [...id].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) >>> 0, 7);
  const rnd = () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296;
  return Array.from({ length: 46 }, () => {
    const [x, y, r, o, d] = [rnd(), rnd(), rnd(), rnd(), rnd()];
    return `<circle cx="${(20 + x * 1040).toFixed(0)}" cy="${(30 + y * 1860).toFixed(0)}" r="${(0.8 + r * 1.2).toFixed(2)}" opacity="${(0.14 + o * 0.46).toFixed(2)}" style="--d:${(d * 3.4).toFixed(2)}s"/>`;
  }).join("");
}

// 质感层：暗角和胶片颗粒，夜景用。视频在上面的镜头不带星点，暗角也轻一些。
const lookLayer = (scene, { twinkles = true } = {}) => `<div class="look" aria-hidden="true">${twinkles ? `<svg viewBox="0 0 1080 1920" preserveAspectRatio="none">${stars(scene.id)}</svg>` : ""}<i class="vignette${twinkles ? "" : " soft"}"></i><i class="grain"></i></div>`;
const lookCss = scene => `
    .look { position:absolute; inset:0; overflow:hidden; pointer-events:none; }
    .look svg { position:absolute; inset:0; width:100%; height:100%; }
    .look circle { fill:#fff; animation: twinkle-${scene.id} 3.4s ease-in-out var(--d) infinite; }
    @keyframes twinkle-${scene.id} { 50% { opacity:.06 } }
    .look .vignette { position:absolute; inset:0; background: radial-gradient(115% 85% at 50% 42%, transparent 52%, rgba(3,7,14,.6) 100%); }
    .look .vignette.soft { background: radial-gradient(115% 85% at 50% 45%, transparent 60%, rgba(3,7,14,.42) 100%); }
    .look .grain { position:absolute; inset:-200px; opacity:.10; mix-blend-mode:overlay;
      background: url("${GRAIN}") 0 0 / 260px 260px; animation: grain-${scene.id} .4s steps(4) infinite; }
    @keyframes grain-${scene.id} { to { transform: translate(-104px, -78px) } }
`;

// 随包字体在工程里的位置，由 project.mjs 复制过去。
export const FONT_DIR = ".knowledge-video/fonts";
export const FONT_FILES = ["NotoSerifSC-Black.woff2", "NotoSansSC-Regular.woff2", "NotoSansSC-Bold.woff2"];
// 选定的随包配乐同样复制到工程的隐藏目录里。
export const MUSIC_DIR = ".knowledge-video/music";
const fontFace = (family, file, weight) => `    @font-face { font-family: ${family}; src: url("${FONT_DIR}/${file}") format("woff2"); font-weight: ${weight}; font-display: block; }\n`;
// 随包字体没取到时不写 @font-face，字形直接落到后面的本机字体，不会出现等字体加载的空档。
const fontFaces = fonts => fonts ? fontFace("FilmSerif", "NotoSerifSC-Black.woff2", 900) + fontFace("FilmSans", "NotoSansSC-Regular.woff2", 400) + fontFace("FilmSans", "NotoSansSC-Bold.woff2", 700) : "";

const nightCss = (scene, fonts) => `
${fontFaces(fonts)}    #root[data-look="night"] { font-family: FilmSans, FilmChinese, sans-serif; background:
        radial-gradient(880px 600px at 88% 3%, rgba(242,193,92,.17), transparent 70%),
        radial-gradient(820px 560px at 2% 99%, rgba(72,196,182,.14), transparent 70%),
        linear-gradient(180deg, #0d1829 0%, #0a1322 55%, #070d19 100%); }
    [data-look="night"] .heading { font-family: FilmSerif, FilmChinese, sans-serif; font-weight:900; letter-spacing:.012em; line-height:1.24;
      text-shadow: 0 0 26px rgba(var(--accent-rgb), .26), 0 0 3px rgba(var(--accent-rgb), .24); }
    [data-look="night"] .rule { width:152px; height:3px; margin:30px 0 36px;
      background: linear-gradient(90deg, rgb(var(--accent-rgb)), rgba(var(--accent-rgb), 0)); box-shadow: 0 0 18px rgba(var(--accent-rgb), .5); }
    [data-look="night"] .illustration, [data-look="night"] .figure-state svg { filter: drop-shadow(0 0 30px rgba(var(--accent-rgb), .24)) drop-shadow(0 24px 36px rgba(0,0,0,.5)); }
    [data-look="night"] .cell { background: linear-gradient(180deg, rgba(255,255,255,.09), rgba(255,255,255,.035));
      border: 1px solid rgba(var(--accent-rgb), .28); border-left: 5px solid rgb(var(--accent-rgb)); border-radius: 16px;
      box-shadow: inset 0 1px 0 rgba(255,255,255,.08), 0 14px 40px rgba(0,0,0,.38), 0 0 42px rgba(var(--accent-rgb), .09); }
    [data-look="night"] .compare .cell { border-left: 1px solid rgba(var(--accent-rgb), .28); border-top: 3px solid rgb(var(--accent-rgb)); }
    [data-look="night"] .row-title { font-weight:700; }
    [data-look="night"] .hero .row-title { font-size:37px; }
    [data-look="night"] .detail { color: rgba(255,255,255,.74); }
    [data-look="night"] .compare .diagram-row:nth-child(2) .cell { background: linear-gradient(180deg, rgba(var(--accent-rgb), .24), rgba(var(--accent-rgb), .10));
      border-color: rgba(var(--accent-rgb), .62); box-shadow: inset 0 1px 0 rgba(255,255,255,.10), 0 14px 40px rgba(0,0,0,.38), 0 0 48px rgba(var(--accent-rgb), .22); }
    [data-look="night"] .bars .cell { border:0; border-radius:0; background:transparent; box-shadow:none; }
    [data-look="night"] .scale { border-bottom-color: rgba(255,255,255,.14); }
    [data-look="night"] .track { border-radius: 9px; }
    [data-look="night"] .fill { border-radius: 9px; box-shadow: 0 0 22px rgba(var(--accent-rgb), .45); }
    [data-look="night"] .caption { color: #f1ebdf; text-shadow: 0 2px 16px rgba(0,0,0,.55); }
    [data-look="night"] .figure-state figcaption { text-shadow: 0 0 18px rgba(var(--accent-rgb), .35); }
    [data-look="night"] .credit { color: rgba(var(--accent-rgb), .82); }
${lookCss(scene)}`;

// 动态镜头的夜景：标题和正文同样用随包字体，底色与其他镜头一致。取景框把素材自带的底色围成有意的边界。
// 根元素上的规则写成 #root[data-look="night"]：渲染器改写选择器后，这样才稳定压过 #root。
const motionNightCss = (scene, fonts) => `
${fontFaces(fonts)}    #root[data-look="night"] { --accent-rgb: 242,193,92; font-family: FilmSans, KnowledgeChinese, "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
      background:
        radial-gradient(880px 600px at 88% 3%, rgba(242,193,92,.17), transparent 70%),
        radial-gradient(820px 560px at 2% 99%, rgba(72,196,182,.14), transparent 70%),
        linear-gradient(180deg, #0d1829 0%, #0a1322 55%, #070d19 100%); }
    #root[data-look="night"] .title { font-family: FilmSerif, KnowledgeChinese, "Microsoft YaHei", sans-serif; font-weight:900; letter-spacing:.01em; line-height:1.2;
      text-shadow: 0 0 26px rgba(var(--accent-rgb), .26), 0 0 3px rgba(var(--accent-rgb), .22); }
    #root[data-look="night"] .subtitle { border-top-color: rgba(255,255,255,.16); }
    #root[data-look="night"] .label { color: rgba(var(--accent-rgb), .88); }
    #root[data-look="night"] .credit { color: rgba(var(--accent-rgb), .82); }
    .frame { position:absolute; overflow:hidden; border-radius:32px;
      box-shadow: 0 0 0 2px rgba(var(--accent-rgb), .22), 0 26px 64px rgba(0,0,0,.5), 0 0 56px rgba(var(--accent-rgb), .12); }
    .frame .picture { left:0; top:0; width:100%; height:100%; }
${lookCss(scene)}`;

// 视频按比例放进画位时上下或左右会留边，取景框按素材的宽高比收紧到画面本身；量不到宽高比就围住整个画位。
function framedVideo(video, { left, top, width, height }, aspect) {
  const w = aspect > 0 ? Math.min(width, height * aspect) : width, h = aspect > 0 ? w / aspect : height;
  const px = value => (Math.abs(value) < 0.05 ? 0 : value).toFixed(1);
  const style = `left:${px(left + (width - w) / 2)}px;top:${px(top + (height - h) / 2)}px;width:${px(w)}px;height:${px(h)}px`;
  return `<div class="frame" style="${style}">${video}</div>`;
}

// 示意图里用到主题变量（var(--…)）时内联进页面，线条和填色才能跟着主题走；其余示意图仍当图片。
const themedSvg = svg => /var\(--/.test(svg);
function inlineSvg(svg, node, className) {
  const esc = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let body = svg.replace(/<\?xml[^>]*>\s*/i, "").replace(/<!DOCTYPE[^>]*>/i, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/gi, "").trim();
  // 同一页里会放多个示意图，id 前面加上镜头名，避免互相引用错。
  for (const id of new Set([...body.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]))) {
    body = body.replace(new RegExp(`\\bid="${esc(id)}"`, "g"), `id="${node}-${id}"`)
      .replace(new RegExp(`url\\(#${esc(id)}\\)`, "g"), `url(#${node}-${id})`)
      .replace(new RegExp(`href="#${esc(id)}"`, "g"), `href="#${node}-${id}"`);
  }
  return body.replace(/<svg\b([^>]*)>/i, (_, attrs) => `<svg${attrs.replace(/\s(?:width|height|class|style|role)="[^"]*"/g, "")} class="${className}" role="img">`);
}

const imageUrl = file => escapeHtml(file.split("/").map(encodeURIComponent).join("/"));

function captionText({text,emphasis}) {
  if (!emphasis) return escapeHtml(text);
  const first = text.indexOf(emphasis);
  return escapeHtml(text.slice(0,first)) + "<strong>" + escapeHtml(emphasis) + "</strong>" + escapeHtml(text.slice(first+emphasis.length));
}

// 相机推近写成 CSS 关键帧，不依赖 GSAP 和联网：每个关键帧是那一刻的机位，到下一个关键帧之间用一条平滑的 S 形缓动过渡
// （和原来 power2.inOut 观感相近，停住和到位的帧逐像素一致），所以"同一个机位写两次"就是停住。
function cameraCss(scene, node, keys) {
  const transform = ({x,y,zoom}) => {
    const limit = (zoom - 1) * 50;
    const pan = point => Math.min(limit, Math.max(-limit, (50 - point) * zoom));
    return `translate(${pan(x).toFixed(3)}%,${pan(y).toFixed(3)}%) scale(${zoom})`;
  };
  const frames = keys.map(key => `${(key.at / scene.seconds * 100).toFixed(3)}% { transform:${transform(key)}; animation-timing-function:cubic-bezier(.45,0,.55,1) }`);
  return `    #${node}-camera { transform:${transform(keys[0])}; animation:camera-${scene.id} ${scene.seconds}s linear both; }
    @keyframes camera-${scene.id} { ${frames.join("\n      ")}
      100% { transform:${transform(keys[keys.length - 1])} } }
`;
}

// 入场动效：标题升起、字幕浮现。片头第一镜不做入场，第一帧就是完整画面，当封面也好看。
const riseCss = (scene, opening) => opening ? "" : `
    .title { animation:rise-${scene.id} .45s cubic-bezier(.2,.75,.2,1) both; }
    @keyframes rise-${scene.id} { from { opacity:0; transform:translateY(34px) } to { opacity:1; transform:none } }
    .label { animation:rise-${scene.id} .4s ease-out .3s both; }
    .caption { animation:rise-${scene.id} .4s ease-out .45s both; }
`;

function timedMotionScene(scene, byline, node, look, opening, fonts) {
  const h = escapeHtml;
  const night = look === "night";
  const camera = scene.visual.camera;
  const portrait = scene.visual.layout === "portrait";
  const localFont = camera || portrait;
  // 夜景下不带相机、也不是竖屏画板的动态镜头加取景框；那两种画面是铺满后羽化的，没有可见的边。
  const framed = night && !camera && !portrait;
  const cues = scene.subtitles || [{ start:0, end:scene.seconds, text:scene.caption }];
  const subtitles = [], marks = [];
  for (const [index,cue] of cues.entries()) {
    const duration = (Math.round(cue.end * 30) - Math.round(cue.start * 30)) / 30;
    const time = `data-start="${cue.start}" data-duration="${duration}"`;
    subtitles.push(`<div id="${node}-sub-${index+1}" class="clip subtitle" ${time} data-track-index="2"><p>${captionText(cue)}</p></div>`);
    if (cue.focus) {
      const [x,y,width] = cue.focus;
      marks.push(`<div id="${node}-mark-${index+1}" class="clip mark" ${time} data-track-index="3" style="--x:${x}%;--y:${y}%;--width:${width}%"><div class="ring"></div></div>`);
    }
  }
  const video = `<video id="${node}-motion" class="clip picture" src="${imageUrl(scene.visual.video)}" muted playsinline data-start="0" data-duration="${scene.seconds}" data-track-index="1"></video>`;
  return `<template>
  <style>
${localFont ? `    @font-face { font-family:KnowledgeChinese; font-weight:400;
      src:local("Microsoft YaHei"),local("Noto Sans CJK SC"); }
    @font-face { font-family:KnowledgeChinese; font-weight:700;
      src:local("Microsoft YaHei Bold"),local("Noto Sans CJK SC Bold"); }
` : ""}    #root { position:absolute; inset:0; overflow:hidden; background:${night ? "#0a1322" : "#111e2d"}; color:#fff4e2;
      font-family:${localFont ? "KnowledgeChinese" : '"Microsoft YaHei","Noto Sans CJK SC"'},sans-serif; }
    .title { position:absolute; top:146px; left:76px; right:88px; margin:0; font-size:88px;
      font-weight:800; letter-spacing:-.038em; line-height:1.12; text-wrap:balance; white-space:pre-line; }
    .stage { position:absolute; left:24px; top:366px; width:1032px; height:1009px; }
    .picture { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }
    .subtitle { position:absolute; left:76px; right:88px; top:1392px; min-height:132px;
      border-top:2px solid #486371; color:#fff4e2; }
    .subtitle p { margin:20px 0 0; font-size:57px; font-weight:650; line-height:1.25;
      letter-spacing:-.02em; white-space:pre-line; overflow-wrap:anywhere; text-wrap:balance; }
    .subtitle strong { color:#ffcf88; font-weight:800; }
    .subtitle p { animation:cue-${scene.id} .26s ease-out both; }
    @keyframes cue-${scene.id} { from { opacity:0; transform:translateY(16px) } to { opacity:1; transform:none } }
    .mark { position:absolute; z-index:2; pointer-events:none; left:var(--x); top:var(--y);
      width:var(--width); aspect-ratio:1; transform:translate(-50%,-50%); }
    .ring { width:100%; height:100%; border-radius:50%; box-sizing:border-box;
      border:4px solid #ffcf88; animation:acknowledge-${scene.id} .35s ease-out both; }
    @keyframes acknowledge-${scene.id} { from { opacity:0;transform:scale(1.12); } to { opacity:1;transform:scale(1); } }
    .credit { position:absolute; left:76px; right:88px; bottom:157px; color:#9fb3be; font-size:27px; }
${night ? motionNightCss(scene, fonts) : ""}${riseCss(scene, opening)}${camera ? `    .stage { overflow:hidden;
      mask-image:linear-gradient(transparent,#000 6%,#000 93%,transparent),
        linear-gradient(90deg,transparent,#000 4%,#000 96%,transparent);
      mask-composite:intersect; }
    .camera-frame { position:absolute; inset:0; transform-origin:50% 50%; }
    .picture { object-fit:cover; }
    .subtitle { top:1440px; }
${cameraCss(scene, node, camera)}` : ""}${portrait ? `    .title { z-index:1; top:122px; left:76px; right:94px; font-size:80px; }
    .stage { left:0; top:276px; width:1080px; height:1260px; overflow:hidden;
      mask-image:linear-gradient(transparent,#000 6%,#000 90%,transparent);
      mask-composite:add; }
    .picture { object-fit:cover; }
    .subtitle { z-index:2; top:1456px; min-height:140px; border:0; }
    .subtitle p { margin-top:12px; text-shadow:0 2px 8px #111e2d; }
    .credit { z-index:2; }
` : ""}  </style>
  <div id="root" data-look="${look}" data-composition-id="${node}" data-no-timeline data-width="1080" data-height="1920">
    <h1 class="title">${h(scene.headline)}</h1>
    <div class="stage">
      ${camera ? `<div id="${node}-camera" class="camera-frame">${video}</div>` : framed ? framedVideo(video, { left:0, top:0, width:1032, height:1009 }, scene.visual.aspect) : video}
      ${marks.join("\n")}
    </div>
    ${subtitles.join("\n")}
    ${byline ? `<footer class="credit">${h(byline)}</footer>` : ""}
    ${night ? lookLayer(scene, { twinkles: false }) : ""}
  </div>
</template>\n`;
}

export function sceneHtml(scene, byline, look = "paper", opening = false, fonts = false) {
  const h = escapeHtml;
  const { type, items = [] } = scene.visual;
  const hero = scene.visual.layout === "hero";
  const night = look === "night";
  const node = `shot-${scene.id}`;
  if (scene.subtitles || scene.visual.camera || scene.visual.layout === "portrait") return timedMotionScene(scene, byline, node, look, opening, fonts);
  if (type === "motion") {
    const label = scene.visual.label ? `<p class="label">${h(scene.visual.label)}</p>` : "";
    const video = `<video id="${node}-motion" class="clip picture" src="${imageUrl(scene.visual.video)}" muted playsinline data-start="0" data-duration="${scene.seconds}" data-track-index="1"></video>`;
    return `<template>
  <style>
    #root { position:absolute; inset:0; background:${night ? "#0a1322" : "#111e2d"}; color:#f4efe1; font-family:"Microsoft YaHei","Noto Sans CJK SC",sans-serif; }
    .title { position:absolute; top:210px; left:88px; right:95px; margin:0; font-size:${Array.from(scene.headline).length > 17 ? 71 : 85}px; line-height:1.17; letter-spacing:-.035em; text-wrap:balance; }
    .picture { position:absolute; left:40px; top:440px; width:1000px; height:978px; object-fit:contain; }
    .label { position:absolute; left:88px; right:96px; top:1415px; margin:0; color:#b1ddcf; font-size:36px; line-height:1.35; }
    .caption { position:absolute; left:88px; right:96px; top:${label ? 1484 : 1440}px; margin:0; font-size:48px; line-height:1.45; }
    .credit { position:absolute; left:88px; bottom:151px; color:#afc0c2; font-size:27px; }
${night ? motionNightCss(scene, fonts) : ""}${riseCss(scene, opening)}  </style>
  <div id="root" data-look="${look}" data-composition-id="${node}" data-no-timeline data-width="1080" data-height="1920">
    <h1 class="title">${h(scene.headline)}</h1>
    ${night ? framedVideo(video, { left:40, top:440, width:1000, height:978 }, scene.visual.aspect) : video}
    ${label}<p class="caption">${h(scene.caption)}</p>
    ${byline ? `<footer class="credit">${h(byline)}</footer>` : ""}
    ${night ? lookLayer(scene, { twinkles: false }) : ""}
  </div>
</template>\n`;
  }
  const theme = LOOKS[look][type];
  const max = type === "bars" ? barScale(items) : 0;
  const axis = type === "bars" ? `<div class="scale"><span>0</span><span>${h(max)}</span></div>` : "";
  const rowBeats = [];
  const rows = items.map((item, i) => {
    const detail = item.detail ? `<div class="detail">${h(item.detail)}</div>` : "";
    const numeric = type === "bars" ? `<b class="reading">${h(item.value)}</b>` : "";
    const bar = type === "bars" ? `<div class="track"><div class="fill" style="width:${(item.value / max * 100).toFixed(2)}%"></div></div>` : "";
    // 条目依次入场。镜头里有拍点时，入场挪到它之后（或正好）的第一拍上，并给入场动画留出时间。
    const nominal = Math.min(scene.seconds * .56, 3.5) * i / Math.max(1, items.length - 1);
    const hit = i && scene.beats?.length ? scene.beats.find(value => value >= nominal - .03) : undefined;
    const beat = (hit != null && hit <= scene.seconds - .4 ? hit : nominal).toFixed(3);
    rowBeats.push(Number(beat));
    // 整行一直占着位置；第二行起在拍点上整块入场，读的人视线跟着拍子走。
    return `    <div id="${node}-item-${i + 1}" class="clip diagram-row" data-beat="${beat}" data-start="0" data-duration="${scene.seconds}" data-track-index="${i + 1}" style="--n:${i}; --beat:${beat}s">
      <div class="cell"><div class="row-title"><strong>${h(item.label)}</strong>${numeric}</div>${bar}${detail}</div>
    </div>`;
  }).join("\n");
  let visual;
  const CROSS = .15;
  if (type === "figure") {
    const frames = scene.visual.frames;
    const labeled = frames.some(frame => frame.label);
    // 图解状态在切换的那一拍前后各 0.15 秒交叉淡化，中点正好是拍点；最后一个状态不淡出。
    const states = frames.map((frame, i) => {
      const start = i === 0 ? 0 : Math.max(0, frame.at - CROSS);
      const end = Math.round((frames[i + 1]?.at ?? scene.seconds) * 30) / 30 + (i + 1 < frames.length ? CROSS : 0);
      const art = frame.imageSvg ? inlineSvg(frame.imageSvg, `${node}-${i + 1}`, "figure-art") : `<img alt="" src="${imageUrl(frame.image)}">`;
      return `<figure id="${node}-frame-${i + 1}" class="clip figure-state" data-start="${start}" data-duration="${(end - start).toFixed(3)}" data-track-index="${i + 1}" style="--hold:${(end - start - .3).toFixed(3)}s">
        ${art}${frame.label ? `<figcaption>${h(frame.label)}</figcaption>` : ""}
      </figure>`;
    });
    visual = `<div class="figure-stage${labeled ? " labeled" : ""}">${states.join("\n")}</div>`;
  } else {
    const image = scene.visual.image ? (scene.visual.imageSvg ? inlineSvg(scene.visual.imageSvg, node, "illustration") : `<img class="illustration" alt="" src="${imageUrl(scene.visual.image)}">`) : "";
    visual = `${image}${axis}<div class="diagram">${rows}</div>`;
  }
  // 字幕在最后一个条目到位之后浮现；片头第一镜的标题、示意图和字幕直接可见，条目第二项起仍按拍点入场。
  const lastEntrance = type === "figure" ? scene.visual.frames[scene.visual.frames.length - 1].at : Math.max(...rowBeats);
  const captionAt = Math.min(Math.max(.4, lastEntrance + .2), Math.max(.3, scene.seconds - 1.2));
  return `<template>
  <style>
    @font-face { font-family: FilmChinese; src: local("Microsoft YaHei"), local("Microsoft YaHei UI"), local("Noto Sans CJK SC"), local("PingFang SC"); }
    #root { position:absolute; inset:0; box-sizing:border-box; background:${theme.paper}; color:${theme.ink};
      font-family:FilmChinese, sans-serif; --ink:${theme.ink}; --accent:${theme.accent}; --pale:${theme.pale}; --accent-rgb:${theme.rgb}; --muted:${theme.muted}; --card:${theme.card}; }
    #root * { box-sizing:border-box }
    .sheet { position:absolute; left:108px; right:132px; top:200px; bottom:270px; display:flex; flex-direction:column; justify-content:safe center; }
    .sheet > * { flex:none; }
    .heading { font-size:${Array.from(scene.headline).length > 17 ? 72 : 90}px; letter-spacing:-.04em; line-height:1.2; font-weight:900; margin:0; overflow-wrap:anywhere; text-wrap:balance; }
    .rule { height:9px; width:84px; background:var(--accent); margin:28px 0; }
    .illustration { display:block; width:100%; flex:0 1 280px; min-height:170px; height:auto; object-fit:contain; object-position:center; margin:0 0 24px }
    .figure-stage { position:relative; flex:0 1 760px; min-height:400px; }
    .figure-state { position:absolute; inset:0; margin:0; }
    .figure-state img, .figure-state svg { display:block; width:100%; height:100%; object-fit:contain; }
    .figure-stage.labeled img, .figure-stage.labeled svg { height:calc(100% - 86px); }
    .figure-state figcaption { position:absolute; bottom:0; width:100%; font-size:40px; line-height:1.15; color:var(--accent); text-wrap:balance; }
    .figure-state:first-child { animation:fadeout-${scene.id} .3s ease-in var(--hold) forwards; }
    .figure-state ~ .figure-state { animation:fadein-${scene.id} .3s ease-out both, fadeout-${scene.id} .3s ease-in var(--hold) forwards; }
    .figure-state:last-child { animation:none; }
    .figure-state ~ .figure-state:last-child { animation:fadein-${scene.id} .3s ease-out both; }
    @keyframes fadein-${scene.id} { from { opacity:0 } to { opacity:1 } }
    @keyframes fadeout-${scene.id} { from { opacity:1 } to { opacity:0 } }
    .diagram { display:grid; gap:18px; }
    .diagram-row { position:relative; }
    .cell { position:relative; padding:18px 22px; border-left:6px solid var(--accent); background:var(--pale); }
    .steps .diagram-row ~ .diagram-row .cell, .compare .diagram-row ~ .diagram-row .cell,
    .bars .diagram-row ~ .diagram-row .reading, .bars .diagram-row ~ .diagram-row .detail { animation:pop-${scene.id} .36s cubic-bezier(.2,.8,.2,1) var(--beat) both; }
    .hero .diagram-row ~ .diagram-row .cell { animation-name:lift-${scene.id}; }
    @keyframes pop-${scene.id} { from { opacity:0; transform:translateX(-26px) } to { opacity:1; transform:none } }
    @keyframes lift-${scene.id} { from { opacity:0; transform:translateY(26px) } to { opacity:1; transform:none } }
    .steps .cell { margin-left:calc(var(--n) * 17px); }
    .compare .cell { padding:20px 26px; background:transparent; border-top:2px solid var(--accent); border-left:0; }
    .compare .diagram-row:nth-child(2) .cell { background:var(--pale); }
    .row-title { display:flex; justify-content:space-between; align-items:baseline; gap:12px; font-size:44px; line-height:1.28; }
    .row-title strong { min-width:0; overflow-wrap:anywhere; }
    .row-title b { color:var(--accent); font-size:50px; line-height:1; font-weight:700; font-variant-numeric:tabular-nums; }
    .detail { font-size:40px; line-height:1.38; margin-top:6px; overflow-wrap:anywhere; }
    .bars .cell { border:0; padding:8px 0; background:transparent; }
    .scale { display:flex; justify-content:space-between; font-size:34px; font-variant-numeric:tabular-nums; padding-bottom:6px; border-bottom:2px solid var(--pale); margin-bottom:12px; }
    .track { height:18px; background:var(--pale); margin-top:8px; }
    .fill { background:var(--accent); height:100%; transform-origin:left; animation:measure-${scene.id} .7s ease-out var(--beat) both; }
    @keyframes measure-${scene.id} { from { transform:scaleX(0) } to { transform:scaleX(1) } }
    .hero .illustration { flex:0 1 760px; min-height:440px; height:auto; margin:0 0 26px; }
    .hero .diagram { grid-auto-flow:column; grid-auto-columns:1fr; gap:14px; }
    .hero .diagram-row { display:flex; }
    .hero .cell { flex:1; padding:14px 18px; border-left-width:5px; }
    .hero .row-title { font-size:38px; }
    .hero .detail { display:none; }
    .hero.steps .cell { margin-left:0; }
    .hero.compare .cell { padding:14px 18px; }
    .hero .caption { margin-top:24px; }
    .caption { font-size:48px; line-height:1.45; margin:36px 0 0; max-width:840px; overflow-wrap:anywhere; }
    .credit { position:absolute; bottom:172px; left:108px; right:132px; font-size:28px; color:${theme.accent}; }
${night ? nightCss(scene, fonts) : ""}${opening ? "" : `    .heading { animation:rise-${scene.id} .46s cubic-bezier(.2,.75,.2,1) both; }
    .rule { transform-origin:left; animation:draw-${scene.id} .5s cubic-bezier(.2,.75,.2,1) .06s both; }
    .illustration { transform-origin:50% 50%; animation:settle-${scene.id} .55s ease-out both; }
    .caption { animation:rise-${scene.id} .4s ease-out var(--caption-at) both; }
    @keyframes rise-${scene.id} { from { opacity:0; transform:translateY(34px) } to { opacity:1; transform:none } }
    @keyframes draw-${scene.id} { from { transform:scaleX(0) } to { transform:scaleX(1) } }
    @keyframes settle-${scene.id} { from { opacity:0; transform:scale(1.04) } to { opacity:1; transform:none } }
`}  </style>
  <div id="root" data-look="${look}" data-composition-id="${node}" data-no-timeline data-width="1080" data-height="1920">
    <main class="sheet ${type}${hero ? " hero" : ""}" style="--caption-at:${captionAt.toFixed(3)}s">
      <h1 class="heading">${h(scene.headline)}</h1><div class="rule"></div>
      ${visual}
      <p class="caption">${h(scene.caption)}</p>
    </main>
    ${byline ? `<footer class="credit">${h(byline)}</footer>` : ""}
    ${night ? lookLayer(scene) : ""}
  </div>
</template>\n`;
}

// 这一镜里条目入场或图解状态切换开始的时刻，算法和卡片里的一致；音效和封面都靠它。
export function entrances(scene) {
  const { type, items = [] } = scene.visual;
  if (type === "figure") return scene.visual.frames.slice(1).map(frame => frame.at);
  if (!["steps","bars","compare"].includes(type) || items.length < 2) return [];
  const nominal = Math.min(scene.seconds * .56, 3.5) / (items.length - 1);
  return items.slice(1).map((_, i) => {
    const target = nominal * (i + 1);
    const hit = scene.beats?.length ? scene.beats.find(value => value >= target - .03) : undefined;
    return hit != null && hit <= scene.seconds - .4 ? hit : target;
  });
}

export const lastEntrance = scene => Math.max(0, ...entrances(scene));

// 随包合成的两声音效，由 project.mjs 复制进工程；开了 film.sfx 才用。
export const SFX_DIR = ".knowledge-video/sfx";
export const SFX_FILES = ["tick.wav", "whoosh.wav"];

export function indexHtml(film, seconds, score, music) {
  const lastFrame = Math.round(seconds * 30);
  let frame = 0;
  const clips = [];
  const cues = [];
  for (const scene of film.scenes) {
    if (frame >= lastFrame) break;
    const start = frame / 30;
    const duration = Math.min(Math.round(scene.seconds * 30), lastFrame - frame);
    clips.push(`    <div id="host-${scene.id}" class="clip" data-composition-id="shot-${scene.id}" data-composition-src="compositions/${scene.id}.html" data-start="${start}" data-duration="${duration / 30}" data-track-index="0" data-track-kind="graphics" data-width="1080" data-height="1920"></div>`);
    cues.push({ start, scene });
    frame += duration;
  }
  const effects = [];
  if (film.sfx) {
    // 划音提前 0.12 秒起，它的峰正好落在切换那一帧；轻点压在条目入场的拍上。
    const place = (file, at, length, volume, lane) => `    <audio id="sfx-${effects.length + 1}" class="clip" src="${SFX_DIR}/${file}" data-start="${at}" data-duration="${length}" data-track-index="${lane}" data-volume="${volume}"></audio>`;
    cues.forEach(({ start, scene }, i) => {
      if (i && start >= 0.12) effects.push(place("whoosh.wav", (start - 0.12).toFixed(3), 0.3, 0.34, 30));
      for (const at of entrances(scene)) {
        if (start + at < seconds) effects.push(place("tick.wav", (start + at).toFixed(3), 0.1, 0.6, 31));
      }
    });
  }
  const audio = [];
  if (music && !music.mute) {
    // 自带曲子的音量在选曲时按它的响度折算到约 -16 LUFS；start 是从曲子的第几秒开始放。有配音时另加一条压低配乐的音量轨。
    audio.push(`    <audio id="music" class="clip" src="${imageUrl(music.file)}" data-start="0" data-duration="${seconds}" data-track-index="1" data-volume="${music.volume}"${music.start ? ` data-media-start="${music.start}"` : ""} data-fade-in="${film.narration ? 0.5 : 0.15}" data-fade-out="2"${music.duck ? ` data-automation='${music.duck.json}'` : ""}></audio>`);
  } else if (score) {
    // 随包配乐在选曲时已经归一到 -16 LUFS，这里原速播放：开头短淡入，结尾两秒淡出。有配音时另加一条压低配乐的音量轨。
    audio.push(`    <audio id="score" class="clip" src="${imageUrl(MUSIC_DIR + "/" + score.file)}" data-start="0" data-duration="${seconds}" data-track-index="1" data-volume="1" data-fade-in="${film.narration ? 0.5 : 0.15}" data-fade-out="2"${score.duck ? ` data-automation='${score.duck.json}'` : ""}></audio>`);
  }
  if (film.narration) audio.push(`    <audio id="narration" class="clip" src="${imageUrl(film.narration)}" data-start="0" data-duration="${seconds}" data-track-index="2" data-volume="1"></audio>`);
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(film.title)}</title>
  <style>*{box-sizing:border-box}html,body,#film{margin:0;width:1080px;height:1920px;overflow:hidden}#film{position:relative}#film > .clip{position:absolute;inset:0}</style></head><body>
  <div id="film" data-composition-id="main" data-no-timeline data-width="1080" data-height="1920" data-start="0" data-duration="${seconds}" data-fps="30">
${clips.join("\n")}
${audio.join("\n")}
${effects.join("\n")}
  </div>
</body></html>\n`;
}
