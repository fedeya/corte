// The moth door, on the home's cartoon: a moth wandering over the picture the whole film, which flies
// into the projector's beam where Clac's face goes dark (and a timecode burns in). Click the moth and
// the film burns through.
// Which frames are dark and where the beam is come from the table in site.js (`reel`), so a new
// short only fills that in.

import { burn, paintHole } from "./site-burn.js"
import { place, screenLayer } from "./site-pin.js"

/** What the home's picture shows now: the element it is drawn in and the frame's number. */
let shown

/**
 * Reads the frame off the stills the projector draws: it draws each frame from an image whose file
 * is numbered, so the number of the last one drawn on a canvas is the frame on the screen. Set up
 * as early as possible; it only watches, and draws nothing itself.
 */
export const watchStills = (pattern) => {
  // Kept unbound on purpose: the patch below calls it with each canvas's own context as `this`.
  // oxlint-disable-next-line typescript/unbound-method
  const draw = CanvasRenderingContext2D.prototype.drawImage
  CanvasRenderingContext2D.prototype.drawImage = function (image, ...rest) {
    if (image?.tagName === "IMG") {
      const match = pattern.exec(image.currentSrc || image.src)
      if (match) {
        shown = { element: this.canvas, index: Number(match.at(-1)), tall: this.canvas.height > this.canvas.width }
      }
    }
    return draw.call(this, image, ...rest)
  }
}

/** The frame on the screen, from the stills or, for a short played as a video, from its clock. */
const current = (reel) => {
  if (reel.video) {
    const video = document.querySelector(reel.video)
    if (video?.tagName === "VIDEO" && video.readyState >= 2) {
      return {
        element: video,
        index: Math.floor(video.currentTime * (reel.fps ?? 24)),
        tall: video.videoHeight > video.videoWidth,
      }
    }
  }
  return shown?.element.isConnected ? shown : undefined
}

const mothSvg = `<svg viewBox="-12 -11 24 22" width="100%" height="100%">
  <g class="secreto-wings">
    <path d="M0-1.5C-3-4-7-7.5-10.8-6.4C-11.6-3.4-9-0.2-5.5 0.6L0 1Z" fill="#d9d1be" stroke="#2b2620" stroke-width=".7"/>
    <path d="M0 0.8C-2.6 1.6-6.6 3-6.8 6.2C-4.6 7.6-1.6 5.4 0 2.6Z" fill="#c9bfa8" stroke="#2b2620" stroke-width=".7"/>
    <path d="M0-1.5C3-4 7-7.5 10.8-6.4C11.6-3.4 9-0.2 5.5 0.6L0 1Z" fill="#d9d1be" stroke="#2b2620" stroke-width=".7"/>
    <path d="M0 0.8C2.6 1.6 6.6 3 6.8 6.2C4.6 7.6 1.6 5.4 0 2.6Z" fill="#c9bfa8" stroke="#2b2620" stroke-width=".7"/>
    <path d="M-7-4.6C-6-3.6-4.5-3-3-2.8M7-4.6C6-3.6 4.5-3 3-2.8" fill="none" stroke="#7a705f" stroke-width=".5"/>
  </g>
  <ellipse cx="0" cy="0.6" rx="1.5" ry="4.6" fill="#3a342b"/>
  <path d="M-0.6-3.6C-1.6-6-3-7.4-4.4-8.4M0.6-3.6C1.6-6 3-7.4 4.4-8.4" fill="none" stroke="#2b2620" stroke-width=".55"/>
</svg>`

/**
 * `active`: whether the moth may come out; `door(hole)`: what the burn does once the film runs
 * again; `scarred()`: the hole to leave in the film, if one was burned; `filmShowing()`: whether the
 * film (not the stage before it) is what the screen shows.
 */
export const startMoth = ({ reel, active, door, scarred, filmShowing }) => {
  const timecode = document.createElement("div")
  timecode.className = "secreto-timecode"
  timecode.textContent = reel.timecode
  const shadow = document.createElement("div")
  shadow.className = "secreto-moth-shadow"
  shadow.innerHTML = mothSvg
  const moth = document.createElement("button")
  moth.type = "button"
  moth.className = "secreto-moth"
  moth.tabIndex = -1
  moth.setAttribute("aria-hidden", "true")
  moth.innerHTML = `<span class="secreto-moth-body">${mothSvg}</span>`
  screenLayer.append(shadow, timecode, moth)
  const hide = () => {
    timecode.hidden = true
    moth.hidden = true
    shadow.hidden = true
  }
  hide()

  let burning = false
  let last = { x: 0, y: 0 }
  let box
  let since = 0
  moth.addEventListener("click", (event) => {
    event.preventDefault()
    event.stopPropagation()
    const now = current(reel)
    if (burning || !now || !box) return
    burning = true
    const rect = moth.getBoundingClientRect()
    const film = now.element.getBoundingClientRect()
    const at = box
    hide()
    void burn({ film: now.element, box, from: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } }).then(
      (hole) => {
        burning = false
        // The hole, kept as fractions of the film's screen, so it stays where it burned.
        door({
          x: (at.left + hole.x * at.width - film.left) / film.width,
          y: (at.top + hole.y * at.height - film.top) / film.height,
          r: (hole.r * Math.min(at.width, at.height)) / Math.min(film.width, film.height),
          seed: hole.seed,
        })
      },
    )
  })

  // The hole the moth burned, left in the film wherever the film shows.
  const scar = document.createElement("canvas")
  scar.className = "secreto-scar"
  screenLayer.prepend(scar)
  const showScar = () => {
    const hole = scarred?.()
    const now = hole && !burning ? current(reel) : undefined
    const showing = now && now.element.isConnected && filmShowing?.() !== false
    if (!showing) return (scar.hidden = true)
    const rect = now.element.getBoundingClientRect()
    const top = Math.max(rect.top, reel.topBar ?? 0)
    if (Math.min(rect.bottom, window.innerHeight) - top < 80) return (scar.hidden = true)
    scar.hidden = false
    // Clipped to where the film shows under the top bar.
    scar.style.clipPath = `inset(${Math.max(0, top - rect.top).toFixed(0)}px 0 0 0)`
    place(scar, { left: rect.left, top: rect.top, width: rect.width, height: rect.height })
    const key = `${Math.round(rect.width)}x${Math.round(rect.height)}`
    if (scar.dataset.key !== key) {
      scar.dataset.key = key
      paintHole(scar, rect.width, rect.height, hole)
    }
  }

  /** How far the moth has gone toward the beam: 0 wandering, 1 in it. */
  let pull = 0
  /** The beam it last flew to, kept while it drifts back out. */
  let lamp
  let then = 0
  return (time) => {
    showScar()
    const now = active() && !burning && filmShowing?.() !== false ? current(reel) : undefined
    if (!now) {
      since = 0
      pull = 0
      return hide()
    }
    const dark = reel.darks.find(([from, to]) => now.index >= from && now.index <= to)
    // Where the picture shows, under the top bar and inside the window.
    const rect = now.element.getBoundingClientRect()
    const top = Math.max(rect.top, reel.topBar ?? 0)
    const bottom = Math.min(rect.bottom, window.innerHeight)
    const left = Math.max(rect.left, 0)
    const right = Math.min(rect.right, window.innerWidth)
    if (bottom - top < window.innerHeight * 0.4 || right - left < 100) return hide()
    box = { left, top, width: right - left, height: bottom - top }
    const narrow = box.width < 600
    // The timecode, burned into the print where Clac goes dark: low on the left, flickering with the lamp.
    timecode.hidden = !dark
    if (dark) {
      timecode.style.transform = `translate(${(left + box.width * 0.05).toFixed(1)}px, ${(bottom - box.height * 0.07 - 16).toFixed(1)}px)`
      timecode.style.opacity = (0.5 + Math.random() * 0.16).toFixed(2)
    }
    if (!since) since = time
    const t = time / 1000
    const step = Math.min(0.1, then ? (time - then) / 1000 : 0)
    then = time
    // Where Clac stays dark long enough, it flies to the projector's beam, as a moth goes to a lamp.
    const drawn = dark && dark[1] - dark[0] + 1 >= (reel.mothFrames ?? 8)
    if (drawn) lamp = reel.beams?.[dark[0]] ?? reel.beam
    pull = Math.max(0, Math.min(1, pull + (drawn ? step / 0.9 : -step / 2.5)))
    const ease = pull * pull * (3 - 2 * pull)
    const reach = Math.min(box.width, box.height)
    // Otherwise it wanders the whole picture, slow enough to catch, with a little flutter: the wings
    // do the fast part.
    const roam = {
      x: 0.5 + 0.32 * Math.sin(t * 0.21) + 0.08 * Math.sin(t * 0.53 + 2),
      y: 0.45 + 0.22 * Math.sin(t * 0.29 + 1) + 0.06 * Math.sin(t * 0.71),
    }
    const beam = lamp ? (narrow || now.tall ? lamp.tall : lamp.wide) : roam
    const x =
      left +
      box.width * (roam.x + (beam.x - roam.x) * ease) +
      reach * (0.06 * Math.sin(t * 0.8) * ease + 0.012 * Math.sin(t * 3.1 + 1))
    const y =
      top +
      box.height * (roam.y + (beam.y - roam.y) * ease) +
      reach * (0.04 * Math.sin(t * 0.6 + 2) * ease + 0.012 * Math.sin(t * 3.7))
    const turn = Math.max(-25, Math.min(25, (x - last.x) * 6))
    last = { x, y }
    const half = 48
    moth.hidden = false
    moth.style.opacity = String(Math.min(1, (time - since) / 400))
    moth.style.transform = `translate(${(x - half).toFixed(1)}px, ${(y - half).toFixed(1)}px) rotate(${turn.toFixed(1)}deg)`
    // Its shadow on the screen, big and soft, as a moth in a beam casts one.
    shadow.hidden = false
    shadow.style.transform = `translate(${(x + reach * 0.09 - 50).toFixed(1)}px, ${(y + reach * 0.12 - 45).toFixed(1)}px) rotate(${turn.toFixed(1)}deg)`
  }
}

/** For checking from the console or a test: the frame the home's picture shows. */
export const frameShown = () => shown?.index
