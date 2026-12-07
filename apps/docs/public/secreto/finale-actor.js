// Clac on the real site: a box of key poses that hops from piece to piece, and his speech bubble.
// Adapted from THE CUT's actor.js.

import * as A from "./finale-audio.js"
import { art, blackout, bubble, clac as box, sleep } from "./finale-stage.js"

const POSES = [
  "idle",
  "jump",
  "clap",
  "dark",
  "sweet2",
  "bend",
  "wave",
  "show",
  "back",
  "sing",
  "sign",
  "lunge",
  "scheme",
]

const flip = document.createElement("div")
flip.className = "finale-clac-flip"
box.append(flip)
const beret = document.createElement("img")
beret.className = "finale-beret"
beret.alt = ""
beret.src = art("beret.svg")
box.append(beret)
const bubbleText = document.createElement("p")
bubble.append(bubbleText)

const imgs = {}
for (const name of POSES) {
  const img = document.createElement("img")
  img.className = "finale-pose"
  img.alt = ""
  img.decoding = "async"
  img.src = art(`clac-${name}.svg`)
  flip.append(img)
  imgs[name] = img
}

export const state = { x: 0, y: 0, pose: "idle", visible: false, facing: "right" }

let scale = 1
export const size = () => {
  const small = window.innerWidth < 760
  const h = (small ? 118 : 178) * scale
  return { w: Math.round(h * 0.8), h }
}
/** How big he is: 1 is his size on the page; bigger when he stands in for his own picture. */
export const setScale = (k) => {
  scale = k
  if (state.visible) apply()
}

const apply = () => {
  const { w, h } = size()
  box.style.setProperty("--cw", `${w}px`)
  box.style.setProperty("--ch", `${h}px`)
  box.style.transform = `translate(${state.x - w / 2}px, ${state.y - h}px)`
}

export const pose = (name) => {
  if (!imgs[name]) return
  for (const key of POSES) imgs[key].classList.toggle("on", key === name)
  state.pose = name
}
pose("idle")

export const face = (dir) => {
  state.facing = dir
  flip.classList.toggle("left", dir === "left")
}

export const show = (x, y) => {
  state.x = x
  state.y = y
  state.visible = true
  apply()
  box.classList.add("on")
}

export const hide = () => {
  state.visible = false
  box.classList.remove("on")
  hush()
}

/** The beret, dropped on his head (or taken off). */
export const crown = (on = true) => box.classList.toggle("crowned", on)

/** Leaps to (x, y), his feet's point on the screen, in an arc. */
export const hop = async (x, y, { ms = 520, land = "idle", height = 110 } = {}) => {
  const { w, h } = size()
  const fx = state.x
  const fy = state.y
  face(x < fx - 4 ? "left" : x > fx + 4 ? "right" : state.facing)
  pose("jump")
  A.play("slide-up", { gain: 0.2, rate: 1.2 + Math.random() * 0.3 })
  const T = (px, py) => `translate(${px - w / 2}px, ${py - h}px)`
  const anim = box.animate(
    [
      { transform: T(fx, fy) },
      { transform: T((fx + x) / 2, Math.min(fy, y) - height), offset: 0.5 },
      { transform: T(x, y) },
    ],
    { duration: ms, easing: "cubic-bezier(.4,0,.4,1)" },
  )
  state.x = x
  state.y = y
  apply()
  await anim.finished.catch(() => {})
  pose(land)
  A.play("tock", { gain: 0.45, rate: 0.8 })
  box.animate([{ transform: `${T(x, y)} scale(1.06, .9)` }, { transform: T(x, y) }], {
    duration: 160,
    easing: "ease-out",
  })
}

/** He claps his slate. */
export const clap = async (hold = 220) => {
  const before = state.pose
  pose("clap")
  A.play("clap", { gain: 1 })
  await sleep(hold)
  pose(before === "clap" || before === "jump" ? "idle" : before)
}

/** His other face, for a few frames. */
export const dark = async (frames = 3, { dim = 0.32 } = {}) => {
  const before = state.pose
  pose("dark")
  A.sting(0.12 + frames * 0.04)
  blackout.style.transition = "none"
  blackout.style.opacity = String(dim)
  await sleep(frames * 42)
  blackout.style.opacity = "0"
  pose(before)
}

let token = 0
let anchorFn = null

const placeBubble = () => {
  if (!bubble.classList.contains("on") || !anchorFn) return
  const [ax, ay] = anchorFn()
  const vw = window.innerWidth
  const bw = bubble.offsetWidth
  const bh = bubble.offsetHeight
  let left = ax - bw / 2
  let top = ay - bh - 12
  if (top < 70) {
    const { w, h } = size()
    left = state.x + w / 2 - 4
    top = Math.max(70, state.y - h)
    if (left + bw > vw - 30) left = state.x - w / 2 - bw + 4
  }
  left = Math.max(10, Math.min(vw - bw - 30, left))
  bubble.style.left = `${left}px`
  bubble.style.top = `${top}px`
}

const overHead = () => [state.x, state.y - size().h + (box.classList.contains("crowned") ? -14 : 6)]

/** Says `text`, typed, then holds it long enough to read. */
export const say = async (text, { hold, mood, anchor } = {}) => {
  const mine = ++token
  anchorFn = anchor ?? overHead
  bubbleText.textContent = text
  bubble.classList.add("on")
  placeBubble()
  bubbleText.textContent = ""
  if (mood) pose(mood)
  for (let i = 0; i < text.length; i++) {
    if (mine !== token) return
    bubbleText.textContent = text.slice(0, i + 1)
    if (i % 2 === 0 && /\w/.test(text[i])) A.blip(0.8)
    await sleep(/[.,?!]/.test(text[i]) ? 100 : 22)
  }
  await sleep(hold ?? Math.max(800, text.length * 34))
}

export const hush = () => {
  token++
  bubble.classList.remove("on")
}

const follow = () => {
  placeBubble()
  requestAnimationFrame(follow)
}
requestAnimationFrame(follow)

/** Waits for every pose to be drawn, so that a change of face never blinks. */
export const ready = () => Promise.all([...Object.values(imgs), beret].map((img) => img.decode().catch(() => {})))

export const images = imgs
