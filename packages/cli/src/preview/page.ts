// The preview page: plain HTML and a small script, served as one string, so `corte preview`
// needs no build step. Frames come from the server as PNGs drawn by the export's own rasterizer.

const style = `
:root { color-scheme: dark; --ink: #141222; --night: #0e0c18; --panel: #1d1a30; --rule: #3a3557; --text: #fffaed;
  --muted: #8e86a3; --lime: #dcff47; --lilac: #ccb7ff; --orange: #ff6443; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--night); color: var(--text);
  font: 14px/1.4 ui-sans-serif, system-ui, -apple-system, sans-serif; }
body { display: grid; grid-template-rows: auto 1fr auto; }
header { display: flex; gap: 16px; align-items: center; padding: 12px 20px; border-bottom: 1px solid var(--panel); }
header b { font-weight: 700; letter-spacing: -0.01em; }
header .file { color: var(--muted); font-family: ui-monospace, monospace; }
header .spec { margin-left: auto; color: var(--muted); font-family: ui-monospace, monospace; font-size: 12px; }
.status { display: inline-flex; align-items: center; gap: 6px; font-family: ui-monospace, monospace; font-size: 12px; color: var(--lime); }
.status::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.status.off { color: var(--orange); }
main { position: relative; min-height: 0; display: grid; place-items: center; padding: 20px; }
canvas { max-width: 100%; max-height: 100%; background: #000; box-shadow: 0 0 0 1px var(--panel), 0 24px 80px #0008; }
.error { position: absolute; left: 20px; right: 20px; bottom: 20px; padding: 14px 16px; border-radius: 10px;
  background: #2a1020; border: 1px solid var(--orange); color: #ffd9d0; font-family: ui-monospace, monospace;
  font-size: 13px; white-space: pre-wrap; display: none; max-height: 40%; overflow: auto; }
.error.on { display: block; }
.toast { position: absolute; top: 28px; right: 28px; padding: 6px 12px; border-radius: 999px; background: var(--lime);
  color: var(--ink); font-weight: 700; font-size: 12px; opacity: 0; transition: opacity .3s; }
.toast.on { opacity: 1; }
footer { padding: 12px 20px 16px; border-top: 1px solid var(--panel); display: grid; gap: 10px; }
.row { display: flex; gap: 14px; align-items: center; }
button { background: var(--panel); color: var(--text); border: 1px solid var(--rule); border-radius: 8px;
  padding: 6px 12px; font: inherit; cursor: pointer; }
button.on { background: var(--lime); color: var(--ink); border-color: var(--lime); }
.play { width: 44px; font-size: 16px; }
.clock { font-family: ui-monospace, monospace; font-variant-numeric: tabular-nums; }
.clock .frame { color: var(--lime); }
.clock .scene { color: var(--lilac); }
.spacer { flex: 1; }
input[type=range] { width: 100%; accent-color: var(--lime); }
.scenes { position: relative; height: 26px; border-radius: 6px; overflow: hidden; background: var(--panel); }
.scenes button { position: absolute; top: 0; bottom: 0; border-radius: 0; border: 0; border-right: 1px solid var(--night);
  padding: 0 8px; font-size: 12px; text-align: left; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  background: #26223d; color: var(--muted); }
.scenes button.current { background: #34295a; color: var(--text); }
kbd { font-family: ui-monospace, monospace; font-size: 11px; color: var(--muted); }
`

const script = `
const $ = (id) => document.getElementById(id);
const canvas = $("canvas"), context = canvas.getContext("2d");
const audio = new Audio();
let timeline = null, build = null, frame = 0, playing = false, scale = 0.5, loop = true, muted = false;
let cache = new Map(), inFlight = 0, clockStart = 0, frameStart = 0, raf = 0, shown = -1;

const pad = (value, digits) => String(value).padStart(digits, "0");
const time = (f) => { const s = f / timeline.video.fps; return pad(Math.floor(s / 60), 2) + ":" + pad(Math.floor(s % 60), 2) + "." + Math.floor((s % 1) * 10); };
const sceneOf = (f) => timeline.scenes.find((s) => f >= s.startFrame && f < s.startFrame + s.durationInFrames);
const total = () => timeline.video.durationInFrames;

const fail = (message) => { $("error").textContent = message; $("error").classList.toggle("on", message !== ""); };
const toast = (text) => { $("toast").textContent = text; $("toast").classList.add("on"); setTimeout(() => $("toast").classList.remove("on"), 1200); };

function request(f) {
  if (cache.has(f)) return cache.get(f);
  const entry = { image: new Image(), ready: false, failed: false };
  cache.set(f, entry);
  inFlight++;
  fetch("/frame/" + f + "?scale=" + scale + "&build=" + build).then(async (response) => {
    if (!response.ok) throw new Error(await response.text());
    entry.image.src = URL.createObjectURL(await response.blob());
    await entry.image.decode();
    entry.ready = true;
    if (!playing && f === frame) draw(f);
    if (f === frame) fail("");
  }).catch((error) => {
    entry.failed = true;
    cache.delete(f);
    if (f === frame) fail("Frame " + f + ": " + error.message);
  }).finally(() => { inFlight--; });
  if (cache.size > 400) {
    const [oldest] = cache.keys();
    const old = cache.get(oldest);
    if (old.ready) URL.revokeObjectURL(old.image.src);
    cache.delete(oldest);
  }
  return entry;
}

function draw(f) {
  const entry = cache.get(f);
  if (entry === undefined || !entry.ready) return false;
  context.drawImage(entry.image, 0, 0, canvas.width, canvas.height);
  shown = f;
  return true;
}

function show(f) {
  frame = Math.max(0, Math.min(total() - 1, Math.round(f)));
  $("scrub").value = frame;
  const scene = sceneOf(frame);
  $("clock").innerHTML = time(frame) + " / " + time(total()) + "  <span class=frame>FRAME " + pad(frame, 4) + " / " + total() + "</span>" +
    (scene ? "  <span class=scene>" + scene.name + " · " + (frame - scene.startFrame) + "</span>" : "");
  for (const button of document.querySelectorAll(".scenes button")) button.classList.toggle("current", scene !== undefined && button.dataset.scene === scene.name);
  request(frame);
  if (!draw(frame) && playing) {
    // Hold the newest frame drawn so far until this one arrives.
    for (let back = frame - 1; back >= Math.max(0, frame - timeline.video.fps); back--) if (draw(back)) break;
  }
}

function prefetch() {
  for (let ahead = 0; ahead < timeline.video.fps * 2 && inFlight < 6; ahead++) {
    const f = frame + ahead;
    if (f >= total()) break;
    if (!cache.has(f)) request(f);
  }
}

function tick() {
  if (!playing) return;
  const fps = timeline.video.fps;
  // The audio is the clock while it plays; otherwise the wall clock from where playback started.
  const fromAudio = timeline.audio && !muted && !audio.paused;
  const next = fromAudio ? Math.floor(audio.currentTime * fps) : frameStart + Math.floor((performance.now() - clockStart) * fps / 1000);
  if (next >= total()) {
    if (!loop) { pause(); show(total() - 1); return; }
    play(0);
    return;
  }
  if (next !== frame) show(next);
  prefetch();
  raf = requestAnimationFrame(tick);
}

function play(from = frame) {
  playing = true;
  $("play").textContent = "❚❚";
  frameStart = from >= total() - 1 ? 0 : from;
  frame = frameStart;
  clockStart = performance.now();
  if (timeline.audio && !muted) { audio.currentTime = frameStart / timeline.video.fps; audio.play().catch(() => {}); }
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(tick);
}

function pause() {
  playing = false;
  $("play").textContent = "▶";
  audio.pause();
  cancelAnimationFrame(raf);
}

function sizeCanvas() {
  canvas.width = Math.round(timeline.video.width * scale);
  canvas.height = Math.round(timeline.video.height * scale);
  canvas.style.aspectRatio = timeline.video.width + " / " + timeline.video.height;
}

async function refresh(reason) {
  const response = await fetch("/timeline");
  const next = await response.json();
  if (next.error) { fail(next.error); $("status").textContent = "error"; return; }
  timeline = next;
  build = next.build;
  cache = new Map();
  fail("");
  $("file").textContent = next.file;
  $("spec").textContent = next.video.width + "×" + next.video.height + " · " + next.frameRate + " · " + total() + " frames · " + next.backend;
  $("scrub").max = total() - 1;
  sizeCanvas();
  const scenes = $("scenes");
  scenes.innerHTML = "";
  scenes.style.display = next.scenes.length === 0 ? "none" : "block";
  for (const scene of next.scenes) {
    const button = document.createElement("button");
    button.textContent = scene.name;
    button.dataset.scene = scene.name;
    button.style.left = (100 * scene.startFrame / total()) + "%";
    button.style.width = (100 * scene.durationInFrames / total()) + "%";
    button.onclick = () => { const was = playing; pause(); show(scene.startFrame); if (was) play(scene.startFrame); };
    scenes.appendChild(button);
  }
  // A blob URL seeks anywhere, which a plain HTTP response without byte ranges doesn't.
  if (next.audio) {
    fetch("/audio.wav?build=" + build).then((response) => response.ok ? response.blob() : Promise.reject(response))
      .then((blob) => { if (audio.src.startsWith("blob:")) URL.revokeObjectURL(audio.src); audio.src = URL.createObjectURL(blob); })
      .catch(() => { timeline.audio = false; });
  }
  show(Math.min(frame, total() - 1));
  if (reason) toast(reason);
}

function connect() {
  const events = new EventSource("/events");
  events.addEventListener("hello", (event) => {
    $("status").textContent = "live";
    $("status").classList.remove("off");
    const id = JSON.parse(event.data).build;
    if (build !== null && id !== build) refresh("reloaded");
  });
  events.onerror = () => { $("status").textContent = "reloading"; $("status").classList.add("off"); };
}

$("play").onclick = () => playing ? pause() : play();
$("scrub").oninput = (event) => { pause(); show(Number(event.target.value)); };
$("quality").onclick = () => { scale = scale === 1 ? 0.5 : 1; $("quality").textContent = scale === 1 ? "Full" : "Half"; $("quality").classList.toggle("on", scale === 1); cache = new Map(); sizeCanvas(); show(frame); };
$("loop").onclick = () => { loop = !loop; $("loop").classList.toggle("on", loop); };
$("mute").onclick = () => { muted = !muted; $("mute").classList.toggle("on", muted); if (muted) audio.pause(); else if (playing) play(); };
document.addEventListener("keydown", (event) => {
  if (timeline === null || event.target.tagName === "INPUT") return;
  // A second of frames, whole at NTSC's rates too: 30 at 29.97 fps.
  const step = event.shiftKey ? Math.round(timeline.video.fps) : 1;
  if (event.key === " ") { event.preventDefault(); playing ? pause() : play(); }
  else if (event.key === "ArrowRight") { pause(); show(frame + step); }
  else if (event.key === "ArrowLeft") { pause(); show(frame - step); }
  else if (event.key === "Home") { pause(); show(0); }
  else if (event.key === "End") { pause(); show(total() - 1); }
});
refresh().then(connect);
`

export const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>corte preview</title>
<style>${style}</style>
</head>
<body>
<header>
  <b>corte</b><span class="file" id="file"></span><span class="status" id="status">connecting</span>
  <span class="spec" id="spec"></span>
</header>
<main>
  <canvas id="canvas" width="960" height="540"></canvas>
  <div class="error" id="error"></div>
  <div class="toast" id="toast"></div>
</main>
<footer>
  <div class="row">
    <button class="play" id="play" title="Play (space)">▶</button>
    <span class="clock" id="clock"></span>
    <span class="spacer"></span>
    <kbd>space · ← → · shift ← →</kbd>
    <button id="quality" title="Preview resolution">Half</button>
    <button id="loop" class="on">Loop</button>
    <button id="mute">Mute</button>
  </div>
  <input type="range" id="scrub" min="0" max="0" value="0">
  <div class="scenes" id="scenes"></div>
</footer>
<script type="module">${script}</script>
</body>
</html>
`
