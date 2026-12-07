// The one rule: what Clac cuts is gone. A cut traces a dashed line around a piece of the page with
// a pair of scissors, then the piece comes away as paper and falls to the cutting-room floor at the
// bottom of the screen, where it stays. Adapted from THE CUT's cut.js for the real site: the site's
// own nodes are never removed, only marked (`data-finale-cut`), so its renderer never trips; the
// paper is a copy in the finale's layer.

import * as A from "./finale-audio.js"
import { art, floor, fx, holes, rand, sleep } from "./finale-stage.js"

const SVG = "http://www.w3.org/2000/svg"

/** Every piece on the floor, oldest first: `{ wrap, w, h, cx, cy, rot, s, from, page }`. */
export const scraps = []

/** Points along a rectangle's edges, wobbling a little where scissors went. */
export const jagged = (w, h, { amp = 1.8, step = 16, straight = [] } = {}) => {
  const pts = []
  const pad = amp
  const corners = [
    [pad, pad],
    [w - pad, pad],
    [w - pad, h - pad],
    [pad, h - pad],
  ]
  const names = ["top", "right", "bottom", "left"]
  for (let side = 0; side < 4; side++) {
    const [x0, y0] = corners[side]
    const [x1, y1] = corners[(side + 1) % 4]
    const len = Math.hypot(x1 - x0, y1 - y0)
    const n = Math.max(1, Math.round(len / step))
    const nx = -(y1 - y0) / (len || 1)
    const ny = (x1 - x0) / (len || 1)
    const flat = straight.includes(names[side])
    let drift = 0
    for (let i = 0; i < n; i++) {
      const t = i / n
      drift = i === 0 || flat ? 0 : Math.max(-amp, Math.min(amp, drift + rand(-amp, amp) * 0.8))
      pts.push([x0 + (x1 - x0) * t + nx * drift, y0 + (y1 - y0) * t + ny * drift])
    }
  }
  return pts
}

export const polygon = (pts) => `polygon(${pts.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(",")})`

/** The dashed line and the scissors running along it, `paths` in screen coordinates. */
export const trace = async (paths, ms, { blades: bladeSize = 30 } = {}) => {
  const lengths = paths.map((p) => {
    let l = 0
    for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])
    return l
  })
  const total = lengths.reduce((a, b) => a + b, 0) || 1
  const lines = []
  const blades = document.createElementNS(SVG, "image")
  blades.setAttribute("href", art("scissors.svg"))
  blades.setAttribute("width", String(bladeSize))
  blades.setAttribute("height", String(bladeSize))
  fx.append(blades)
  for (let k = 0; k < paths.length; k++) {
    const path = paths[k]
    const line = document.createElementNS(SVG, "polyline")
    line.setAttribute("class", "finale-cutline")
    fx.append(line)
    lines.push(line)
    const dur = (ms * lengths[k]) / total
    const start = performance.now()
    let lastSnip = -99
    await new Promise((done) => {
      const frame = (now) => {
        const d = Math.min(1, (now - start) / Math.max(1, dur)) * lengths[k]
        const shown = [path[0]]
        let acc = 0
        let head = path[0]
        let angle = 0
        for (let i = 1; i < path.length; i++) {
          const seg = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])
          angle = Math.atan2(path[i][1] - path[i - 1][1], path[i][0] - path[i - 1][0])
          if (acc + seg >= d) {
            const t = seg ? (d - acc) / seg : 0
            head = [
              path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t,
              path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t,
            ]
            shown.push(head)
            break
          }
          acc += seg
          shown.push(path[i])
          head = path[i]
        }
        line.setAttribute("points", shown.map((p) => p.join(",")).join(" "))
        const open = Math.sin(now / 38) * 8
        const s = bladeSize / 30
        blades.setAttribute(
          "transform",
          `translate(${head[0]},${head[1]}) rotate(${(angle * 180) / Math.PI}) translate(${-18 * s},${-15 * s}) rotate(${open},${18 * s},${15 * s})`,
        )
        if (d - lastSnip > 38) {
          lastSnip = d
          A.snip(rand(0.9, 1.15), 0.8)
        }
        if (d < lengths[k]) requestAnimationFrame(frame)
        else done()
      }
      requestAnimationFrame(frame)
    })
  }
  blades.remove()
  return () => {
    for (const line of lines) {
      line.style.transition = "opacity .25s"
      line.style.opacity = "0"
      setTimeout(() => line.remove(), 300)
    }
  }
}

const backgroundOf = (el) => {
  for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor
    if (bg && bg !== "transparent" && !bg.endsWith(", 0)")) return bg
  }
  const bg = getComputedStyle(document.body).backgroundColor
  return bg && !bg.endsWith(", 0)") ? bg : "#f4f1ea"
}

const frozen = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "color",
  "textAlign",
  "webkitTextFillColor",
  "textTransform",
  "whiteSpace",
  "padding",
  "display",
  "gridTemplateColumns",
  "flexDirection",
  "alignItems",
  "justifyContent",
  "gap",
]

const scrub = (node) => {
  if (node.nodeType !== 1) return
  node.removeAttribute("id")
  node.removeAttribute("data-finale-cut")
  node.removeAttribute("data-finale-wanted")
  if (node.tagName === "VIDEO" || node.tagName === "SCRIPT") node.remove()
  for (const child of Array.from(node.children)) scrub(child)
}

/** A paper copy of `el`, cut along `pts`, put on the floor layer where `el` was. */
export const paperOf = (el, rect, pts, { bg, page } = {}) => {
  const style = getComputedStyle(el)
  const wrap = document.createElement("div")
  wrap.className = "finale-scrap"
  wrap.style.width = `${rect.width}px`
  wrap.style.height = `${rect.height}px`
  const paper = document.createElement("div")
  paper.className = "finale-scrap-paper"
  paper.style.clipPath = polygon(pts)
  paper.style.background = bg ?? backgroundOf(el)
  const clone = el.cloneNode(true)
  scrub(clone)
  for (const key of frozen) clone.style[key] = style[key]
  clone.style.width = `${rect.width}px`
  clone.style.height = `${rect.height}px`
  clone.style.position = "relative"
  clone.style.inset = "auto"
  clone.style.top = "auto"
  clone.style.transform = "none"
  clone.style.translate = "none"
  clone.style.boxSizing = "border-box"
  clone.style.maxWidth = "none"
  clone.style.maxHeight = "none"
  clone.style.margin = "0"
  clone.style.overflow = "hidden"
  if (style.display === "inline" || style.display === "contents") clone.style.display = "inline-block"
  // A copied canvas comes out blank: paint what the original shows.
  const canvases = el.querySelectorAll("canvas")
  clone.querySelectorAll("canvas").forEach((c, i) => {
    try {
      c.getContext("2d")?.drawImage(canvases[i], 0, 0)
    } catch {
      // A canvas that can't be copied (tainted, or gone) stays blank in the scrap.
    }
  })
  paper.append(clone)
  wrap.append(paper)
  floor.append(wrap)
  return addScrap(wrap, rect, page)
}

const addScrap = (wrap, rect, page) => {
  const scrap = {
    wrap,
    w: rect.width,
    h: rect.height,
    cx: rect.left + rect.width / 2,
    cy: rect.top + rect.height / 2,
    rot: 0,
    s: 1,
    from: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    page,
  }
  place(scrap)
  return scrap
}

export const place = (scrap) => {
  scrap.wrap.style.transform = `translate(${scrap.cx - scrap.w / 2}px, ${scrap.cy - scrap.h / 2}px) rotate(${scrap.rot}deg) scale(${scrap.s})`
}

/** Marks `el` cut, closing the gap the way its kind of piece would. Never removes the site's node. */
export const collapse = (el, rect, how) => {
  if (how === "hole" || how === "hide") {
    el.setAttribute("data-finale-cut", how)
    return
  }
  if (how === "inline") {
    el.style.setProperty("width", `${rect.width}px`, "important")
    el.style.setProperty("min-width", "0", "important")
    el.style.setProperty("flex", "none", "important")
    el.setAttribute("data-finale-cut", "going")
    void el.offsetWidth
    el.style.setProperty("transition", "width .42s cubic-bezier(.6,0,.2,1), padding .42s, margin .42s", "important")
    el.style.setProperty("width", "0px", "important")
    setTimeout(() => el.setAttribute("data-finale-cut", "gone"), 460)
    return
  }
  if (how === "gone") {
    el.setAttribute("data-finale-cut", "gone")
    return
  }
  // A block: the page closes over it, leaving a splice.
  el.style.setProperty("height", `${rect.height}px`, "important")
  el.setAttribute("data-finale-cut", "seam")
  void el.offsetHeight
  el.style.setProperty("transition", "height .5s cubic-bezier(.6,0,.2,1)", "important")
  el.style.setProperty("height", "16px", "important")
}

let raise = 0

/** Drops a scrap to the floor: a little hop as it comes free, gravity, flutter, one bounce. */
export const fall = (scrap, { weight } = {}) =>
  new Promise((done) => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    const area = scrap.w * scrap.h
    const small = area < 60_000
    const heavy = weight ?? Math.min(1, area / 400_000)
    const s1 = Math.min(1, (vw * 0.84) / scrap.w, small ? 1 : (vh * 0.5) / scrap.h)
    const showH = scrap.h * s1
    const lip = small ? Math.min(showH, rand(22, 52)) : rand(40, 70)
    const top = vh - lip - raise
    raise = Math.min(vw < 760 ? 30 : 56, raise + (small ? 0.9 : 2.5))
    const targetCy = top + showH / 2
    // A long strip lies down flat: it may tilt only as far as keeps it near the floor.
    const long = Math.max(scrap.w, scrap.h) * s1
    const tilt = Math.min(small ? 26 : 7, (Math.atan(46 / long) * 180) / Math.PI)
    const finalRot = rand(-1, 1) * tilt
    let vx = rand(-1, 1) * (small ? 160 : 60)
    let vy = -rand(120, 220)
    let vr = rand(-1, 1) * (long > 300 ? 30 : small ? 320 : 50)
    const phase = rand(0, 6)
    let bounced = false
    let last = performance.now()
    const born = last
    A.flutter(small ? 0.7 : 0.9, small ? 0.6 : 1)
    if (!small) A.play("slide-down", { gain: 0.35, rate: rand(0.9, 1.1) })
    const step = (now) => {
      const dt = Math.min(0.04, (now - last) / 1000)
      last = now
      const age = (now - born) / 1000
      vy += (small ? 1500 : 2300) * dt
      if (small) vy = Math.min(vy, 700)
      scrap.cy += vy * dt
      scrap.cx += vx * dt + (small ? Math.sin(age * 9 + phase) * 70 * dt : 0)
      scrap.cx = Math.max(30, Math.min(vw - 30, scrap.cx))
      scrap.rot += vr * dt
      scrap.s = 1 + (s1 - 1) * Math.min(1, age / 0.35)
      if (scrap.cy >= targetCy || age > 4) {
        scrap.cy = targetCy
        if (!bounced && vy > 250) {
          bounced = true
          A.land(heavy)
          vy = -vy * 0.14
          vx *= 0.4
          vr *= 0.2
        } else {
          const from = (((scrap.rot % 360) + 540) % 360) - 180
          const t0 = now
          const settle = (n) => {
            const k = Math.min(1, (n - t0) / 180)
            scrap.rot = from + (finalRot - from) * k
            place(scrap)
            if (k < 1) requestAnimationFrame(settle)
            else done(scrap)
          }
          requestAnimationFrame(settle)
          return
        }
      }
      place(scrap)
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  })

/** The path the scissors take round a rectangle `pts` (at `rect`): all round, or straight across. */
const pathsFor = (rect, pts, full) => {
  const abs = pts.map(([x, y]) => [x + rect.left, y + rect.top])
  if (!full) return [[...abs, abs[0]]]
  const topEnd = abs.findIndex(([x], i) => i > 0 && x >= rect.left + rect.width - 4)
  const top = abs.slice(0, Math.max(2, topEnd + 1))
  const bottomStart = abs.findIndex(([, y], i) => i > topEnd && y >= rect.top + rect.height - 4)
  const leftStart = abs.findIndex(([x], i) => i > bottomStart && x <= rect.left + 4)
  const bottom = abs.slice(bottomStart, leftStart < 0 ? abs.length : leftStart + 1).reverse()
  return [top, bottom.length > 1 ? bottom : [abs[0], abs[0]]]
}

/**
 * Cuts `el` out of the page. `mode` "strip" cuts straight across, edge to edge, the way a film
 * strip is cut; "outline" goes all the way round. `beforeRelease` runs between the last snip and the
 * piece coming free (Clac claps there). Resolves once the piece is falling.
 */
export const cut = async (
  el,
  { mode = "outline", collapse: how = "block", ms, beforeRelease, bg, page, clip } = {},
) => {
  if (!el || !el.isConnected || el.getAttribute("data-finale-cut")) return undefined
  el.removeAttribute("data-finale-wanted")
  let rect = el.getBoundingClientRect()
  if (clip) rect = clipRect(rect)
  if (rect.width < 1 || rect.height < 1) return undefined
  el.setAttribute("data-finale-cut", "cutting")
  const full = mode === "strip"
  const pts = jagged(rect.width, rect.height, {
    amp: full ? 3 : Math.min(2.2, rect.height / 10),
    step: full ? 22 : 12,
    straight: full ? ["left", "right"] : [],
  })
  const perimeter = full ? rect.width * 2 : 2 * (rect.width + rect.height)
  const fade = await trace(pathsFor(rect, pts, full), ms ?? Math.max(240, Math.min(850, perimeter * 0.4)))
  if (beforeRelease) await beforeRelease()
  let now = el.isConnected ? el.getBoundingClientRect() : rect
  if (clip) now = clipRect(now)
  el.removeAttribute("data-finale-cut")
  const scrap = clip ? paperOfPart(el, now, pts, { bg, page }) : paperOf(el, now, pts, { bg, page })
  // Big pieces slide under the pile rather than burying it.
  if (now.width * now.height > 0.22 * window.innerWidth * window.innerHeight) floor.prepend(scrap.wrap)
  scraps.push(scrap)
  collapse(el, now, how)
  fade()
  void fall(scrap)
  return scrap
}

/** The part of `rect` on screen. */
const clipRect = (r) => {
  const top = Math.max(r.top, 0)
  const bottom = Math.min(r.bottom, window.innerHeight)
  return { left: r.left, top, width: r.width, height: Math.max(0, bottom - top), right: r.right, bottom }
}

/** Paper of the visible part of a tall element: a copy of it, shifted so only that part shows. */
const paperOfPart = (el, rect, pts, { bg, page }) => {
  const full = el.getBoundingClientRect()
  const scrap = paperOf(el, { ...rect, height: full.height }, pts, { bg, page })
  const clone = scrap.wrap.querySelector(".finale-scrap-paper > *")
  clone.style.translate = `0 ${full.top - rect.top}px`
  clone.style.height = `${full.height}px`
  scrap.wrap.style.height = `${rect.height}px`
  scrap.h = rect.height
  scrap.cy = rect.top + rect.height / 2
  place(scrap)
  return scrap
}

/**
 * Cuts a region of a picture out (a rectangle in screen coordinates), leaving a black hole in its
 * place, and returns the paper. The hole stays until `clearHoles()`.
 */
export const cutPicture = async (img, region, { ms = 800, beforeRelease, page } = {}) => {
  const ir = img.getBoundingClientRect()
  const pts = jagged(region.width, region.height, { amp: 2.4, step: 14 })
  const fade = await trace(pathsFor(region, pts, false), ms)
  if (beforeRelease) await beforeRelease()
  const hole = document.createElement("div")
  hole.className = "finale-hole"
  Object.assign(hole.style, {
    left: `${region.left}px`,
    top: `${region.top}px`,
    width: `${region.width}px`,
    height: `${region.height}px`,
    clipPath: polygon(pts),
  })
  holes.append(hole)
  const wrap = document.createElement("div")
  wrap.className = "finale-scrap"
  wrap.style.width = `${region.width}px`
  wrap.style.height = `${region.height}px`
  const paper = document.createElement("div")
  paper.className = "finale-scrap-paper"
  paper.style.clipPath = polygon(pts)
  paper.style.position = "relative"
  const copy = document.createElement("img")
  copy.src = img.currentSrc || img.src
  const st = getComputedStyle(img)
  Object.assign(copy.style, {
    position: "absolute",
    left: `${ir.left - region.left}px`,
    top: `${ir.top - region.top}px`,
    width: `${ir.width}px`,
    height: `${ir.height}px`,
    maxWidth: "none",
    objectFit: st.objectFit,
    objectPosition: st.objectPosition,
  })
  paper.append(copy)
  wrap.append(paper)
  floor.append(wrap)
  const scrap = addScrap(wrap, region, page)
  scraps.push(scrap)
  fade()
  return { scrap, hole }
}

export const clearHoles = () => holes.replaceChildren()

// ---------- words ----------

/** A range over the first `text` inside `root` that stands as its own word (or part of one, `at`). */
export const findText = (root, text, { whole = true, skip = 0 } = {}) => {
  if (!root) return undefined
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const re = new RegExp(
    whole
      ? `(^|[^\\p{L}\\p{N}])(${text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)})(?=$|[^\\p{L}\\p{N}])`
      : `()(${text})`,
    "u",
  )
  let seen = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest("[data-finale-cut], .finale-ransom")) continue
    const m = re.exec(node.data)
    if (!m) continue
    if (seen++ < skip) continue
    const start = m.index + m[1].length
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + m[2].length)
    return range
  }
  return undefined
}

/** Wraps a range of text in a span of the finale's own, so it can be cut and spliced. */
export const wrap = (range, className = "finale-w") => {
  if (!range) return undefined
  const span = document.createElement("span")
  span.className = className
  try {
    range.surroundContents(span)
  } catch {
    return undefined
  }
  return span
}

/** One letter of a word, wrapped: `letter(root, "music", 0)` is the m of "music". */
export const letter = (root, word, index = 0) => {
  const range = findText(root, word)
  if (!range) return undefined
  const node = range.startContainer
  const r = document.createRange()
  r.setStart(node, range.startOffset + index)
  r.setEnd(node, range.startOffset + index + 1)
  return wrap(r)
}

/** A ransom-note letter or word to paste into a sentence, waiting (hidden) for its paper to land. */
export const ransom = (text, rot = rand(-6, 6)) => {
  const s = document.createElement("span")
  s.className = "finale-ransom"
  s.textContent = text
  s.style.opacity = "0"
  s.style.transform = `rotate(${rot.toFixed(1)}deg)`
  return s
}

/**
 * A word or letter cut out of one sentence and pasted into another, ransom-note style: `source`
 * leaves a hole behind, `target` (already in place, hidden) is where it lands.
 */
export const fly = async (source, target, { spin = 0, ms = 650 } = {}) => {
  const s = source?.isConnected ? source.getBoundingClientRect() : undefined
  if (!s || s.width < 1) {
    A.play("tock", { gain: 0.6 })
    target.style.opacity = "1"
    return
  }
  const pts = jagged(s.width, s.height, { amp: 1, step: 7 })
  const fade = await trace(
    [[...pts.map(([x, y]) => [x + s.left, y + s.top]), [s.left + pts[0][0], s.top + pts[0][1]]]],
    200,
  )
  const wrapEl = document.createElement("div")
  wrapEl.className = "finale-scrap finale-flyer"
  wrapEl.style.width = `${s.width}px`
  wrapEl.style.height = `${s.height}px`
  const paper = document.createElement("div")
  paper.className = "finale-scrap-paper"
  paper.style.clipPath = polygon(pts)
  paper.style.background = "#fffdf3"
  const st = getComputedStyle(source)
  const copy = document.createElement("span")
  copy.textContent = source.textContent
  for (const key of [
    "fontFamily",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "letterSpacing",
    "lineHeight",
    "textTransform",
  ]) {
    copy.style[key] = st[key]
  }
  copy.style.color = "#15120e"
  copy.style.display = "block"
  copy.style.whiteSpace = "nowrap"
  paper.append(copy)
  wrapEl.append(paper)
  floor.append(wrapEl)
  source.setAttribute("data-finale-cut", "hole")
  fade()
  const t = target.getBoundingClientRect()
  const k = t.height / s.height || 1
  const from = `translate(${s.left}px, ${s.top}px) rotate(0deg) scale(1)`
  const midX = (s.left + t.left) / 2 + (t.width - s.width) / 4
  const midY = Math.min(s.top, t.top) - 90
  const to = `translate(${t.left + (t.width - s.width) / 2}px, ${t.top + (t.height - s.height) / 2}px) rotate(${360 * spin}deg) scale(${k})`
  A.play("slide-up", { gain: 0.25, rate: rand(1.1, 1.4) })
  wrapEl.style.transformOrigin = "50% 50%"
  const anim = wrapEl.animate(
    [
      { transform: from },
      {
        transform: `translate(${midX}px, ${midY}px) rotate(${180 * spin - 12}deg) scale(${(1 + k) / 2})`,
        offset: 0.45,
      },
      { transform: to },
    ],
    { duration: ms, easing: "cubic-bezier(.45,0,.35,1)", fill: "forwards" },
  )
  await anim.finished.catch(() => {})
  target.style.opacity = "1"
  target.animate([{ scale: "1.3" }, { scale: "1" }], { duration: 180, easing: "ease-out" })
  A.play("tock", { gain: 0.7, rate: rand(0.9, 1.2) })
  wrapEl.remove()
  await sleep(30)
}

/** Sends every scrap of `page` (or all) back up to where it was cut from, and away. */
export const flyBack = async (page, { ms = 700 } = {}) => {
  const mine = scraps.filter((s) => !page || s.page === page)
  await Promise.all(
    mine.map(async (scrap, i) => {
      await sleep(i * 40)
      const f = scrap.from
      const anim = scrap.wrap.animate(
        [
          { transform: scrap.wrap.style.transform, opacity: 1 },
          { transform: `translate(${f.left}px, ${f.top}px) rotate(0deg) scale(1)`, opacity: 1, offset: 0.85 },
          { transform: `translate(${f.left}px, ${f.top}px) rotate(0deg) scale(1)`, opacity: 0 },
        ],
        { duration: ms, easing: "cubic-bezier(.3,0,.2,1)", fill: "forwards" },
      )
      A.play("slide-up", { gain: 0.12, rate: rand(1.2, 1.6), backwards: false })
      await anim.finished.catch(() => {})
      scrap.wrap.remove()
      scraps.splice(scraps.indexOf(scrap), 1)
    }),
  )
  if (!scraps.length) raise = 0
}
