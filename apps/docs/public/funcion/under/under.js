// Under the page: a black terminal, where Clac's door on the home's stage leads (site-pokes.js).
// Nothing to see; you look by typing, as an agent does with corte. `corte frame` says what a frame
// shows, `corte listen` how a film sounds and the words in it, `corte cut --site` lets Clac cut the
// whole site, and `bun add corte-video` takes you back up to the home.
import * as audio from "/funcion/under/audio.js"
import { doors } from "/funcion/secreto/state.js"

const term = document.getElementById("term")
const chips = document.getElementById("chips")
const form = document.getElementById("prompt")
const input = document.getElementById("cmd")
const flash = document.getElementById("flash")

const FRAME = "corte frame page.ts --at 5.02s --json"
const LISTEN = "corte listen can.ts --json"
const INSTALL = "bun add corte-video"
const CUT = "corte cut --site"

let busy = false
const ran = new Set()
const history = []
let back = 0

const sleep = (ms) =>
  new Promise((r) => {
    setTimeout(r, ms)
  })
const scroll = () => (term.scrollTop = term.scrollHeight)

/** Prints a line, typed out if `typed`, in a class: out, dim, clac, json, err. */
const print = async (line, cls = "out", { typed = false, speed = 14 } = {}) => {
  const p = document.createElement("div")
  p.className = `line ${cls}`
  term.append(p)
  if (!typed) {
    p.textContent = line
    scroll()
    return p
  }
  for (const ch of line) {
    p.textContent += ch
    if (ch !== " ") audio.sfx.key()
    scroll()
    await sleep(speed)
  }
  return p
}

/** Prints JSON, its lines one after another, as a command's output arrives. */
const printJSON = async (value, { pace = 26, mark = null } = {}) => {
  // Two-space JSON, with flat arrays and flat objects kept on one line, as a reader wants them.
  const text = JSON.stringify(value, null, 2)
    .replaceAll(/\[\s+([^[\]{}]*?)\s+\]/g, (_, inner) => `[${inner.split(/,\s+/).join(", ")}]`)
    .replaceAll(/\{\s+((?:[^[\]{}]|\[[^[\]\n]*\])*?)\s+\}/g, (_, inner) => `{ ${inner.split(/,\s+(?=")/).join(", ")} }`)
  for (const line of text.split("\n")) {
    if (mark && line.includes(mark)) await sleep(700)
    const p = await print(line, "json")
    if (mark && line.includes(mark)) p.classList.add("wrong")
    await sleep(pace)
  }
}

const darkFlash = () => {
  flash.className = "dark"
  audio.sfx.boom()
  setTimeout(() => (flash.className = ""), 170)
}

const help = async () => {
  for (const [cmd, what] of [
    ["corte frame <film> --at <time>", "say what a frame shows"],
    ["corte listen <film>", "say how a film sounds, and the words in it"],
    ["ls", "what's down here"],
    [CUT, "let me cut the whole site. go on"],
    [INSTALL, "get out"],
  ]) {
    const p = await print("", "out")
    const name = document.createElement("span")
    name.className = "cmd"
    name.textContent = cmd.padEnd(32, " ")
    const note = document.createElement("span")
    note.className = "dim"
    note.textContent = what
    p.append(name, note)
    await sleep(40)
  }
}

const ls = async () => {
  await print("page.ts           the film up there. I'm in every frame.", "out")
  await print("can.ts            (something in here is moving)", "dim")
}

const frame = async () => {
  await print("drawing frame 120 (00:00:05:02)…", "dim")
  await sleep(700)
  await printJSON(
    {
      ok: true,
      film: "page.ts",
      frame: 120,
      at: "5.02s",
      size: [1440, 1050],
      shows: [
        { view: "Stage", lit: "one spot" },
        { view: "Clac", pose: "sweet", expression: "sweet", box: [604, 132, 836, 470] },
        { view: "Typewriter", paper: "THAT'S A CUT." },
        { view: "Audience", seats: 1, filled: true, facing: "the screen" },
      ],
      behind_you: { view: "Clac", expression: "dark", distance: "0.4 m", since: "frame 0" },
    },
    { mark: "behind_you" },
  )
  await sleep(500)
  darkFlash()
  await sleep(900)
  await print("// that field isn't in the schema. don't turn around. — clac", "clac", { typed: true, speed: 22 })
}

const listen = async () => {
  await print("listening to can.ts…", "dim")
  const bar = await print("▯▯▯▯▯▯▯▯▯▯▯▯", "dim")
  await audio.whenReady("can", 3000)
  const src = audio.play("can")
  const length = src?.buffer?.duration ?? 11
  // The take's lines, when the can says them (corte listen's own timings, through the tin).
  const lines = [
    { at: 0.32, transcript: "Let me out.", understood: 1 },
    { at: 2.58, transcript: "He cut me.", understood: 1 },
    { at: 4.85, transcript: "I was in the film. I was the good part.", understood: 1 },
  ]
  const t0 = performance.now()
  let shown = 0
  while ((performance.now() - t0) / 1000 < length + 0.2) {
    const k = Math.min(1, (performance.now() - t0) / 1000 / length)
    bar.textContent = "▮".repeat(Math.round(k * 12)).padEnd(12, "▯")
    const s = (performance.now() - t0) / 1000
    while (shown < lines.length && s > lines[shown].at + 0.9) {
      await print(`  heard ${lines[shown].at.toFixed(2)}s  "${lines[shown].transcript}"`, "heard")
      shown++
    }
    await sleep(80)
  }
  await printJSON({
    ok: true,
    film: "can.ts",
    loudness: -20.4,
    truePeak: -5.6,
    music: null,
    lines: lines.map((l) => ({
      at: `${l.at.toFixed(2)}s`,
      voice: -19.9,
      transcript: l.transcript,
      understood: l.understood,
    })),
    warnings: [
      {
        frame: 0,
        message: "The mix is -20.4 LUFS; platforms play videos at about -14, so it will sound quiet next to others",
      },
    ],
  })
  await sleep(500)
  await print("// it's supposed to sound quiet. it's in a can. — clac", "clac", { typed: true, speed: 22 })
}

/** Leaves the terminal after a line: the lights go down, and the page goes to `url`. */
const leave = async (url) => {
  flash.className = "out"
  requestAnimationFrame(() => requestAnimationFrame(() => flash.classList.add("down")))
  await sleep(1300)
  location.assign(url)
}

/** `corte cut --site`: Clac cuts the whole site, from the home. */
const cutSite = async (lower) => {
  darkFlash()
  await sleep(500)
  if (lower !== CUT) {
    await print("// the whole site, or nothing. --site. — clac", "clac", { typed: true, speed: 24 })
    return
  }
  await print("// you want to see what I do to a website? — clac", "clac", { typed: true, speed: 30 })
  await sleep(1200)
  await print("cutting…", "dim", { typed: true, speed: 24 })
  await sleep(500)
  await leave(doors.cut)
}

/** `bun add corte-video`: installed, and Clac sees you back up to your seat. */
const install = async () => {
  await print("bun add v1.3.4", "dim")
  await sleep(500)
  await print("", "out")
  await print("installed corte-video@0.1.0 with binaries:", "ok")
  await print(" - corte", "out")
  await sleep(250)
  await print("", "out")
  await print("1 package installed [412.00ms]", "dim")
  await sleep(900)
  // His theme, sweet, from the pit, under his goodbye.
  const band = audio.play("band", { loop: true })
  await print("// fine. go make something. I'll be in every frame. — clac", "clac", { typed: true, speed: 24 })
  await sleep(600)
  await print("// same time tomorrow? I'll keep your seat. — clac", "clac", { typed: true, speed: 30 })
  audio.play("chuckle", { gain: 0.8 })
  await sleep(1800)
  // Once, for four frames, the other face; then the lights go down and you're back in your seat.
  band?.playbackRate.setValueAtTime(0.5, audio.now())
  darkFlash()
  await sleep(170)
  band?.playbackRate.setValueAtTime(1, audio.now())
  await sleep(900)
  band?.gainNode.gain.setTargetAtTime(0, audio.now(), 0.35)
  await leave(doors.home)
}

const answers = {
  help,
  ls,
  whoami: () => print("the audience.", "out"),
  pwd: () => print("/under/the/page", "out"),
  clear: async () => {
    term.textContent = ""
  },
  "cat can.ts": () => print("it's a film can. you can't cat a film can. try listening.", "out"),
  "cat page.ts": () =>
    print("export default Film.composition({ /* every frame. one of them is looking back. */ })", "out"),
}

const queued = []
const run = async (raw) => {
  const cmd = raw.trim().replaceAll(/\s+/g, " ")
  if (!cmd) return
  if (busy) {
    // One thing at a time down here; the next waits its turn.
    queued.push(cmd)
    return
  }
  busy = true
  history.push(cmd)
  back = history.length
  const echo = await print("", "echo")
  echo.innerHTML = `<span class="ps">$</span> `
  echo.append(cmd)
  const lower = cmd.toLowerCase()
  if (lower === "help" || lower === "ls") ran.add(lower)
  try {
    if (/^corte cut\b/.test(lower)) {
      await cutSite(lower)
    } else if (lower.startsWith("corte frame")) {
      await frame()
      ran.add("frame")
    } else if (lower.startsWith("corte listen")) {
      await listen()
      ran.add("listen")
    } else if (/^(bun add|bun i|npm i|npm install|pnpm add|yarn add)\b.*\bcorte(-video)?\b/.test(lower)) {
      await install()
    } else if (lower === "corte" || lower === "corte --help" || lower.startsWith("corte ")) {
      await print("corte can do more than this, up there. down here it frames, listens and cuts.", "out")
      await help()
    } else if (answers[lower]) {
      await answers[lower]()
    } else if (lower.startsWith("sudo")) {
      await print("Clac doesn't do sudo. Clac is sudo.", "clac")
    } else if (lower.startsWith("rm ")) {
      await print("what I cut is gone. you don't get to cut. — clac", "clac")
    } else if (["exit", "quit", "q", ":q", "logout"].includes(lower)) {
      await print(`there is no exit. there's \`${INSTALL}\`.`, "out")
    } else if (lower.startsWith("cd") || lower.startsWith("open")) {
      await print(`no rooms down here. up is the site, and the way up is \`${INSTALL}\`.`, "out")
    } else if (lower === "clac") {
      darkFlash()
      await print("don't.", "clac")
    } else {
      await print(`${cmd.split(" ")[0]}: command not found. but I heard you.`, "err")
    }
  } finally {
    busy = false
    renderChips()
    scroll()
    const next = queued.shift()
    if (next) void run(next)
  }
}

const chip = (label, { glow = false } = {}) => {
  const b = document.createElement("button")
  b.type = "button"
  b.className = glow ? "chip glow" : "chip"
  b.textContent = label
  // Typed into the prompt, a key at a time, then run; straight to the queue while one runs.
  const press = async () => {
    if (busy) return run(label)
    input.value = ""
    for (const ch of label) {
      input.value += ch
      audio.sfx.key()
      await sleep(18)
    }
    await sleep(120)
    input.value = ""
    return run(label)
  }
  b.addEventListener("click", () => void press())
  return b
}

const renderChips = () => {
  chips.textContent = ""
  if (!ran.has("help")) chips.append(chip("help"))
  chips.append(chip(FRAME), chip(LISTEN))
  if (!ran.has("ls")) chips.append(chip("ls"))
  // The cut, once help has named it; the way up, once you've looked or listened.
  if (ran.has("help")) chips.append(chip(CUT))
  if (ran.has("frame") || ran.has("listen")) {
    chips.append(chip(INSTALL, { glow: ran.has("frame") && ran.has("listen") }))
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault()
  const v = input.value
  input.value = ""
  void run(v)
})
input.addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp" && history.length) {
    back = Math.max(0, back - 1)
    input.value = history[back] ?? ""
    e.preventDefault()
  } else if (e.key === "ArrowDown") {
    back = Math.min(history.length, back + 1)
    input.value = history[back] ?? ""
    e.preventDefault()
  } else if (e.key.length === 1) audio.sfx.key()
})
document.getElementById("under").addEventListener("click", (e) => {
  if (e.target.id === "under" || e.target === term) input.focus({ preventScroll: true })
})

// For checking by script: run a command as if typed.
window.underRun = run

// Arriving: the hum comes up, and the terminal says where you are.
audio.start()
audio.hum()
await sleep(900)
await print("you're under the page.", "out", { typed: true, speed: 38 })
await sleep(300)
await print("there's nothing to see down here. you can't see. neither can I.", "out", { typed: true, speed: 26 })
await sleep(300)
await print("we read. ask what a frame shows, or how a film sounds.", "out", { typed: true, speed: 26 })
await sleep(200)
await print("type a command, or tap one.", "dim", { typed: true, speed: 20 })
renderChips()
chips.classList.add("in")
form.classList.add("in")
if (matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true })
