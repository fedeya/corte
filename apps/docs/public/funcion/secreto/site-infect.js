// The real site, infected a little more with each poke found (site-pokes.js), each effect on once
// its own poke is found or the level reaches it, so they stack:
//
// logo, or level 1   Clac's eyes in the top bar's mark and the footer's seal follow the cursor.
// hero, or level 2   a tiny Clac sits on the page, and isn't there when you look again; copying
//                    from the docs now and then comes back with a word "[cut]".
// moth, or level 3   nav links go missing; the ones he cut lie at the bottom of the page, clickable.
// seal, or level 4   the page's title has its last word crossed out and "cut" lettered by hand.
// level 5            all clean again, signed: "Projectionist: you", and a quiet "uncut".
//
// Nothing here goes inside the site's #app: it all sits on the layers of site-pin.js, or after #app.

import { reset } from "./state.js"
import { everyFrame, everySlow, inLayer, onChange, pageLayer, pinned, place, screenLayer } from "./site-pin.js"
import * as Sound from "./site-sound.js"

const svgNs = "http://www.w3.org/2000/svg"
const ink = "#141311"
const paper = "#F1EEE6"

/** Set by a poke just before it is found, so its effect arrives animated, there and then. */
export const live = { eyes: false, links: false, title: false }

// ——— 1: the eyes ———

/**
 * Where Clac's eyes are in each mark, as fractions of the image's box: the white (its centre and
 * radii) and the pupil's radii. Measured on clac-icon.png (192²) and clac-seal.svg (676×689).
 */
const marks = [
  {
    name: "logo",
    find: () =>
      [...document.querySelectorAll('header a[href="/"] img')].find(
        (img) => /clac-icon\.png/.test(img.src) && img.getBoundingClientRect().width > 0,
      ),
    eyes: [
      { x: 0.36, y: 0.612, rx: 0.084, ry: 0.086, px: 0.05, py: 0.052 },
      { x: 0.635, y: 0.612, rx: 0.083, ry: 0.086, px: 0.05, py: 0.052 },
    ],
  },
  {
    name: "seal",
    find: () => document.querySelector('footer img[src*="clac-seal"]'),
    eyes: [
      { x: 0.439, y: 0.528, rx: 0.04, ry: 0.044, px: 0.019, py: 0.026 },
      { x: 0.552, y: 0.521, rx: 0.033, ry: 0.044, px: 0.016, py: 0.024 },
    ],
  },
]

let pointer = { x: window.innerWidth / 2, y: window.innerHeight * 0.4, at: 0 }
const look = (event) => {
  pointer = { x: event.clientX, y: event.clientY, at: performance.now() }
}
window.addEventListener("pointermove", look, { passive: true })
window.addEventListener("pointerdown", look, { passive: true })

const eyesFor = (mark) => {
  const svg = document.createElementNS(svgNs, "svg")
  svg.setAttribute("class", "secreto-eyes")
  svg.setAttribute("viewBox", "0 0 1 1")
  svg.setAttribute("preserveAspectRatio", "none")
  svg.dataset.for = mark.name
  const pupils = mark.eyes.map((eye) => {
    const white = document.createElementNS(svgNs, "ellipse")
    white.setAttribute("cx", eye.x)
    white.setAttribute("cy", eye.y)
    white.setAttribute("rx", eye.rx)
    white.setAttribute("ry", eye.ry)
    white.setAttribute("fill", paper)
    const pupil = document.createElementNS(svgNs, "ellipse")
    pupil.setAttribute("rx", eye.px)
    pupil.setAttribute("ry", eye.py)
    pupil.setAttribute("fill", ink)
    svg.append(white, pupil)
    return pupil
  })
  return { svg, pupils }
}

const startEyes = (on, glanceAt) => {
  const drawn = marks.map((mark) => ({ mark, ...eyesFor(mark), image: null, sticky: false }))
  onChange(() => {
    const opening = live.eyes
    live.eyes = false
    for (const entry of drawn) {
      const image = on() ? entry.mark.find() : null
      entry.image = image ?? null
      if (!image) {
        entry.svg.remove()
        continue
      }
      entry.sticky = pinned(image)
      const layer = entry.sticky ? screenLayer : pageLayer
      if (entry.svg.parentNode !== layer) {
        layer.append(entry.svg)
        // They open: wide, the moment they're found; a slow blink open on a page that loads with them.
        entry.svg.animate(
          opening
            ? [{ transform: "scaleY(0.05)" }, { transform: "scaleY(1.25)", offset: 0.6 }, { transform: "scaleY(1)" }]
            : [{ transform: "scaleY(0.05)" }, { transform: "scaleY(1)" }],
          { duration: opening ? 520 : 900, easing: "ease-out", composite: "add" },
        )
      }
    }
  })
  /** Now and then they glance at the next thing to poke: every eight seconds, for a second and a half. */
  const glancing = () => {
    const t = performance.now() % 8000
    return t > 6500 ? glanceAt?.() : undefined
  }
  const update = (sticky) => () => {
    for (const entry of drawn) {
      if (!entry.image || entry.sticky !== sticky || !entry.image.isConnected) continue
      const rect = entry.image.getBoundingClientRect()
      place(entry.svg, inLayer(rect, sticky))
      // On a phone, with no pointer, they watch the middle of the screen, and wander a little.
      const idle = performance.now() - pointer.at > 4000
      const t = performance.now() / 1000
      const target =
        glancing() ??
        (idle
          ? {
              x: window.innerWidth / 2 + Math.sin(t * 0.4) * 120,
              y: window.innerHeight * 0.45 + Math.sin(t * 0.27) * 80,
            }
          : pointer)
      entry.mark.eyes.forEach((eye, index) => {
        const cx = rect.left + eye.x * rect.width
        const cy = rect.top + eye.y * rect.height
        const dx = target.x - cx
        const dy = target.y - cy
        const distance = Math.hypot(dx, dy) || 1
        const pull = Math.min(1, distance / 160)
        const roomX = (eye.rx - eye.px) * 0.85
        const roomY = (eye.ry - eye.py) * 0.85
        const pupil = entry.pupils[index]
        pupil.setAttribute("cx", (eye.x + (dx / distance) * roomX * pull).toFixed(4))
        pupil.setAttribute("cy", (eye.y + (dy / distance) * roomY * pull).toFixed(4))
      })
    }
  }
  everyFrame(update(true))
  everyFrame(update(false))
}

// ——— 2: the tiny Clac, and the copy that comes back cut ———

/** Clac sitting on an edge, legs dangling: the seat is at 75% of its height. */
export const sitting = `<svg viewBox="0 0 34 40" width="100%" height="100%">
  <g class="secreto-legs">
    <path class="secreto-leg-a" d="M13 29C12.5 33 10.5 35 10 37.5" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linecap="round"/>
    <path class="secreto-leg-b" d="M21 29C21.5 33 23.5 35 24 37.5" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linecap="round"/>
    <ellipse cx="8.6" cy="38" rx="3.2" ry="1.8" fill="${ink}"/>
    <ellipse cx="25.4" cy="38" rx="3.2" ry="1.8" fill="${ink}"/>
  </g>
  ${body(0)}
  <path d="M7 21C4 22 2.5 25 3 29" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round"/>
  <path d="M27 21C30 22 31.5 25 31 29" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round"/>
  <circle cx="3" cy="29.6" r="2.4" fill="#fff" stroke="${ink}" stroke-width="1"/>
  <circle cx="31" cy="29.6" r="2.4" fill="#fff" stroke="${ink}" stroke-width="1"/>
</svg>`

/** Clac standing, leaning back on the word before it, arms folded: its feet at the bottom. */
const leaning = `<svg viewBox="0 0 34 44" width="100%" height="100%">
  <path d="M13 31C12 35 9 38 8 42" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M20 31C19 35 15 38 13 42" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linecap="round"/>
  <ellipse cx="6.5" cy="42.4" rx="3.4" ry="1.6" fill="${ink}"/>
  <ellipse cx="15.5" cy="42.4" rx="3.4" ry="1.6" fill="${ink}"/>
  <g transform="rotate(-8 17 20)">${body(-1)}</g>
  <path d="M8 24C12 27 20 27 25 24" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round"/>
  <circle cx="11" cy="25.6" r="2.3" fill="#fff" stroke="${ink}" stroke-width="1"/>
  <circle cx="22.5" cy="25.6" r="2.3" fill="#fff" stroke="${ink}" stroke-width="1"/>
</svg>`

/** The clapperboard: the sticks open on top, the slate below with the face; `look` turns the eyes. */
function body(look) {
  return `
  <g transform="rotate(-16 6 9)">
    <rect x="5" y="5" width="25" height="4.2" rx="1" fill="${ink}"/>
    <path d="M9 5.4l3 3.4M15 5.4l3 3.4M21 5.4l3 3.4" stroke="#fff" stroke-width="1.6"/>
  </g>
  <rect x="5" y="9.5" width="24" height="4" rx="1" fill="${ink}"/>
  <path d="M8.5 9.9l3 3.2M14.5 9.9l3 3.2M20.5 9.9l3 3.2" stroke="#fff" stroke-width="1.6"/>
  <rect x="5" y="13" width="24" height="17" rx="2.4" fill="${ink}"/>
  <ellipse cx="13.2" cy="19" rx="3" ry="3.4" fill="#fff"/>
  <ellipse cx="20.8" cy="19" rx="3" ry="3.4" fill="#fff"/>
  <ellipse cx="${13.6 + look}" cy="19.6" rx="1.5" ry="2" fill="${ink}"/>
  <ellipse cx="${21.2 + look}" cy="19.6" rx="1.5" ry="2" fill="${ink}"/>
  <ellipse cx="17" cy="22.6" rx="1.4" ry="1" fill="#fff"/>
  <path d="M12 24.6C14.5 27 19.5 27 22 24.6" fill="none" stroke="#fff" stroke-width="1.1" stroke-linecap="round"/>`
}

/**
 * Where he may be, on this page: the edge of a code block, or leaning on a heading's last word; and
 * on the footer's seal, while it's a poke still to find (`onSeal`), as a hint.
 */
let onSeal = () => false
const perches = () => {
  const found = []
  const seal = document.querySelector('footer img[src*="clac-seal"]')
  if (seal && onSeal()) found.push({ element: seal, pose: "sit", hint: true })
  for (const pre of document.querySelectorAll("main pre")) found.push({ element: pre, pose: "sit" })
  for (const heading of document.querySelectorAll("main article h2, main article h1, footer h2")) {
    found.push({ element: heading, pose: "lean" })
  }
  return found.filter(({ element }) => {
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && getComputedStyle(element).visibility !== "hidden"
  })
}

/** The box he takes at `perch`, in viewport pixels, or nothing where he doesn't fit. */
const seat = (perch) => {
  const rect = perch.element.getBoundingClientRect()
  if (perch.hint) {
    // Astride the seal's rim, at the top.
    const height = 26
    const width = height * (34 / 40)
    return { left: rect.left + rect.width / 2 - width / 2 + 10, top: rect.top - height * 0.62, width, height }
  }
  if (perch.pose === "sit") {
    const height = 30
    const width = height * (34 / 40)
    return { left: rect.right - width - 18, top: rect.top - height * 0.74, width, height }
  }
  const range = document.createRange()
  range.selectNodeContents(perch.element)
  const lines = [...range.getClientRects()].filter((line) => line.width > 0)
  const line = lines.at(-1)
  if (!line) return null
  const size = Number.parseFloat(getComputedStyle(perch.element).fontSize) || 16
  const height = Math.max(20, Math.min(36, size * 1.15))
  const width = height * (34 / 44)
  const left = line.right + 3
  if (left + width > window.innerWidth - 6) return null
  return { left, top: line.bottom - size * 0.2 - height, width, height }
}

const startTinyClac = (on) => {
  const clac = document.createElement("div")
  clac.className = "secreto-tiny"
  let perch = null
  let sticky = false
  let seen = 0
  let gone = false
  let path = ""
  const visible = (box) =>
    box &&
    box.top + box.height > 60 &&
    box.top < window.innerHeight &&
    box.left + box.width > 0 &&
    box.left < window.innerWidth
  /** One of `list`; the seal, while it's a hint, one time in two. */
  const pick = (list) => {
    const hint = list.find((p) => p.hint)
    if (hint && Math.random() < 0.5) return hint
    return list[Math.floor(Math.random() * list.length)] ?? null
  }
  /** Takes him to a perch out of sight, or away for good, on this page. */
  const move = (away) => {
    const all = perches()
    const elsewhere = all.filter((p) => p.element !== perch?.element && !visible(seat(p)))
    perch = away ? null : pick(elsewhere)
    gone = perch === null
    seen = 0
    if (!perch) return clac.remove()
    clac.innerHTML = perch.pose === "sit" ? sitting : leaning
    sticky = pinned(perch.element)
    ;(sticky ? screenLayer : pageLayer).append(clac)
  }
  onChange(() => {
    if (!on()) {
      perch = null
      path = ""
      return clac.remove()
    }
    if (location.pathname !== path) {
      // A new page: he's somewhere on it, anywhere at all.
      path = location.pathname
      gone = false
      const all = perches()
      perch = null
      if (all.length) {
        perch = pick(all)
        clac.innerHTML = perch.pose === "sit" ? sitting : leaning
        sticky = pinned(perch.element)
        ;(sticky ? screenLayer : pageLayer).append(clac)
      }
      seen = 0
    } else if (perch && !perch.element.isConnected && !gone) move(false)
  })
  const update = (want) => () => {
    if (!perch || sticky !== want) return
    const box = seat(perch)
    if (!box) return move(false)
    place(clac, inLayer(box, sticky))
  }
  everyFrame(update(true))
  everySlow(update(false))
  // Seen once, then looked away from: he moves while nobody looks, or leaves.
  everySlow((time) => {
    if (!perch) return
    const box = seat(perch)
    if (visible(box)) {
      if (!seen) seen = time
    } else if (seen && time - seen > 700) move(Math.random() < 0.4)
  })
}

const startCopyCut = (on) => {
  let copies = 0
  document.addEventListener("copy", (event) => {
    if (!on() || !event.clipboardData) return
    const selection = document.getSelection()
    const text = selection?.toString() ?? ""
    const from = selection?.anchorNode?.parentElement
    if (text.length < 16 || !from?.closest("main") || from.closest("pre, code, input, textarea")) return
    // Now and then: the first copy, then about one in three.
    copies++
    if (copies > 1 && Math.random() > 0.33) return
    const words = [...text.matchAll(/[A-Za-z]{4,}/g)].slice(1)
    const word = words[Math.floor(Math.random() * words.length)]
    if (!word) return
    event.clipboardData.setData(
      "text/plain",
      text.slice(0, word.index) + "[cut]" + text.slice(word.index + word[0].length),
    )
    event.preventDefault()
  })
}

// ——— 3: the links he cut ———

/** What he cuts, by level: links found by where they go, so a re-render keeps them cut. */
const cuts = {
  3: [
    'header nav a[href="/features"]',
    'nav[aria-label="Guides"] li:nth-child(3) a',
    'nav[aria-label="Guides"] li:nth-child(6) a',
    'nav[aria-label="API reference"] div:first-child li:nth-child(2) a',
    'nav[aria-label="Every page"] > div:nth-child(1) li:nth-child(2) a',
    'nav[aria-label="Every page"] > div:nth-child(2) li:nth-child(4) a',
  ],
  4: [
    'header nav a[href^="/api"]',
    'nav[aria-label="Guides"] li:nth-child(1) a',
    'nav[aria-label="API reference"] div:first-child li:nth-child(5) a',
    'nav[aria-label="Every page"] > div:nth-child(3) li:nth-child(1) a',
  ],
}

/** The links falling from where they were to the bottom of the window, there and then. */
const drop = (links) => {
  const shown = links
    .map((link) => ({ link, rect: link.getBoundingClientRect(), style: getComputedStyle(link) }))
    .filter(({ rect }) => rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight)
  if (!shown.length) return
  Sound.fall(shown.length)
  shown.forEach(({ link, rect, style }, index) => {
    const falling = document.createElement("span")
    falling.className = "secreto-falling"
    falling.textContent = link.textContent.trim()
    falling.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;font:${style.font};letter-spacing:${style.letterSpacing};text-transform:${style.textTransform};color:${style.color};display:grid;place-items:center;`
    document.body.append(falling)
    const turn = (index % 2 ? 1 : -1) * (20 + index * 17)
    void falling
      .animate(
        [
          { transform: "translate(0,0) rotate(0)" },
          { transform: `translate(${turn * 0.3}px,-14px) rotate(${turn * 0.2}deg)`, offset: 0.15 },
          { transform: `translate(${turn}px,${window.innerHeight - rect.top + 40}px) rotate(${turn * 3}deg)` },
        ],
        { duration: 1100 + index * 120, delay: index * 140, easing: "cubic-bezier(.5,0,.9,.6)", fill: "forwards" },
      )
      .finished.then(() => falling.remove())
  })
}

const startNavCut = (on, level) => {
  const style = document.createElement("style")
  style.id = "secreto-cut-links"
  document.head.append(style)
  const floor = document.createElement("div")
  floor.className = "secreto-floor"
  floor.setAttribute("aria-label", "Cut links")
  let drawn = ""
  onChange(() => {
    const selectors = on() ? [...cuts[3], ...(level() >= 4 ? cuts[4] : [])] : []
    const css = selectors.length ? `${selectors.join(",\n")} { visibility: hidden !important; }` : ""
    if (live.links && css) drop(selectors.flatMap((selector) => [...document.querySelectorAll(selector)]))
    live.links = false
    if (style.textContent !== css) style.textContent = css
    const links = selectors.flatMap((selector) => [...document.querySelectorAll(selector)])
    const seenHref = new Set()
    const fallen = links.filter(
      (link) => !seenHref.has(link.getAttribute("href")) && seenHref.add(link.getAttribute("href")),
    )
    const key =
      fallen.map((link) => link.getAttribute("href")).join(" ") +
      (window.innerWidth < 500 ? " phone" : window.innerWidth < 900 ? " narrow" : "")
    if (key === drawn && (floor.isConnected || !fallen.length)) return
    drawn = key
    if (!fallen.length) return floor.remove()
    // In a heap, a few to a row: a phone's floor is narrower and the heap taller.
    const perRow = window.innerWidth < 500 ? 2 : window.innerWidth < 900 ? 4 : 6
    const rows = Math.ceil(fallen.length / perRow)
    floor.style.height = `${40 + rows * 44}px`
    floor.replaceChildren(
      ...fallen.map((link, index) => {
        const copy = document.createElement("a")
        copy.href = link.getAttribute("href")
        copy.textContent = link.textContent.trim()
        copy.className = "secreto-fallen"
        // Where it fell, the same every time for the same link.
        const seed = Array.from(copy.getAttribute("href")).reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7)
        const turn = index % 5 === 3 && perRow > 2 ? -78 : (seed % 25) - 12
        const column = index % perRow
        const row = Math.floor(index / perRow)
        copy.style.setProperty("--turn", `${turn}deg`)
        copy.style.setProperty("--x", `${(2 + column * (92 / perRow) + (seed % 5)).toFixed(1)}%`)
        copy.style.setProperty("--y", `${row * 44 + (seed % 9)}px`)
        return copy
      }),
    )
    document.body.append(floor)
  })
}

// ——— 4: the title, crossed out and lettered over ———

const startRelettering = (on) => {
  const mark = document.createElement("div")
  mark.className = "secreto-reletter"
  mark.innerHTML = `<svg class="secreto-strike" viewBox="0 0 100 10" preserveAspectRatio="none"><path pathLength="100" d="M-2 6.5C20 4.6 45 6.8 70 4.4S96 5.5 102 3.6" /><path pathLength="100" d="M0 4.2C25 6.2 52 3.6 78 6S95 5 101 6.4" /></svg><img class="secreto-cut" src="/funcion/secreto/site/cut.png" alt="">`
  let heading = null
  let sticky = false
  onChange(() => {
    heading = on() ? document.querySelector("main article h1, main h1") : null
    if (!heading) return mark.remove()
    sticky = pinned(heading)
    const layer = sticky ? screenLayer : pageLayer
    // Found just now: the pen crosses it out and letters it over, while you watch.
    if (live.title) {
      live.title = false
      mark.classList.add("secreto-writing")
      setTimeout(() => mark.classList.remove("secreto-writing"), 1700)
    }
    if (mark.parentNode !== layer) layer.append(mark)
  })
  /** The last word of the heading, without its full stop. */
  const lastWord = () => {
    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT)
    let text = null
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent.trim()) text = node
    if (!text) return null
    const match = /(\S+?)[.!?]?\s*$/.exec(text.textContent)
    if (!match) return null
    const range = document.createRange()
    range.setStart(text, match.index)
    range.setEnd(text, match.index + match[1].length)
    return range.getBoundingClientRect()
  }
  const update = (want) => () => {
    if (!heading || sticky !== want) return
    const word = heading.isConnected ? lastWord() : null
    const visible =
      word &&
      word.width > 0 &&
      getComputedStyle(heading).visibility !== "hidden" &&
      Number(getComputedStyle(heading.parentElement).opacity) > 0.05
    mark.style.display = visible ? "" : "none"
    if (!visible) return
    place(mark, inLayer({ left: word.left, top: word.top, width: word.width, height: word.height }, sticky))
    mark.style.setProperty("--h", `${word.height.toFixed(1)}px`)
    // Beside the word, where nothing is written; over it only where there's no room beside.
    const room = Math.min(window.innerWidth, heading.parentElement.getBoundingClientRect().right) - word.right
    mark.classList.toggle("secreto-beside", room > word.height * 1.7)
  }
  everyFrame(update(true))
  everySlow(update(false))
}

// ——— 5: signed ———

const startSignature = (on) => {
  const sign = document.createElement("p")
  sign.className = "secreto-signed"
  const uncut = document.createElement("button")
  uncut.type = "button"
  uncut.textContent = "uncut"
  uncut.addEventListener("click", () => {
    reset()
    location.reload()
  })
  sign.append("Projectionist: you", document.createTextNode(" · "), uncut)
  onChange(() => {
    if (on()) {
      if (!sign.isConnected) document.body.append(sign)
    } else sign.remove()
  })
}

/**
 * `on`: whether each effect is on (its poke found, or the level reached); `level`; `glanceAt()`: a
 * point on the screen the eyes glance at now and then, toward the next poke; `sealHint()`: whether
 * the tiny Clac may sit on the footer's seal, pointing at it.
 */
export const startInfection = ({ on, level, glanceAt, sealHint }) => {
  onSeal = sealHint
  startEyes(on.eyes, glanceAt)
  startTinyClac(on.tiny)
  startCopyCut(on.tiny)
  startNavCut(on.links, level)
  startRelettering(on.title)
  startSignature(() => level() >= 5)
}
