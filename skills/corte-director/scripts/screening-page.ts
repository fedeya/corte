// The screening room's page: one HTML file with its data inside, which plays every reel, keeps
// notes at the second they're about, and records decisions. screening.ts writes it.

const escape = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

/** The page for a film, with its screenings and notes as JSON that the page's script reads. */
export const page = (film: string, data: unknown): string => {
  // The data goes in as JSON in a script tag: every "<" becomes JSON's escape for it (a backslash,
  // then u003c), so no reel's text or note can close the tag. The backslash is built from its code
  // point: written as an escape sequence, the formatter turned it back into a bare "<".
  const json = JSON.stringify(data).replaceAll("<", `${String.fromCodePoint(0x5c)}u003c`)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(film)}: screening room</title>
<style>
:root { --bg: #f4f2ee; --panel: #ffffff; --ink: #1b1a18; --muted: #6b6760; --line: #dcd7cf; --accent: #b8321f; }
@media (prefers-color-scheme: dark) { :root { --bg: #121110; --panel: #1c1b19; --ink: #ece8e1; --muted: #9a958c; --line: #33302c; --accent: #ff6a4d; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.45 ui-sans-serif, system-ui, sans-serif; }
header, section { max-width: 1400px; margin: 0 auto; padding: 16px; }
h1 { font-size: 22px; margin: 8px 0 0; } h2 { font-size: 18px; margin: 0; }
.muted { color: var(--muted); } .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
section { border-top: 1px solid var(--line); }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; margin-top: 12px; }
.reel { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px; }
.reel.sound { outline: 2px solid var(--accent); }
video { width: 100%; background: #000; border-radius: 4px; display: block; }
.label { font-weight: 700; font-size: 17px; }
button { font: inherit; padding: 4px 10px; border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 6px; cursor: pointer; }
button:hover { border-color: var(--ink); }
input[type=text], textarea { font: inherit; width: 100%; padding: 6px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: var(--ink); }
ul.notes { padding-left: 18px; margin: 6px 0 0; } .badge { font-size: 12px; padding: 1px 6px; border: 1px solid var(--accent); color: var(--accent); border-radius: 10px; }
.decide { margin-top: 12px; display: grid; gap: 8px; }
#overlay { position: fixed; inset: 0; background: rgba(0,0,0,.92); display: none; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: #fff; z-index: 10; }
#overlay video { max-width: 92vw; max-height: 80vh; width: auto; }
</style>
</head>
<body>
<header>
  <h1>${escape(film)}</h1>
  <p class="muted" id="mode"></p>
</header>
<main id="room"></main>
<div id="overlay"><div id="now"></div><video id="big" controls></video><div class="row"><button id="skip">Next</button><button id="close">Close</button></div></div>
<script type="application/json" id="data">${json}</script>
<script>
const data = JSON.parse(document.getElementById("data").textContent)
const served = location.protocol.startsWith("http")
const local = (() => { try { return JSON.parse(localStorage.getItem("screening-notes") || "[]") } catch { return [] } })()
const notes = [...data.notes, ...(served ? [] : local)]
const revealed = new Set()
document.getElementById("mode").textContent = served
  ? "Notes and decisions are saved for the director as you make them."
  : "Opened as a file: notes stay in this browser. Use “Copy notes” and paste them to the director."
const clock = (s) => s == null ? "?" : Math.floor(s / 60) + ":" + (s % 60).toFixed(1).padStart(4, "0")
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter((c) => c != null)); return node }
async function save(note) {
  note.time = new Date().toISOString()
  notes.push(note)
  if (served) {
    const response = await fetch("/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(note) })
    if (!response.ok) alert("The note wasn't saved: " + await response.text())
  } else {
    local.push(note)
    try { localStorage.setItem("screening-notes", JSON.stringify(local)) } catch {}
  }
  // A decision redraws the room; a note only joins its reel's list, so the videos keep playing.
  if (note.kind === "decision") render()
}
const noteItem = (n) => el("li", {}, (n.at != null ? clock(n.at) + " " : "") + n.text + (n.blind ? " (blind)" : ""))
function markdown(screening) {
  return notes.filter((n) => n.screening === screening.id).map((n) =>
    "- " + (n.kind === "decision" ? "decision: " + n.decision : "note") +
    (n.label ? " " + n.label + (n.at != null ? " at " + clock(n.at) : "") : "") + (n.blind ? " (blind)" : "") + ": " + n.text).join("\\n")
}
const isBlind = (screening) => screening.blind && !revealed.has(screening.id)
function playInTurn(screening) {
  const queue = screening.reels.filter((r) => r.exists)
  const overlay = document.getElementById("overlay"), big = document.getElementById("big"), now = document.getElementById("now")
  // The reels playing inline stop, so only the one on the big screen is heard.
  document.querySelectorAll("#room video").forEach((video) => video.pause())
  let at = 0
  const next = () => {
    if (at >= queue.length) { big.pause(); overlay.style.display = "none"; return }
    const reel = queue[at++]
    now.textContent = reel.label + (isBlind(screening) ? "" : reel.title ? ": " + reel.title : "")
    big.src = reel.href; big.play()
  }
  big.onended = next
  document.getElementById("skip").onclick = next
  document.getElementById("close").onclick = () => { at = queue.length; next() }
  overlay.style.display = "flex"; next()
}
function playTogether(videos) {
  videos.forEach((video, i) => { video.currentTime = 0; video.muted = i !== 0; video.closest(".reel").classList.toggle("sound", i === 0); video.play() })
}
function render() {
  const room = document.getElementById("room")
  room.replaceChildren()
  for (const screening of data.screenings) {
    const blind = isBlind(screening)
    const videos = []
    const grid = el("div", { className: "grid" })
    for (const reel of screening.reels) {
      const video = el("video", { controls: true, preload: "metadata", src: reel.exists ? reel.href : "" })
      if (reel.poster) video.poster = reel.poster
      video.addEventListener("click", () => { videos.forEach((v) => { v.muted = v !== video; v.closest(".reel").classList.toggle("sound", v === video) }) })
      if (reel.exists) videos.push(video)
      const mine = notes.filter((n) => n.screening === screening.id && n.label === reel.label && n.kind === "note")
      const list = el("ul", { className: "notes" }, ...mine.map(noteItem))
      const input = el("input", { type: "text", placeholder: "A note at the current second, then Enter" })
      input.addEventListener("keydown", async (event) => {
        if (event.key !== "Enter" || input.value.trim() === "") return
        const note = { screening: screening.id, label: reel.label, version: reel.version, at: video.currentTime, text: input.value.trim(), kind: "note", blind }
        input.value = ""
        await save(note)
        list.append(noteItem(note))
      })
      grid.append(el("div", { className: "reel" },
        el("div", { className: "row" }, el("span", { className: "label" }, reel.label), el("span", { className: "muted" }, "v" + reel.version + " · " + clock(reel.seconds) + (reel.exists ? "" : " · file missing") + (reel.status && reel.status !== "rendered" ? " · " + reel.status : ""))),
        reel.exists ? video : el("p", { className: "muted" }, "No file at " + reel.file),
        blind ? null : el("div", {},
          reel.title ? el("div", { className: "label" }, reel.title) : null,
          reel.intent ? el("div", {}, reel.intent) : null,
          el("div", { className: "muted" }, [reel.director, reel.took && "took " + reel.took, reel.note].filter(Boolean).join(" · "))),
        input,
        list))
    }
    const decisions = notes.filter((n) => n.screening === screening.id && n.kind === "decision")
    const why = el("textarea", { rows: 2, placeholder: "Why, or what to combine and how" })
    const decide = (decision, label) => () => {
      if (why.value.trim() === "" && decision !== "pick") { why.focus(); why.placeholder = "Say why first"; return }
      save({ screening: screening.id, label, kind: "decision", decision, text: why.value.trim() || "preferred", blind })
    }
    const total = screening.reels.reduce((sum, r) => sum + (r.seconds || 0), 0)
    room.append(el("section", {},
      el("div", { className: "row" }, el("h2", {}, screening.title), blind ? el("span", { className: "badge" }, "blind") : null,
        el("span", { className: "muted" }, screening.reels.length + " reels · " + clock(total) + " to watch")),
      screening.question ? el("p", {}, screening.question) : null,
      el("div", { className: "row" },
        el("button", { onclick: () => playInTurn(screening) }, "Play in turn, full size"),
        el("button", { onclick: () => playTogether(videos) }, "Play together (click one to hear it)"),
        blind ? el("button", { onclick: () => { revealed.add(screening.id); render() } }, "Reveal what each one is") : null,
        el("button", { onclick: () => navigator.clipboard.writeText(markdown(screening)) }, "Copy notes")),
      grid,
      el("div", { className: "decide" }, why,
        el("div", { className: "row" },
          ...screening.reels.filter((r) => r.exists).map((r) => el("button", { onclick: decide("pick", r.label) }, "Prefer " + r.label)),
          el("button", { onclick: decide("reject-all") }, "Reject all"),
          el("button", { onclick: decide("another-round") }, "Another round"),
          el("button", { onclick: decide("combine") }, "Combine")),
        decisions.length ? el("ul", { className: "notes" }, ...decisions.map((n) => el("li", {}, n.decision + (n.label ? " " + n.label : "") + (n.blind ? " (blind)" : "") + ": " + n.text))) : null)))
  }
}
render()
</script>
</body>
</html>
`
}
