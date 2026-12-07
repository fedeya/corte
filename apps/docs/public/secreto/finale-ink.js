// 1930 takes over the real site: the colors drain, grain, the lamp flickers, the picture weaves in
// the gate, headings boil and are re-lettered, and the scrollbar becomes a strip of film.
// Adapted from THE CUT's ink.js.

import * as A from "./finale-audio.js"
import { grain, flicker, strip, sleep } from "./finale-stage.js"

const html = document.documentElement
const noise = document.getElementById("finale-boil-noise")

const tiles = []
for (let k = 0; k < 5; k++) {
  const c = document.createElement("canvas")
  c.width = 200
  c.height = 200
  const g = c.getContext("2d")
  const img = g.createImageData(200, 200)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 150 + Math.random() * 105
    img.data[i] = v
    img.data[i + 1] = v * 0.98
    img.data[i + 2] = v * 0.93
    img.data[i + 3] = Math.random() < 0.5 ? 255 : 0
  }
  g.putImageData(img, 0, 0)
  g.fillStyle = "rgba(20,16,10,.8)"
  for (let d = 0; d < 6; d++) {
    g.fillRect(Math.random() * 200, Math.random() * 200, 1 + Math.random() * 2, 1 + Math.random() * 2)
  }
  if (k === 2) g.fillRect(70 + Math.random() * 60, 0, 1, 200)
  tiles.push(`url(${c.toDataURL()})`)
}

let level = 0
let frame = 0
let weave = true
const app = () => document.getElementById("app")

const tickFrame = () => {
  frame++
  if (level > 0) {
    grain.style.backgroundImage = tiles[frame % tiles.length]
    grain.style.backgroundPosition = `${Math.random() * 200}px ${Math.random() * 200}px`
    grain.style.opacity = String(level * (0.5 + Math.random() * 0.12))
    flicker.style.opacity = String(level * Math.random() * 0.09)
    const a = app()
    if (a && weave) {
      const k = level * level
      a.style.translate = `${((Math.random() - 0.5) * 2.2 * k).toFixed(2)}px ${((Math.random() - 0.5) * 3 * k).toFixed(2)}px`
    }
  }
  if (noise && document.querySelector("[data-finale-inked]")) noise.setAttribute("seed", String((frame % 4) + 1))
}
setInterval(tickFrame, 1000 / 12)

/** How far the site has gone to 1930, 0 to 1. */
export const setLevel = (l) => {
  level = l
  html.style.setProperty("--finale-ink", String(l))
  html.classList.toggle("finale-paper", l >= 0.5)
  if (l <= 0) {
    grain.style.opacity = "0"
    flicker.style.opacity = "0"
    const a = app()
    if (a) a.style.translate = ""
  }
}
export const getLevel = () => level

/** Stops the picture weaving (while the reader has to aim at something small). */
export const steady = (on) => {
  weave = !on
  if (on) {
    const a = app()
    if (a) a.style.translate = ""
  }
}

/** Flickers `els` between now and 1930 for a few frames, then leaves them in 1930. */
export const inkify = async (...els) => {
  const live = els.filter((el) => el && el.isConnected)
  for (let i = 0; i < 5; i++) {
    for (const el of live) el.toggleAttribute("data-finale-inked", i % 2 === 0)
    A.tick(0.8)
    await sleep(i < 3 ? 60 : 110)
  }
  for (const el of live) el.setAttribute("data-finale-inked", "")
}

/** Takes 1930 off the page again. */
export const uninkAll = () => {
  for (const el of document.querySelectorAll("[data-finale-inked]")) el.removeAttribute("data-finale-inked")
}

// ---------- the strip ----------

const thumb = document.createElement("div")
thumb.id = "finale-strip-thumb"
const num = document.createElement("span")
thumb.append(num)
strip.append(thumb)
let on = false

const update = () => {
  if (!on) return
  const vh = window.innerHeight
  const max = Math.max(1, document.documentElement.scrollHeight - vh)
  const y = window.scrollY
  const th = Math.max(34, (vh / (max + vh)) * vh)
  thumb.style.height = `${th}px`
  thumb.style.transform = `translateY(${(y / max) * (vh - th)}px)`
  strip.style.backgroundPositionY = `${-y * 0.6}px`
  num.textContent = String(Math.floor(y / 40)).padStart(4, "0")
}
window.addEventListener("scroll", update, { passive: true })
window.addEventListener("resize", update)
setInterval(update, 500)

export const showStrip = (show = true) => {
  on = show
  html.classList.toggle("finale-strip", show)
  strip.classList.toggle("on", show)
  update()
}
