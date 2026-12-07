// The four pokes on the real site, found in any order, each answered on the spot (state.js `find`):
//
// logo  the top bar's Clac, tapped three times: he wobbles and squeaks, then his eyes open and follow.
// hero  Clac on the home's stage, tapped three times: he flinches more each time, then his dark face
//       flashes over him, the house lights dip, a tiny Clac jumps out of the picture, and the page
//       follows it down, under the site, to the terminal (doors.terminal). A door: every time.
// moth  the moth wandering the cartoon (site-moth.js): the film burns, and Clac cuts the whole site
//       (the finale, finale.js). A door.
// seal  the footer's seal, tapped three times: it knocks, then the page cuts to its title, and the
//       title's last word is crossed out and lettered over: "cut".
//
// Every one works every time, found before or not, the site cut or not: a poke done again brings
// its effect back for that visit (state.js `wake`). All four found, and the cut runs too.

import { doors, find, hasFound, POKES, read, wake } from "./state.js"
import { live, sitting } from "./site-infect.js"
import { screenLayer } from "./site-pin.js"
import * as Sound from "./site-sound.js"

/** Where Clac stands on the hero's stage, as fractions of the picture, wide and held upright. */
const heroClac = { wide: { x0: 0.565, x1: 0.83, y0: 0.26, y1: 0.86 }, tall: { x0: 0.29, x1: 0.71, y0: 0.56, y1: 0.92 } }
/** How long between taps still counts as one knocking. */
const between = 2500

const counts = new Map()
const tap = (name) => {
  const now = performance.now()
  const last = counts.get(name)
  const count = last && now - last.at < between ? last.count + 1 : 1
  counts.set(name, { count, at: now })
  return count
}

const inside = (event, rect, grow = 0) =>
  event.clientX >= rect.left - grow &&
  event.clientX <= rect.right + grow &&
  event.clientY >= rect.top - grow &&
  event.clientY <= rect.bottom + grow

const logoImage = () =>
  [...document.querySelectorAll('header a[href="/"] img')].find((img) => img.getBoundingClientRect().width > 0)
const sealImage = () => document.querySelector('footer img[src*="clac-seal"]')
const eyesOver = (which) =>
  [...screenLayer.children, ...(document.getElementById("secreto-page")?.children ?? [])].filter(
    (el) => el.classList?.contains("secreto-eyes") && el.dataset.for === which,
  )

/** A wobble on the element and whatever is drawn over it, wider with each tap. */
const wobble = (elements, tap, { spin = false } = {}) => {
  const a = 6 + tap * 5
  const frames = spin
    ? [
        { transform: "rotate(0)" },
        { transform: `rotate(${-a * 2}deg) scale(1.06)` },
        { transform: `rotate(${a}deg)` },
        { transform: "rotate(0)" },
      ]
    : [
        { transform: "rotate(0) scale(1)" },
        { transform: `rotate(${-a}deg) scale(${1 + tap * 0.04}, ${1 - tap * 0.04})` },
        { transform: `rotate(${a * 0.7}deg) scale(${1 - tap * 0.03}, ${1 + tap * 0.05})` },
        { transform: `rotate(${-a * 0.3}deg)` },
        { transform: "rotate(0) scale(1)" },
      ]
  // Added to whatever the element already has: the eyes are placed by a transform of their own.
  for (const element of elements) {
    element.animate(frames, { duration: 360 + tap * 90, easing: "ease-out", composite: "add" })
  }
}

/** Where the eyes are in each mark, as fractions of it: their middle, and how wide and tall both are. */
const lids = { logo: { x: 0.497, y: 0.612, w: 0.46, h: 0.19 }, seal: { x: 0.495, y: 0.525, w: 0.2, h: 0.095 } }

/** A blink: the mark's eyes shut a moment, lids drawn down over them. */
const blink = (image, which) => {
  const rect = image.getBoundingClientRect()
  const eyes = lids[which]
  const lid = document.createElement("div")
  lid.className = "secreto-lid"
  const width = eyes.w * rect.width
  const height = eyes.h * rect.height
  lid.style.cssText = `position:fixed;width:${width}px;height:${height}px;left:${rect.left + eyes.x * rect.width - width / 2}px;top:${rect.top + eyes.y * rect.height - height / 2}px`
  document.body.append(lid)
  void lid
    .animate(
      [
        { transform: "scaleY(0)" },
        { transform: "scaleY(1)", offset: 0.4 },
        { transform: "scaleY(1)", offset: 0.6 },
        { transform: "scaleY(0)" },
      ],
      { duration: 260 },
    )
    .finished.then(() => lid.remove())
}

// ——— the cut: all four found ———

let cutting = false
/** `door`: the moth's, which opens every time, even for who already saw the site cut. */
const cut = async (door = false) => {
  if (cutting || (!door && read().level >= 5)) return
  cutting = true
  // A beat of silence, then the house lights go down on the page.
  await sleep(900)
  const dark = document.createElement("div")
  dark.className = "secreto-dark"
  document.body.append(dark)
  Sound.lightsDown()
  await dark.animate([{ opacity: 0 }, { opacity: 0.92 }], { duration: 1500, easing: "ease-in", fill: "forwards" })
    .finished
  await sleep(300)
  if (location.pathname === "/") {
    // The home is where the finale opens: it runs here, on this page, from its slate.
    history.replaceState(history.state, "", doors.cut)
    await sleep(900)
    void dark
      .animate([{ opacity: 0.92 }, { opacity: 0 }], { duration: 500, fill: "forwards" })
      .finished.then(() => dark.remove())
  } else location.assign(doors.cut)
}

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** Clac is out of the picture: the lights go down and the page follows it under the site, to the terminal. */
let following = false
const under = async () => {
  if (following) return
  following = true
  // Let it land its jump first.
  await sleep(1200)
  const dark = document.createElement("div")
  dark.className = "secreto-dark"
  document.body.append(dark)
  Sound.lightsDown()
  await dark.animate([{ opacity: 0 }, { opacity: 0.96 }], { duration: 900, easing: "ease-in", fill: "forwards" })
    .finished
  location.assign(doors.terminal)
}

/**
 * Keeps `poke` found and says so in the console. Two of them are doors: the moth, burned, and Clac
 * cuts the whole site (the finale); Clac on the stage, poked out of the picture, and the page follows
 * it down to the terminal. The logo and the seal are smaller; all four, and the cut runs too.
 */
export const found = (poke) => {
  const state = find(poke)
  const left = POKES.filter((name) => !state.found.includes(name))
  console.log(
    `%c${said[poke]}`,
    "font-family:ui-monospace,Menlo,monospace;font-size:12px;font-weight:bold;color:#141311",
  )
  if (poke === "moth") void cut(true)
  else if (poke === "hero") void under()
  else if (!left.length) void cut()
  else {
    console.log(
      `%c${nudges[left[0]]}`,
      "font-family:ui-monospace,Menlo,monospace;font-size:11px;font-style:italic;color:#8a857a",
    )
  }
  return state
}

const said = {
  logo: "now I can see you.",
  hero: "I'm out. follow me.",
  moth: "you burned my picture. now I cut the rest.",
  seal: "I signed your title. you're welcome.",
}
/** Toward the pokes not yet found, one at a time. */
export const nudges = {
  logo: "ps. knock on my head. top left. three times.",
  hero: "ps. I'm on the stage, waiting for you. poke me.",
  moth: "ps. there's a moth loose on my film. catch it.",
  seal: "ps. my seal, down at the bottom. it has three knocks coming.",
}

/** If everything was found and the cut never ran (the visitor left), it runs on the next page. */
export const resume = () => {
  const state = read()
  if (state.level < 5 && POKES.every((name) => hasFound(name, state))) setTimeout(() => void cut(), 2500)
}

// ——— the logo, the seal ———

const startMarks = () => {
  document.addEventListener(
    "click",
    (event) => {
      const logo = logoImage()
      const seal = sealImage()
      if (logo && event.target.closest?.('header a[href="/"]') && inside(event, logo.getBoundingClientRect(), 10)) {
        const count = tap("logo")
        // Home is where the link goes: on the home it has nowhere to go, so it just knocks.
        if (location.pathname === "/" || count > 1) event.preventDefault()
        const done = hasFound("logo")
        wobble([logo, ...eyesOver("logo")], Math.min(count, 3))
        Sound.squeak(Math.min(count, 3))
        if (count === 1 && !done) setTimeout(() => blink(logo, "logo"), 420)
        // Every third knock, found before or not, the site cut or not: the eyes open again.
        if (count >= 3) {
          counts.delete("logo")
          wake("logo")
          live.eyes = true
          setTimeout(() => {
            Sound.whistleUp()
            found("logo")
          }, 250)
        }
        return
      }
      if (seal && event.target.closest?.("footer a") && inside(event, seal.getBoundingClientRect(), 8)) {
        // The seal knocks; the word beside it still goes home.
        event.preventDefault()
        const count = tap("seal")
        const done = hasFound("seal")
        wobble([seal, ...eyesOver("seal")], Math.min(count, 3), { spin: count >= 3 })
        Sound.knock(Math.min(count, 3))
        if (count === 1 && !done) setTimeout(() => blink(seal, "seal"), 380)
        // Every third knock, as the logo's: the title gets cut again.
        if (count >= 3) {
          counts.delete("seal")
          wake("seal")
          setTimeout(() => void cutToTitle(), 450)
        }
      }
    },
    true,
  )
}

/** A splice to the top of the page, where the title gets signed. */
const cutToTitle = async () => {
  const flash = document.createElement("div")
  flash.className = "secreto-splice"
  document.body.append(flash)
  const fade = flash.animate(
    [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }],
    { duration: 420 },
  )
  await sleep(140)
  window.scrollTo({ top: 0, behavior: "instant" })
  live.title = true
  found("seal")
  setTimeout(() => Sound.scratch(), 260)
  await fade.finished
  flash.remove()
}

// ——— Clac on the hero's stage ———

/** The hero's picture, when it is lit and on the screen: the stage before the show. */
const stage = () => {
  if (location.pathname !== "/") return undefined
  const video = document.querySelector("main video")
  const picture = document.querySelector("main picture img")
  const element = video ?? picture
  if (!element) return undefined
  const rect = element.getBoundingClientRect()
  if (rect.bottom < 80 || rect.top > window.innerHeight - 80) return undefined
  if (Number(getComputedStyle(element).opacity) < 0.6) return undefined
  const tall = rect.height > rect.width
  const box = tall ? heroClac.tall : heroClac.wide
  return {
    video,
    picture,
    tall,
    rect,
    clac: {
      left: rect.left + box.x0 * rect.width,
      top: rect.top + box.y0 * rect.height,
      width: (box.x1 - box.x0) * rect.width,
      height: (box.y1 - box.y0) * rect.height,
    },
  }
}

/** Where to look for the hero's Clac, for the eyes' glances: his middle, if he's on the screen. */
export const heroPoint = () => {
  const on = stage()
  return on ? { x: on.clac.left + on.clac.width / 2, y: on.clac.top + on.clac.height * 0.35 } : undefined
}

/** Clac flinching: his part of the picture, copied over him, shaken and squashed from his feet. */
const flinch = (on, tap) => {
  const source = on.video && on.video.readyState >= 2 ? on.video : on.picture
  if (!source) return
  const naturalWidth = source.videoWidth || source.naturalWidth
  const naturalHeight = source.videoHeight || source.naturalHeight
  const scale = Math.max(on.rect.width / naturalWidth, on.rect.height / naturalHeight)
  const left = on.rect.left + (on.rect.width - naturalWidth * scale) / 2
  const top = on.rect.top + (on.rect.height - naturalHeight * scale) / 2
  const { clac } = on
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  const canvas = document.createElement("canvas")
  canvas.className = "secreto-flinch"
  canvas.width = Math.round(clac.width * ratio)
  canvas.height = Math.round(clac.height * ratio)
  // Its edges fade into the picture under it, so the shake shows no box around him.
  const fade = "radial-gradient(ellipse 50% 50% at 50% 50%, #000 72%, transparent 100%)"
  canvas.style.cssText = `width:${clac.width}px;height:${clac.height}px;left:${clac.left}px;top:${clac.top}px;position:fixed;transform-origin:50% 100%;-webkit-mask-image:${fade};mask-image:${fade}`
  try {
    canvas
      .getContext("2d")
      .drawImage(
        source,
        (clac.left - left) / scale,
        (clac.top - top) / scale,
        clac.width / scale,
        clac.height / scale,
        0,
        0,
        canvas.width,
        canvas.height,
      )
  } catch {
    return
  }
  document.body.append(canvas)
  const shake = 2 + tap * 3
  const squash = 1 - tap * 0.035
  void canvas
    .animate(
      [
        { transform: "translate(0,0) scale(1,1)" },
        { transform: `translate(${shake}px,0) scale(${2 - squash},${squash})` },
        { transform: `translate(${-shake}px,0) scale(1,1)` },
        { transform: `translate(${shake * 0.5}px,0) scale(1,1)` },
        { transform: "translate(0,0) scale(1,1)" },
      ],
      { duration: 240 + tap * 70, easing: "ease-out" },
    )
    .finished.then(() => canvas.remove())
}

/** His other face, over him, flashed. */
const darkFace = (on) => {
  const face = document.createElement("img")
  face.src = `/rollo/hero/known${on.tall ? "-tall" : ""}.jpg`
  face.alt = ""
  face.className = "secreto-darkface"
  const { rect, clac } = on
  // Only over him, fading out at the edges, so the words beside him stay.
  const cx = clac.left - rect.left + clac.width / 2
  const cy = clac.top - rect.top + clac.height / 2
  const mask = `radial-gradient(ellipse ${(clac.width * 0.62).toFixed(0)}px ${(clac.height * 0.56).toFixed(0)}px at ${cx.toFixed(0)}px ${cy.toFixed(0)}px, #000 70%, transparent 100%)`
  face.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;object-fit:cover;-webkit-mask-image:${mask};mask-image:${mask}`
  document.body.append(face)
  void face
    .animate(
      [
        { opacity: 0 },
        { opacity: 1, offset: 0.08 },
        { opacity: 1, offset: 0.3 },
        { opacity: 0, offset: 0.4 },
        { opacity: 1, offset: 0.48 },
        { opacity: 1, offset: 0.62 },
        { opacity: 0 },
      ],
      { duration: 1100 },
    )
    .finished.then(() => face.remove())
}

/** The house lights dipping, and coming back. */
const dip = () => {
  const dark = document.createElement("div")
  dark.className = "secreto-dark"
  document.body.append(dark)
  void dark
    .animate([{ opacity: 0 }, { opacity: 0.62, offset: 0.25 }, { opacity: 0.62, offset: 0.55 }, { opacity: 0 }], {
      duration: 1300,
      easing: "ease-in-out",
    })
    .finished.then(() => dark.remove())
}

/** The tiny Clac, jumping out of the picture onto the page, and off the screen. */
const jumpOut = (on) => {
  const jumper = document.createElement("div")
  jumper.className = "secreto-jumper"
  jumper.innerHTML = sitting
  const size = Math.max(34, on.clac.height * 0.22)
  const x = on.clac.left + on.clac.width / 2 - size / 2
  const y = on.clac.top + on.clac.height * 0.3
  jumper.style.cssText = `position:fixed;left:0;top:0;width:${size * 0.85}px;height:${size}px;z-index:2147480001`
  document.body.append(jumper)
  const toX = on.tall ? window.innerWidth * 0.1 - x : window.innerWidth * 0.92 - x
  const peak = -Math.min(260, y - 30)
  const frames = Array.from({ length: 11 }, (_, i) => {
    const t = i / 10
    const fx = x + toX * t
    const fy = y + peak * 4 * t * (1 - t) + (t > 0.5 ? (t - 0.5) * 2 * (window.innerHeight - y + 80) : 0)
    return { transform: `translate(${fx}px, ${fy}px) rotate(${t * 540}deg) scale(${1 - t * 0.35})` }
  })
  void jumper
    .animate(frames, { duration: 1100, easing: "cubic-bezier(.3,.1,.6,1)", fill: "forwards" })
    .finished.then(() => jumper.remove())
}

const startHero = () => {
  document.addEventListener(
    "click",
    (event) => {
      if (event.target.closest?.("a, button, input, code, #secreto-screen *")) return
      const on = stage()
      if (
        !on ||
        !inside(
          event,
          {
            left: on.clac.left,
            top: on.clac.top,
            right: on.clac.left + on.clac.width,
            bottom: on.clac.top + on.clac.height,
          },
          6,
        )
      ) {
        return
      }
      const count = Math.min(3, tap("hero"))
      flinch(on, count)
      Sound.boing(count)
      // Every third poke, even found before: it's a door, and opens each time.
      if (count < 3) return
      counts.delete("hero")
      Sound.sting()
      darkFace(on)
      dip()
      setTimeout(() => {
        Sound.leap()
        jumpOut(on)
        found("hero")
      }, 650)
    },
    true,
  )
}

export const startPokes = () => {
  startMarks()
  startHero()
  resume()
}
