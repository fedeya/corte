// The secret path's layer on the site: every page loads it (apps/docs/index.html).
//
// For everyone: Clac in the console, a tab that minds being left, and on the home's cartoon a moth
// that wanders the picture (and a timecode burned in where Clac goes dark). Under that, four pokes,
// found by poking things on the site (site-pokes.js): the top bar's logo, Clac on the home's stage,
// the moth, the footer's seal. Each one found infects the site a little more (site-infect.js). Two
// are doors, open every time: Clac leads under the page, to a terminal (/funcion/under/); the moth
// burns the film, and Clac cuts the whole site: `?corte=cut` runs the finale (finale.js, its own
// file). All four found, and the cut runs too.

import { doors, find, hasFound, POKES, read, visit, woken } from "./state.js"
import { greet, mindTheTab } from "./site-console.js"
import { live, startInfection } from "./site-infect.js"
import { frameShown, startMoth, watchStills } from "./site-moth.js"
import { changed, everyFrame, mountLayers, startClock } from "./site-pin.js"
import { found, heroPoint, nudges, startPokes } from "./site-pokes.js"

/**
 * The home's short, as the moth door reads it. A new short fills in this table and nothing else:
 *
 * - `stills`: the numbered stills the home's projector draws on its canvas; the frame on the
 *   screen is the number in the last one drawn. Or `video` (a selector) and `fps`, for a short
 *   played as a <video>: the frame is its time by its rate.
 * - `darks`: the frames (first and last, inclusive) where Clac's face goes dark: they carry the
 *   burned-in timecode.
 * - `mothFrames`: how many frames a dark stretch must last for the moth to come out in it; the
 *   flashes shorter than that show only the timecode.
 * - `beam`: where the projector's light is, as fractions of the picture shown, wide and tall (a
 *   phone held upright): the moth flutters around it. `beams` may set it per dark stretch, by its
 *   first frame, where the light moves.
 * - `topBar`: the height of the site's top bar, which covers the top of the picture.
 */
const reel = {
  stills: /\/rollo\/frames(?:-tall)?\/(\d+)\.avif$/,
  // The rollo cartoon, at its 12 stills a second.
  darks: [
    // Clac's other face, a flash.
    [156, 158],
    // "I like that in a boss.": the black card, where a moth in the beam shows best.
    [463, 503],
    // The mask slips.
    [601, 607],
    // "Sometimes a little too well."
    [648, 671],
    // The end: the full dark face, and the lunge.
    [1044, 1067],
  ],
  mothFrames: 8,
  beam: { wide: { x: 0.7, y: 0.2 }, tall: { x: 0.74, y: 0.27 } },
  beams: {
    // The black card: over its words, clear of them.
    463: { wide: { x: 0.62, y: 0.24 }, tall: { x: 0.66, y: 0.26 } },
  },
  topBar: 60,
  timecode: "05:02",
}

// Before the site's projector draws anything it can: the frame is read off what it draws.
if (reel.stills) watchStills(reel.stills)

const level = () => read().level

/**
 * An effect is on once its own poke is found, or once the level reaches it: they stack. Once the
 * site is cut they're gone, until the poke is done again: then it's back for that visit.
 */
const effect = (poke, from) => () => {
  const state = read()
  return woken(poke) || (state.level < 5 && (hasFound(poke, state) || state.level >= from))
}

/** Where the eyes glance, now and then: at the next poke still to find. */
const glanceAt = () => {
  const state = read()
  const next = POKES.find((poke) => poke !== "logo" && !hasFound(poke, state))
  if (next === "hero" || next === "moth") {
    const hero = heroPoint()
    if (hero) return hero
    if (next === "moth" && location.pathname === "/") {
      return { x: window.innerWidth * 0.7, y: window.innerHeight * 0.35 }
    }
  }
  // The seal is at the bottom of every page: they look down.
  return { x: window.innerWidth * 0.2, y: window.innerHeight * 4 }
}

const stylesheet = () => {
  const link = document.createElement("link")
  link.rel = "stylesheet"
  link.href = new URL("./site.css", import.meta.url).href
  document.head.append(link)
}

/** `?corte=cut` on any page: the finale, once per page; until finale.js exists, nothing. */
let finaleRan = ""
const finale = () => {
  const url = location.pathname + location.search
  if (new URLSearchParams(location.search).get("corte") !== "cut" || finaleRan === url) return
  finaleRan = url
  import("./finale.js").then((module) => module.run?.()).catch(() => undefined)
}

const HOLE = "corte-secreto-hole"
const hole = () => {
  try {
    return hasFound("moth") && level() < 5 ? JSON.parse(localStorage.getItem(HOLE) ?? "null") : null
  } catch {
    return null
  }
}

const start = () => {
  visit()
  stylesheet()
  mountLayers()
  const state = read()
  const next = state.level === 0 ? "moth" : POKES.find((poke) => !hasFound(poke, state))
  greet(state.level, next ? nudges[next] : undefined)
  mindTheTab(level)
  everyFrame(
    startMoth({
      reel,
      // A door: it comes out every time Clac looks dark, found before or not, the site cut or not.
      active: () => location.pathname === "/" && !paused,
      door: (burned) => {
        localStorage.setItem(HOLE, JSON.stringify(burned))
        live.links = true
        found("moth")
      },
      scarred: () => (location.pathname === "/" && !paused ? hole() : null),
      // The stage before the show covers the film until the lights go down.
      filmShowing: () => Number(getComputedStyle(document.querySelector("main video") ?? document.body).opacity) < 0.5,
    }),
  )
  startInfection({
    on: { eyes: effect("logo", 1), tiny: effect("hero", 2), links: effect("moth", 3), title: effect("seal", 4) },
    level,
    glanceAt,
    sealHint: () => hasFound("hero") && !hasFound("seal") && level() < 5,
  })
  startPokes()
  startClock()
  finale()
  window.addEventListener("secreto:route", finale)
  window.addEventListener("popstate", finale)
  // A level raised here or in another tab changes the page at once.
  window.addEventListener("corte-secreto", changed)
  window.addEventListener("storage", (event) => event.key === "corte-secreto" && changed())
}

let paused = false
/** For the finale or a test: `secretoSite.pause()` hides the moth; `frame()` is the cartoon's frame. */
window.secretoSite = { frame: frameShown, pause: (on = true) => (paused = on), level, changed, find, doors }

if (document.body) start()
else document.addEventListener("DOMContentLoaded", start, { once: true })
