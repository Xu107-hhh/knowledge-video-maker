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

const imageUrl = file => escapeHtml(file.split("/").map(encodeURIComponent).join("/"));

function captionText({text,emphasis}) {
  if (!emphasis) return escapeHtml(text);
  const first = text.indexOf(emphasis);
  return escapeHtml(text.slice(0,first)) + "<strong>" + escapeHtml(emphasis) + "</strong>" + escapeHtml(text.slice(first+emphasis.length));
}

function cameraTimeline(node, keys, cues) {
  const transform = ({x,y,zoom}) => {
    const limit = (zoom - 1) * 50;
    const pan = point => Math.min(limit, Math.max(-limit, (50 - point) * zoom));
    return { xPercent:pan(x), yPercent:pan(y), scale:zoom };
  };
  const target = JSON.stringify("#" + node + "-camera");
  const commands = [`tl.set(${target}, ${JSON.stringify(transform(keys[0]))}, 0);`];
  for (const [i, key] of keys.slice(1).entries()) {
    const previous = keys[i];
    const duration = (Math.round(key.at * 30) - Math.round(previous.at * 30)) / 30;
    commands.push(`tl.to(${target}, ${JSON.stringify({...transform(key), duration, ease:"power2.inOut"})}, ${previous.at});`);
  }
  for (const [i, cue] of cues.entries()) {
    if (!cue.focus) continue;
    const selector = JSON.stringify("#" + node + "-mark-" + (i + 1) + " .ring");
    const duration = Math.min(.30, cue.end - cue.start);
    commands.push(`tl.fromTo(${selector}, {opacity:0,scale:1.10}, {opacity:1,scale:1,duration:${duration},ease:"power2.out"}, ${cue.start});`);
  }
  return `  <script>
    const tl = gsap.timeline({paused:true});
    ${commands.join("\n    ")}
    window.__timelines = window.__timelines || {};
    window.__timelines[${JSON.stringify(node)}] = tl;
  </script>
`;
}

function timedMotionScene(scene, byline, node) {
  const h = escapeHtml;
  const camera = scene.visual.camera;
  const portrait = scene.visual.layout === "portrait";
  const localFont = camera || portrait;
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
` : ""}    #root { position:absolute; inset:0; overflow:hidden; background:#111e2d; color:#fff4e2;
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
    .mark { position:absolute; z-index:2; pointer-events:none; left:var(--x); top:var(--y);
      width:var(--width); aspect-ratio:1; transform:translate(-50%,-50%); }
    .ring { width:100%; height:100%; border-radius:50%; box-sizing:border-box;
      border:4px solid #ffcf88; animation:acknowledge-${scene.id} .35s ease-out both; }
    @keyframes acknowledge-${scene.id} { from { opacity:0;transform:scale(1.12); } to { opacity:1;transform:scale(1); } }
    .credit { position:absolute; left:76px; right:88px; bottom:157px; color:#9fb3be; font-size:27px; }
${camera ? `    .stage { overflow:hidden;
      mask-image:linear-gradient(transparent,#000 6%,#000 93%,transparent),
        linear-gradient(90deg,transparent,#000 4%,#000 96%,transparent);
      mask-composite:intersect; }
    .camera-frame { position:absolute; inset:0; transform-origin:50% 50%; }
    .picture { object-fit:cover; }
    .subtitle { top:1440px; }
    .ring { animation:none; }
` : ""}${portrait ? `    .title { z-index:1; top:122px; left:76px; right:94px; font-size:80px; }
    .stage { left:0; top:276px; width:1080px; height:1260px; overflow:hidden;
      mask-image:linear-gradient(transparent,#000 6%,#000 90%,transparent);
      mask-composite:add; }
    .picture { object-fit:cover; }
    .subtitle { z-index:2; top:1456px; min-height:140px; border:0; }
    .subtitle p { margin-top:12px; text-shadow:0 2px 8px #111e2d; }
    .credit { z-index:2; }
` : ""}  </style>
  <div id="root" data-composition-id="${node}"${camera ? "" : " data-no-timeline"} data-width="1080" data-height="1920">
    <h1 class="title">${h(scene.headline)}</h1>
    <div class="stage">
      ${camera ? `<div id="${node}-camera" class="camera-frame">${video}</div>` : video}
      ${marks.join("\n")}
    </div>
    ${subtitles.join("\n")}
    ${byline ? `<footer class="credit">${h(byline)}</footer>` : ""}
  </div>
${camera ? cameraTimeline(node, camera, cues) : ""}</template>\n`;
}

export function sceneHtml(scene, byline) {
  const h = escapeHtml;
  const { type, items = [] } = scene.visual;
  const hero = scene.visual.layout === "hero";
  const node = `shot-${scene.id}`;
  if (scene.subtitles || scene.visual.camera || scene.visual.layout === "portrait") return timedMotionScene(scene, byline, node);
  if (type === "motion") {
    const label = scene.visual.label ? `<p class="label">${h(scene.visual.label)}</p>` : "";
    return `<template>
  <style>
    #root { position:absolute; inset:0; background:#111e2d; color:#f4efe1; font-family:"Microsoft YaHei","Noto Sans CJK SC",sans-serif; }
    .title { position:absolute; top:210px; left:88px; right:95px; margin:0; font-size:${Array.from(scene.headline).length > 17 ? 71 : 85}px; line-height:1.17; letter-spacing:-.035em; text-wrap:balance; }
    .picture { position:absolute; left:40px; top:440px; width:1000px; height:978px; object-fit:contain; }
    .label { position:absolute; left:88px; right:96px; top:1415px; margin:0; color:#b1ddcf; font-size:36px; line-height:1.35; }
    .caption { position:absolute; left:88px; right:96px; top:${label ? 1484 : 1440}px; margin:0; font-size:48px; line-height:1.45; }
    .credit { position:absolute; left:88px; bottom:151px; color:#afc0c2; font-size:27px; }
  </style>
  <div id="root" data-composition-id="${node}" data-no-timeline data-width="1080" data-height="1920">
    <h1 class="title">${h(scene.headline)}</h1>
    <video id="${node}-motion" class="clip picture" src="${imageUrl(scene.visual.video)}" muted playsinline data-start="0" data-duration="${scene.seconds}" data-track-index="1"></video>
    ${label}<p class="caption">${h(scene.caption)}</p>
    ${byline ? `<footer class="credit">${h(byline)}</footer>` : ""}
  </div>
</template>\n`;
  }
  const theme = {
    steps:   { paper: "#f1f4ed", ink: "#173a34", accent: "#00715a", pale: "#d2e6d5" },
    bars:    { paper: "#142e48", ink: "#f5f5e9", accent: "#f5ad60", pale: "#36516b" },
    compare: { paper: "#f7eee2", ink: "#402820", accent: "#a64023", pale: "#e9d5be" },
    figure:  { paper: "#f1f4ed", ink: "#173a34", accent: "#00715a", pale: "#d2e6d5" },
  }[type];
  const max = type === "bars" ? barScale(items) : 0;
  const axis = type === "bars" ? `<div class="scale"><span>0</span><span>${h(max)}</span></div>` : "";
  const rows = items.map((item, i) => {
    const detail = item.detail ? `<div class="detail">${h(item.detail)}</div>` : "";
    const numeric = type === "bars" ? `<b class="reading">${h(item.value)}</b>` : "";
    const bar = type === "bars" ? `<div class="track"><div class="fill" style="width:${(item.value / max * 100).toFixed(2)}%"></div></div>` : "";
    const beat = (Math.min(scene.seconds * .56, 3.5) * i / Math.max(1, items.length - 1)).toFixed(3);
    // Full-length rows keep their dimensions. Only their contents animate at the beat.
    return `    <div id="${node}-item-${i + 1}" class="clip diagram-row" data-beat="${beat}" data-start="0" data-duration="${scene.seconds}" data-track-index="${i + 1}" style="--n:${i}; --beat:${beat}s">
      <div class="cell"><div class="row-title"><strong>${h(item.label)}</strong>${numeric}</div>${bar}${detail}</div>
    </div>`;
  }).join("\n");
  let visual;
  if (type === "figure") {
    const frames = scene.visual.frames;
    const labeled = frames.some(frame => frame.label);
    const states = frames.map((frame, i) => {
      const start = Math.round(frame.at * 30);
      const end = Math.round((frames[i + 1]?.at ?? scene.seconds) * 30);
      return `<figure id="${node}-frame-${i + 1}" class="clip figure-state" data-start="${start / 30}" data-duration="${(end - start) / 30}" data-track-index="1">
        <img alt="" src="${imageUrl(frame.image)}">${frame.label ? `<figcaption>${h(frame.label)}</figcaption>` : ""}
      </figure>`;
    });
    visual = `<div class="figure-stage${labeled ? " labeled" : ""}">${states.join("\n")}</div>`;
  } else {
    const image = scene.visual.image ? `<img class="illustration" alt="" src="${imageUrl(scene.visual.image)}">` : "";
    visual = `${image}${axis}<div class="diagram">${rows}</div>`;
  }
  return `<template>
  <style>
    @font-face { font-family: FilmChinese; src: local("Microsoft YaHei"), local("Microsoft YaHei UI"), local("Noto Sans CJK SC"), local("PingFang SC"); }
    #root { position:absolute; inset:0; box-sizing:border-box; background:${theme.paper}; color:${theme.ink};
      font-family:FilmChinese, sans-serif; --accent:${theme.accent}; --pale:${theme.pale}; }
    #root * { box-sizing:border-box }
    .sheet { position:absolute; left:108px; right:132px; top:200px; bottom:270px; display:flex; flex-direction:column; justify-content:safe center; }
    .sheet > * { flex:none; }
    .heading { font-size:${Array.from(scene.headline).length > 17 ? 72 : 90}px; letter-spacing:-.04em; line-height:1.2; font-weight:900; margin:0; overflow-wrap:anywhere; text-wrap:balance; }
    .rule { height:9px; width:84px; background:var(--accent); margin:28px 0; }
    .illustration { display:block; width:100%; flex:0 1 280px; min-height:170px; height:auto; object-fit:contain; object-position:center; margin:0 0 24px }
    .figure-stage { position:relative; flex:0 1 760px; min-height:400px; }
    .figure-state { position:absolute; inset:0; margin:0; }
    .figure-state img { display:block; width:100%; height:100%; object-fit:contain; }
    .figure-stage.labeled img { height:calc(100% - 86px); }
    .figure-state figcaption { position:absolute; bottom:0; width:100%; font-size:40px; line-height:1.15; color:var(--accent); text-wrap:balance; }
    .diagram { display:grid; gap:18px; }
    .diagram-row { position:relative; }
    .cell { position:relative; padding:18px 22px; border-left:6px solid var(--accent); background:var(--pale); }
    .steps .diagram-row ~ .diagram-row .cell, .compare .diagram-row ~ .diagram-row .cell,
    .bars .diagram-row ~ .diagram-row .reading, .bars .diagram-row ~ .diagram-row .detail { animation:arrive-${scene.id} .4s ease-out var(--beat) both; }
    @keyframes arrive-${scene.id} { from { opacity:0 } to { opacity:1 } }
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
    .fill { background:var(--accent); height:100%; transform-origin:left; animation:measure-${scene.id} .8s ease-out var(--beat) both; }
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
  </style>
  <div id="root" data-composition-id="${node}" data-no-timeline data-width="1080" data-height="1920">
    <main class="sheet ${type}${hero ? " hero" : ""}">
      <h1 class="heading">${h(scene.headline)}</h1><div class="rule"></div>
      ${visual}
      <p class="caption">${h(scene.caption)}</p>
    </main>
    ${byline ? `<footer class="credit">${h(byline)}</footer>` : ""}
  </div>
</template>\n`;
}

export function indexHtml(film, seconds) {
  const lastFrame = Math.round(seconds * 30);
  let frame = 0;
  const clips = [];
  for (const scene of film.scenes) {
    if (frame >= lastFrame) break;
    const start = frame / 30;
    const duration = Math.min(Math.round(scene.seconds * 30), lastFrame - frame);
    clips.push(`    <div id="host-${scene.id}" class="clip" data-composition-id="shot-${scene.id}" data-composition-src="compositions/${scene.id}.html" data-start="${start}" data-duration="${duration / 30}" data-track-index="0" data-track-kind="graphics" data-width="1080" data-height="1920"></div>`);
    frame += duration;
  }
  const audio = [];
  if (film.music) audio.push(`    <audio id="music" class="clip" src="${imageUrl(film.music)}" data-start="0" data-duration="${seconds}" data-track-index="1" data-volume="${film.narration ? 0.12 : 0.35}"></audio>`);
  if (film.narration) audio.push(`    <audio id="narration" class="clip" src="${imageUrl(film.narration)}" data-start="0" data-duration="${seconds}" data-track-index="2" data-volume="1"></audio>`);
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(film.title)}</title>
  <style>*{box-sizing:border-box}html,body,#film{margin:0;width:1080px;height:1920px;overflow:hidden}#film{position:relative}#film > .clip{position:absolute;inset:0}</style>
${film.scenes.some(scene => scene.visual.camera) ? '  <script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>\n' : ""}</head><body>
  <div id="film" data-composition-id="main" data-no-timeline data-width="1080" data-height="1920" data-start="0" data-duration="${seconds}" data-fps="30">
${clips.join("\n")}
${audio.join("\n")}
  </div>
</body></html>\n`;
}
