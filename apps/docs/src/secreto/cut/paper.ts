// The one rule of the cut: what Clac cuts is gone. A cut traces a dashed line around a piece of the
// page with a pair of scissors, then the piece comes away as paper and falls to the cutting-room
// floor at the bottom of the screen, where it stays. The site's own nodes are never removed, only
// marked (`data-cut`), so its renderer never trips; the paper is a copy on the cut's floor, a layer
// of its own that the cut's view leaves to this file. Every step is an Effect, so a cut ended halfway
// (the reader leaving) stops its animation and leaves nothing running.

import { Effect } from "effect"
import type { CutSound } from "./sound.ts"
import styles from "./Cut.module.css"

/** The cut's own layers, over the site: where paper lies, where the scissors draw, where holes are. */
export interface Layers {
  readonly floor: HTMLElement
  readonly fx: SVGSVGElement
  readonly holes: HTMLElement
}

/** The pages the pieces came from: each comes back when its clip passes under the playhead. */
export type Page = "header" | "home" | "docs" | "api"

/** How a cut piece leaves the page: as a hole, hidden, closing up inline or as a block, or gone. */
export type Collapse = "hole" | "hide" | "inline" | "block" | "gone"

interface Rect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

type Point = readonly [number, number]

/** A piece on the floor, where it lies and where it came from. */
interface Scrap {
  readonly wrap: HTMLElement
  readonly w: number
  h: number
  cx: number
  cy: number
  rot: number
  s: number
  readonly from: Rect
  readonly page: Page | undefined
  /** The page's path when it was cut, where `trail` finds its element again once the page is drawn anew. */
  readonly path: string
  /** The element it was cut from, and the way to it from `#app`. */
  source: HTMLElement | undefined
  trail: ReadonlyArray<number> | undefined
  /** How far down its element the piece began, when only the part on screen was cut. */
  offset: number
  /** The hole a piece of a picture left. */
  hole: HTMLElement | undefined
}

/** The way to `element` from `#app`, child by child. */
const trailOf = (element: Element) => {
  const trail: Array<number> = []
  for (let at: Element = element; at.id !== "app";) {
    const parent = at.parentElement
    if (parent === null) return undefined
    trail.unshift([...parent.children].indexOf(at))
    at = parent
  }
  return trail
}

/** Whether `element` is an HTML element: one with a box of its own, as an SVG part hasn't. */
const boxed = (element: Element | null | undefined): element is HTMLElement =>
  element !== null && element !== undefined && "offsetTop" in element

/** The element at the end of `trail`, if the page there has one. */
const follow = (trail: ReadonlyArray<number>) => {
  let at: Element | undefined = document.getElementById("app") ?? undefined
  for (const i of trail) at = at?.children[i]
  return boxed(at) ? at : undefined
}

/** Takes the cut's marks off `element`: it's back on the page as it was. */
const unmark = (element: HTMLElement) => {
  element.removeAttribute("data-cut")
  element.removeAttribute("data-cut-fall")
  element.removeAttribute("data-cut-wanted")
  for (const property of ["width", "min-width", "flex", "transition", "height"]) element.style.removeProperty(property)
}

const SVG = "http://www.w3.org/2000/svg"

export const rand = (from: number, to: number) => from + Math.random() * (to - from)

/** Runs `step` every animation frame until it returns false; ended early if the Effect is interrupted. */
export const frames = (step: (now: number) => boolean) =>
  Effect.callback<void>((resume) => {
    let frame = requestAnimationFrame(function tick(now) {
      if (step(now)) frame = requestAnimationFrame(tick)
      else resume(Effect.void)
    })
    return Effect.sync(() => cancelAnimationFrame(frame))
  })

/** Waits for a Web Animation to finish; cancelled if the Effect is interrupted. */
const finished = (animation: Animation) =>
  Effect.callback<void>((resume) => {
    animation.finished.then(
      () => resume(Effect.void),
      () => resume(Effect.void),
    )
    return Effect.sync(() => animation.cancel())
  })

const sleep = (ms: number) => Effect.sleep(`${Math.round(ms)} millis`)

/** Points along a rectangle's edges, wobbling a little where scissors went. */
export const jagged = (
  w: number,
  h: number,
  { amp = 1.8, step = 16, straight = [] }: { amp?: number; step?: number; straight?: ReadonlyArray<string> } = {},
) => {
  const points: Array<Point> = []
  const corners: ReadonlyArray<Point> = [
    [amp, amp],
    [w - amp, amp],
    [w - amp, h - amp],
    [amp, h - amp],
  ]
  const names = ["top", "right", "bottom", "left"]
  for (let side = 0; side < 4; side++) {
    const [x0, y0] = corners[side] ?? [0, 0]
    const [x1, y1] = corners[(side + 1) % 4] ?? [0, 0]
    const length = Math.hypot(x1 - x0, y1 - y0)
    const n = Math.max(1, Math.round(length / step))
    const nx = -(y1 - y0) / (length || 1)
    const ny = (x1 - x0) / (length || 1)
    const flat = straight.includes(names[side] ?? "")
    let drift = 0
    for (let i = 0; i < n; i++) {
      const t = i / n
      drift = i === 0 || flat ? 0 : Math.max(-amp, Math.min(amp, drift + rand(-amp, amp) * 0.8))
      points.push([x0 + (x1 - x0) * t + nx * drift, y0 + (y1 - y0) * t + ny * drift])
    }
  }
  return points
}

export const polygon = (points: ReadonlyArray<Point>) =>
  `polygon(${points.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(",")})`

const lengthOf = (path: ReadonlyArray<Point>) => {
  let length = 0
  for (let i = 1; i < path.length; i++) {
    const [x0, y0] = path[i - 1] ?? [0, 0]
    const [x1, y1] = path[i] ?? [0, 0]
    length += Math.hypot(x1 - x0, y1 - y0)
  }
  return length
}

/** The part of `rect` on screen. */
const onScreen = (rect: Rect): Rect => {
  const top = Math.max(rect.top, 0)
  const bottom = Math.min(rect.top + rect.height, window.innerHeight)
  return { left: rect.left, top, width: rect.width, height: Math.max(0, bottom - top) }
}

/** The path the scissors take round a rectangle `points` (at `rect`): all round, or straight across. */
const pathsFor = (rect: Rect, points: ReadonlyArray<Point>, across: boolean): ReadonlyArray<ReadonlyArray<Point>> => {
  const placed = points.map(([x, y]): Point => [x + rect.left, y + rect.top])
  const first = placed[0] ?? [rect.left, rect.top]
  if (!across) return [[...placed, first]]
  const topEnd = placed.findIndex(([x], i) => i > 0 && x >= rect.left + rect.width - 4)
  const top = placed.slice(0, Math.max(2, topEnd + 1))
  const bottomStart = placed.findIndex(([, y], i) => i > topEnd && y >= rect.top + rect.height - 4)
  const leftStart = placed.findIndex(([x], i) => i > bottomStart && x <= rect.left + 4)
  const bottom = placed.slice(bottomStart, leftStart < 0 ? placed.length : leftStart + 1).reverse()
  return [top, bottom.length > 1 ? bottom : [first, first]]
}

/** What the site's text and boxes freeze to on a paper copy, so it looks as it did on the page. */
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
] as const

const backgroundOf = (element: Element) => {
  for (
    let node: Element | null = element;
    node !== null && node !== document.documentElement;
    node = node.parentElement
  ) {
    const background = getComputedStyle(node).backgroundColor
    if (background !== "" && background !== "transparent" && !background.endsWith(", 0)")) return background
  }
  return "#f4f1ea"
}

/** A copy's own ids and marks go, and nothing in it plays. */
const scrub = (node: Element) => {
  node.removeAttribute("id")
  node.removeAttribute("data-cut")
  node.removeAttribute("data-cut-wanted")
  if (node.tagName === "VIDEO" || node.tagName === "SCRIPT") node.remove()
  for (const child of Array.from(node.children)) scrub(child)
}

/** Whether `target` is a node of the page. */
export const isNode = (target: unknown): target is Node =>
  typeof target === "object" && target !== null && "nodeType" in target && typeof target.nodeType === "number"

/** Whether `target` is an element, by the DOM's own node type. */
export const isElement = (target: unknown): target is Element => isNode(target) && target.nodeType === Node.ELEMENT_NODE

/** Whether `target` is an HTML element: one with a box of its own, as an SVG part hasn't. */
export const isHtml = (target: unknown): target is HTMLElement => isElement(target) && "offsetTop" in target

/** Whether `target` is text. */
export const isText = (target: unknown): target is Text => isNode(target) && target.nodeType === Node.TEXT_NODE

/** Whether `element` is on screen and still the site's. */
export const visible = (element: Element | null | undefined): element is HTMLElement => {
  if (element === null || element === undefined || !element.isConnected || element.hasAttribute("data-cut")) {
    return false
  }
  const rect = element.getBoundingClientRect()
  return (
    rect.width > 2 &&
    rect.height > 2 &&
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    getComputedStyle(element).visibility !== "hidden"
  )
}

/**
 * The cut's hands on the page, on `layers`, with the sounds of `sound`. `still`, for a reader who
 * asked for less motion: the lines are drawn whole and the paper lands where it lies, at once.
 */
export const bench = (layers: Layers, sound: CutSound["Service"], still: boolean) => {
  const scraps: Array<Scrap> = []
  /** How high the pile has grown: each scrap lands a little above the last. */
  let pile = 0
  const now = (effect: Effect.Effect<void>) => Effect.runSync(effect)

  const place = (scrap: Scrap) => {
    scrap.wrap.style.transform = `translate(${scrap.cx - scrap.w / 2}px, ${scrap.cy - scrap.h / 2}px) rotate(${scrap.rot}deg) scale(${scrap.s})`
  }

  const addScrap = (wrap: HTMLElement, rect: Rect, page: Page | undefined) => {
    const scrap: Scrap = {
      wrap,
      w: rect.width,
      h: rect.height,
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2,
      rot: 0,
      s: 1,
      from: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      page,
      path: location.pathname,
      source: undefined,
      trail: undefined,
      offset: 0,
      hole: undefined,
    }
    place(scrap)
    return scrap
  }

  /**
   * The dashed line and the scissors running along it, `paths` in screen coordinates, over `ms`.
   * Gives `fade`, the Effect that fades the lines away.
   */
  const trace = (paths: ReadonlyArray<ReadonlyArray<Point>>, ms: number, { blades: size = 30 } = {}) =>
    Effect.gen(function* () {
      const lengths = paths.map(lengthOf)
      const total = lengths.reduce((sum, length) => sum + length, 0) || 1
      const lines: Array<SVGPolylineElement> = []
      const blades = document.createElementNS(SVG, "image")
      blades.setAttribute("href", "/cut/art/scissors.svg")
      blades.setAttribute("width", String(size))
      blades.setAttribute("height", String(size))
      layers.fx.append(blades)
      yield* Effect.addFinalizer(() => Effect.sync(() => blades.remove()))
      for (const [k, path] of paths.entries()) {
        const line = document.createElementNS(SVG, "polyline")
        line.setAttribute("class", styles.cutline)
        layers.fx.append(line)
        lines.push(line)
        const length = lengths[k] ?? 0
        const lasts = still ? 0 : (ms * length) / total
        let start = -1
        let lastSnip = -99
        yield* frames((time) => {
          if (start < 0) start = time
          const along = Math.min(1, (time - start) / Math.max(1, lasts)) * length
          const shown: Array<Point> = [path[0] ?? [0, 0]]
          let walked = 0
          let head: Point = path[0] ?? [0, 0]
          let angle = 0
          for (let i = 1; i < path.length; i++) {
            const [x0, y0] = path[i - 1] ?? [0, 0]
            const [x1, y1] = path[i] ?? [0, 0]
            const segment = Math.hypot(x1 - x0, y1 - y0)
            angle = Math.atan2(y1 - y0, x1 - x0)
            if (walked + segment >= along) {
              const t = segment > 0 ? (along - walked) / segment : 0
              head = [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]
              shown.push(head)
              break
            }
            walked += segment
            shown.push([x1, y1])
            head = [x1, y1]
          }
          line.setAttribute("points", shown.map((point) => point.join(",")).join(" "))
          const open = Math.sin(time / 38) * 8
          const s = size / 30
          blades.setAttribute(
            "transform",
            `translate(${head[0]},${head[1]}) rotate(${(angle * 180) / Math.PI}) translate(${-18 * s},${-15 * s}) rotate(${open},${18 * s},${15 * s})`,
          )
          if (along - lastSnip > 38) {
            lastSnip = along
            now(sound.snip(rand(0.9, 1.15), 0.8))
          }
          return along < length
        })
      }
      return {
        fade: Effect.sync(() => {
          for (const line of lines) {
            line.style.transition = "opacity .25s"
            line.style.opacity = "0"
            setTimeout(() => line.remove(), 300)
          }
        }),
      }
    }).pipe(Effect.scoped)

  /** A paper copy of `element`, cut along `points`, put on the floor where `element` was. */
  const paperOf = (element: HTMLElement, rect: Rect, points: ReadonlyArray<Point>, page: Page | undefined) => {
    const style = getComputedStyle(element)
    const wrap = document.createElement("div")
    wrap.className = styles.scrap
    wrap.style.width = `${rect.width}px`
    wrap.style.height = `${rect.height}px`
    const paper = document.createElement("div")
    paper.className = styles.paper
    paper.style.clipPath = polygon(points)
    paper.style.background = backgroundOf(element)
    const copy = element.cloneNode(true)
    if (!isHtml(copy)) return addScrap(wrap, rect, page)
    scrub(copy)
    for (const key of frozen) copy.style[key] = style[key]
    Object.assign(copy.style, {
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      position: "relative",
      inset: "auto",
      top: "auto",
      transform: "none",
      translate: "none",
      boxSizing: "border-box",
      maxWidth: "none",
      maxHeight: "none",
      margin: "0",
      overflow: "hidden",
    })
    if (style.display === "inline" || style.display === "contents") copy.style.display = "inline-block"
    // A copied canvas comes out blank: paint what the original shows.
    const canvases = element.querySelectorAll("canvas")
    copy.querySelectorAll("canvas").forEach((canvas, i) => {
      const from = canvases[i]
      try {
        if (from !== undefined) canvas.getContext("2d")?.drawImage(from, 0, 0)
      } catch {
        // A canvas that can't be copied (tainted, or gone) stays blank on the scrap.
      }
    })
    paper.append(copy)
    wrap.append(paper)
    layers.floor.append(wrap)
    return addScrap(wrap, rect, page)
  }

  /** Paper of the part of a tall element on screen: a copy of it, shifted so only that part shows. */
  const paperOfPart = (element: HTMLElement, rect: Rect, points: ReadonlyArray<Point>, page: Page | undefined) => {
    const whole = element.getBoundingClientRect()
    const scrap = paperOf(element, { ...rect, height: whole.height }, points, page)
    const copy = scrap.wrap.querySelector<HTMLElement>(`.${styles.paper} > *`)
    if (copy !== null) {
      copy.style.translate = `0 ${whole.top - rect.top}px`
      copy.style.height = `${whole.height}px`
    }
    scrap.wrap.style.height = `${rect.height}px`
    scrap.h = rect.height
    scrap.cy = rect.top + rect.height / 2
    place(scrap)
    return scrap
  }

  /** Marks `element` cut, closing the gap the way its kind of piece would. Never removes the site's node. */
  const collapse = (element: HTMLElement, rect: Rect, how: Collapse) => {
    if (how === "hole" || how === "hide" || how === "gone") {
      element.setAttribute("data-cut", how)
      return
    }
    if (how === "inline") {
      element.style.setProperty("width", `${rect.width}px`, "important")
      element.style.setProperty("min-width", "0", "important")
      element.style.setProperty("flex", "none", "important")
      element.setAttribute("data-cut", "going")
      void element.offsetWidth
      element.style.setProperty(
        "transition",
        "width .42s cubic-bezier(.6,0,.2,1), padding .42s, margin .42s",
        "important",
      )
      element.style.setProperty("width", "0px", "important")
      setTimeout(() => {
        if (element.getAttribute("data-cut") === "going") element.setAttribute("data-cut", "gone")
      }, 460)
      return
    }
    // A block: the page closes over it, leaving a splice.
    element.style.setProperty("height", `${rect.height}px`, "important")
    element.setAttribute("data-cut", "seam")
    void element.offsetHeight
    element.style.setProperty("transition", "height .5s cubic-bezier(.6,0,.2,1)", "important")
    element.style.setProperty("height", "16px", "important")
  }

  /** Drops a scrap to the floor: a little hop as it comes free, gravity, flutter, one bounce. */
  const fall = (scrap: Scrap) =>
    Effect.gen(function* () {
      const vw = window.innerWidth
      const vh = window.innerHeight
      const area = scrap.w * scrap.h
      const small = area < 60_000
      const heavy = Math.min(1, area / 400_000)
      const s1 = Math.min(1, (vw * 0.84) / scrap.w, small ? 1 : (vh * 0.5) / scrap.h)
      const shown = scrap.h * s1
      const lip = small ? Math.min(shown, rand(22, 52)) : rand(40, 70)
      const top = vh - lip - pile
      pile = Math.min(vw < 760 ? 30 : 56, pile + (small ? 0.9 : 2.5))
      const restY = top + shown / 2
      // A long strip lies down flat: it may tilt only as far as keeps it near the floor.
      const long = Math.max(scrap.w, scrap.h) * s1
      const tilt = Math.min(small ? 26 : 7, (Math.atan(46 / long) * 180) / Math.PI)
      const restRot = rand(-1, 1) * tilt
      let vx = rand(-1, 1) * (small ? 160 : 60)
      let vy = -rand(120, 220)
      let vr = rand(-1, 1) * (long > 300 ? 30 : small ? 320 : 50)
      const phase = rand(0, 6)
      if (still) {
        scrap.cy = restY
        scrap.s = s1
        scrap.rot = restRot
        place(scrap)
        yield* sound.land(heavy)
        return
      }
      let bounced = false
      let last = -1
      let born = -1
      yield* sound.flutter(small ? 0.7 : 0.9, small ? 0.6 : 1)
      if (!small) yield* sound.play("slide-down", { gain: 0.35, rate: rand(0.9, 1.1) })
      yield* frames((time) => {
        if (born < 0) {
          born = time
          last = time
        }
        const dt = Math.min(0.04, (time - last) / 1000)
        last = time
        const age = (time - born) / 1000
        vy += (small ? 1500 : 2300) * dt
        if (small) vy = Math.min(vy, 700)
        scrap.cy += vy * dt
        scrap.cx += vx * dt + (small ? Math.sin(age * 9 + phase) * 70 * dt : 0)
        scrap.cx = Math.max(30, Math.min(vw - 30, scrap.cx))
        scrap.rot += vr * dt
        scrap.s = 1 + (s1 - 1) * Math.min(1, age / 0.35)
        if (scrap.cy >= restY || age > 4) {
          scrap.cy = restY
          if (!bounced && vy > 250) {
            bounced = true
            now(sound.land(heavy))
            vy = -vy * 0.14
            vx *= 0.4
            vr *= 0.2
          } else {
            place(scrap)
            return false
          }
        }
        place(scrap)
        return true
      })
      // Settling flat.
      const from = (((scrap.rot % 360) + 540) % 360) - 180
      let settled = -1
      yield* frames((time) => {
        if (settled < 0) settled = time
        const k = Math.min(1, (time - settled) / 180)
        scrap.rot = from + (restRot - from) * k
        place(scrap)
        return k < 1
      })
    })

  /** Lets a scrap fall in the background: the next cut needn't wait for it to land. */
  const drop = (scrap: Scrap) => Effect.forkDetach(fall(scrap))

  /**
   * Cuts `element` out of the page. `across` cuts straight across, edge to edge, the way a film strip
   * is cut; otherwise the scissors go all the way round. `before` runs between the last snip and the
   * piece coming free (Clac claps there). Ends once the piece is falling.
   */
  const cut = (
    element: HTMLElement | null | undefined,
    {
      across = false,
      collapse: how = "block",
      ms,
      before = Effect.void,
      page,
      clip = false,
    }: {
      readonly across?: boolean
      readonly collapse?: Collapse
      readonly ms?: number
      readonly before?: Effect.Effect<void>
      readonly page?: Page
      readonly clip?: boolean
    } = {},
  ) =>
    Effect.gen(function* () {
      if (element === null || element === undefined || !element.isConnected || element.hasAttribute("data-cut")) return
      element.removeAttribute("data-cut-wanted")
      const whole = element.getBoundingClientRect()
      const rect = clip ? onScreen(whole) : whole
      if (rect.width < 1 || rect.height < 1) return
      element.setAttribute("data-cut", "cutting")
      const points = jagged(rect.width, rect.height, {
        amp: across ? 3 : Math.min(2.2, rect.height / 10),
        step: across ? 22 : 12,
        straight: across ? ["left", "right"] : [],
      })
      const perimeter = across ? rect.width * 2 : 2 * (rect.width + rect.height)
      const { fade } = yield* trace(pathsFor(rect, points, across), ms ?? Math.max(240, Math.min(850, perimeter * 0.4)))
      yield* before
      const at = element.isConnected ? element.getBoundingClientRect() : rect
      const now = clip ? onScreen(at) : at
      element.removeAttribute("data-cut")
      const scrap = clip ? paperOfPart(element, now, points, page) : paperOf(element, now, points, page)
      scrap.source = element
      scrap.trail = trailOf(element)
      scrap.offset = now.top - at.top
      // Big pieces slide under the pile rather than burying it.
      if (now.width * now.height > 0.22 * window.innerWidth * window.innerHeight) layers.floor.prepend(scrap.wrap)
      scraps.push(scrap)
      collapse(element, now, how)
      yield* fade
      yield* drop(scrap)
    })

  /**
   * Cuts a region of a picture out (a rectangle in screen coordinates), leaving a black hole in its
   * place, and gives the paper. The hole stays until `clearHoles`.
   */
  const cutPicture = (
    image: HTMLImageElement,
    region: Rect,
    { ms = 800, before = Effect.void, page }: { ms?: number; before?: Effect.Effect<void>; page?: Page } = {},
  ) =>
    Effect.gen(function* () {
      const at = image.getBoundingClientRect()
      const points = jagged(region.width, region.height, { amp: 2.4, step: 14 })
      const { fade } = yield* trace(pathsFor(region, points, false), ms)
      yield* before
      const hole = document.createElement("div")
      hole.className = styles.hole
      Object.assign(hole.style, {
        left: `${region.left}px`,
        top: `${region.top}px`,
        width: `${region.width}px`,
        height: `${region.height}px`,
        clipPath: polygon(points),
      })
      layers.holes.append(hole)
      const wrap = document.createElement("div")
      wrap.className = styles.scrap
      wrap.style.width = `${region.width}px`
      wrap.style.height = `${region.height}px`
      const paper = document.createElement("div")
      paper.className = styles.paper
      paper.style.clipPath = polygon(points)
      paper.style.position = "relative"
      const copy = document.createElement("img")
      copy.src = image.currentSrc || image.src
      const style = getComputedStyle(image)
      Object.assign(copy.style, {
        position: "absolute",
        left: `${at.left - region.left}px`,
        top: `${at.top - region.top}px`,
        width: `${at.width}px`,
        height: `${at.height}px`,
        maxWidth: "none",
        objectFit: style.objectFit,
        objectPosition: style.objectPosition,
      })
      paper.append(copy)
      wrap.append(paper)
      layers.floor.append(wrap)
      const scrap = addScrap(wrap, region, page)
      scrap.hole = hole
      scraps.push(scrap)
      yield* fade
      return scrap
    })

  const clearHoles = Effect.sync(() => layers.holes.replaceChildren())

  /**
   * A word or a letter cut out of one sentence and pasted into another, ransom-note style: `source`
   * leaves a hole behind, `target` (already in place, hidden) is where it lands.
   */
  const fly = (
    source: HTMLElement | undefined,
    target: HTMLElement,
    { spin = 0, ms = 650 }: { spin?: number; ms?: number } = {},
  ) =>
    Effect.gen(function* () {
      const from = source?.isConnected === true ? source.getBoundingClientRect() : undefined
      if (source === undefined || from === undefined || from.width < 1 || still) {
        source?.setAttribute("data-cut", "hole")
        yield* sound.play("tock", { gain: 0.6 })
        target.style.opacity = "1"
        return
      }
      const points = jagged(from.width, from.height, { amp: 1, step: 7 })
      const first = points[0] ?? [0, 0]
      const { fade } = yield* trace(
        [
          [
            ...points.map(([x, y]): Point => [x + from.left, y + from.top]),
            [from.left + first[0], from.top + first[1]],
          ],
        ],
        200,
      )
      const wrap = document.createElement("div")
      wrap.className = `${styles.scrap} ${styles.flyer}`
      wrap.style.width = `${from.width}px`
      wrap.style.height = `${from.height}px`
      const paper = document.createElement("div")
      paper.className = styles.paper
      paper.style.clipPath = polygon(points)
      paper.style.background = "#fffdf3"
      const style = getComputedStyle(source)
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
      ] as const) {
        copy.style[key] = style[key]
      }
      copy.style.color = "#15120e"
      copy.style.display = "block"
      copy.style.whiteSpace = "nowrap"
      paper.append(copy)
      wrap.append(paper)
      layers.floor.append(wrap)
      source.setAttribute("data-cut", "hole")
      yield* fade
      const to = target.getBoundingClientRect()
      const k = to.height / from.height || 1
      const midX = (from.left + to.left) / 2 + (to.width - from.width) / 4
      const midY = Math.min(from.top, to.top) - 90
      yield* sound.play("slide-up", { gain: 0.25, rate: rand(1.1, 1.4) })
      wrap.style.transformOrigin = "50% 50%"
      yield* finished(
        wrap.animate(
          [
            { transform: `translate(${from.left}px, ${from.top}px) rotate(0deg) scale(1)` },
            {
              transform: `translate(${midX}px, ${midY}px) rotate(${180 * spin - 12}deg) scale(${(1 + k) / 2})`,
              offset: 0.45,
            },
            {
              transform: `translate(${to.left + (to.width - from.width) / 2}px, ${to.top + (to.height - from.height) / 2}px) rotate(${360 * spin}deg) scale(${k})`,
            },
          ],
          { duration: ms, easing: "cubic-bezier(.45,0,.35,1)", fill: "forwards" },
        ),
      )
      target.style.opacity = "1"
      target.animate([{ scale: "1.3" }, { scale: "1" }], { duration: 180, easing: "ease-out" })
      yield* sound.play("tock", { gain: 0.7, rate: rand(0.9, 1.2) })
      wrap.remove()
      yield* sleep(30)
    })

  /** Where `scrap`'s element is on the page as it is now: the same node, or found again on a page drawn anew. */
  const homeOf = (scrap: Scrap) => {
    if (scrap.source?.isConnected === true) return scrap.source
    if (scrap.trail === undefined || scrap.path !== location.pathname) return undefined
    const found = follow(scrap.trail)
    scrap.source = found
    return found
  }

  /** Leaves `element`'s place on the page empty, in the layout as it was, for its piece to land in. */
  const empty = (element: HTMLElement) => {
    if (element.getAttribute("data-cut") === "hole") return
    unmark(element)
    element.setAttribute("data-cut", "hide")
  }

  /**
   * The page as Clac left it, on a page drawn anew: every piece cut from it gone again, a gap where
   * each was and the picture's hole back, so that what comes back can be seen coming back.
   */
  const reopen = Effect.sync(() => {
    for (const scrap of scraps) {
      const element = homeOf(scrap)
      if (element !== undefined) empty(element)
      if (scrap.hole !== undefined && scrap.path === location.pathname) layers.holes.append(scrap.hole)
    }
  })

  /**
   * Puts the pieces of `page` (or every one) back, the last cut first, as a film runs backwards: each
   * flies up from the floor into the gap it left, and its part of the page is back the moment it lands.
   * A piece whose place isn't on this page flies to where it was cut, and fades there.
   */
  const mend = (page: Page | undefined, ms = 700) =>
    Effect.forEach(
      scraps.filter((scrap) => page === undefined || scrap.page === page).reverse(),
      (scrap, i) =>
        Effect.gen(function* () {
          const element = homeOf(scrap)
          if (element !== undefined) empty(element)
          if (!still) {
            yield* sleep(i * 70)
            yield* sound.play("slide-up", { gain: 0.12, rate: rand(1.2, 1.6) })
            const box = element?.getBoundingClientRect()
            const to =
              box === undefined || box.width < 1
                ? scrap.from
                : { left: box.left, top: box.top + scrap.offset, width: box.width, height: scrap.h }
            // The floor rises over the table while it's out: its pieces are drawn that much higher.
            const lift = layers.floor.getBoundingClientRect().top
            const k = to.width / scrap.w || 1
            const x = to.left + to.width / 2 - scrap.w / 2
            const y = to.top + to.height / 2 - scrap.h / 2 - lift
            const landed = `translate(${x}px, ${y}px) rotate(0deg) scale(${k})`
            const fades = element === undefined && scrap.hole === undefined
            yield* finished(
              scrap.wrap.animate(
                [
                  { transform: scrap.wrap.style.transform, opacity: 1 },
                  { transform: landed, opacity: 1, offset: fades ? 0.85 : 1 },
                  ...(fades ? [{ transform: landed, opacity: 0 }] : []),
                ],
                { duration: ms, easing: "cubic-bezier(.3,0,.2,1)", fill: "forwards" },
              ),
            )
            if (!fades) yield* sound.play("tock", { gain: 0.35, rate: rand(0.9, 1.3) })
          }
          if (element !== undefined) unmark(element)
          scrap.hole?.remove()
          scrap.wrap.remove()
          scraps.splice(scraps.indexOf(scrap), 1)
          if (scraps.length === 0) pile = 0
        }),
      { concurrency: "unbounded", discard: true },
    )

  return { trace, cut, cutPicture, clearHoles, fly, reopen, mend, drop }
}

/** The cut's hands, as `bench` makes them. */
export type Bench = ReturnType<typeof bench>

// ——— words ———

/** A range over the first `text` inside `root` that stands as a word of its own. */
export const findText = (root: Element | null | undefined, text: string) => {
  if (root === null || root === undefined) return undefined
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const escaped = text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${escaped})(?=$|[^\\p{L}\\p{N}])`, "u")
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!isText(node) || (node.parentElement?.closest(`[data-cut], .${styles.ransom}`) ?? null) !== null) continue
    const found = pattern.exec(node.data)
    if (found === null) continue
    const start = found.index + (found[1] ?? "").length
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + (found[2] ?? "").length)
    return range
  }
  return undefined
}

/** Wraps a range of text in a span of the cut's own, so it can be cut and spliced. */
export const wrap = (range: Range | undefined) => {
  if (range === undefined) return undefined
  const span = document.createElement("span")
  span.className = styles.word
  try {
    range.surroundContents(span)
  } catch {
    return undefined
  }
  return span
}

/** One letter of a word, wrapped: `letter(root, "music", 0)` is the m of "music". */
export const letter = (root: Element | null | undefined, word: string, index: number) => {
  const range = findText(root, word)
  if (range === undefined) return undefined
  const one = document.createRange()
  one.setStart(range.startContainer, range.startOffset + index)
  one.setEnd(range.startContainer, range.startOffset + index + 1)
  return wrap(one)
}

/** A ransom-note letter to paste into a sentence, waiting (hidden) for its paper to land. */
export const ransom = (text: string, turn: number, alt = false) => {
  const span = document.createElement("span")
  span.className = alt ? `${styles.ransom} ${styles.alt}` : styles.ransom
  span.textContent = text
  span.style.opacity = "0"
  span.style.transform = `rotate(${turn.toFixed(1)}deg)`
  return span
}

// ——— 1930 ———

/** Flickers `elements` between now and 1930 for a few frames, then leaves them in 1930. */
export const inkify = (sound: CutSound["Service"], elements: ReadonlyArray<Element | null | undefined>) =>
  Effect.gen(function* () {
    const live = elements.filter((element): element is Element => element?.isConnected === true)
    for (let i = 0; i < 5; i++) {
      for (const element of live) element.toggleAttribute("data-cut-inked", i % 2 === 0)
      yield* sound.tick(0.8)
      yield* sleep(i < 3 ? 60 : 110)
    }
    for (const element of live) element.setAttribute("data-cut-inked", "")
  })

/**
 * Takes the cut's marks off the page as it is now (or off `within` only), 1930 too when `ink`: the
 * site as it was.
 */
export const heal = (ink: boolean, within?: Element | null) =>
  Effect.sync(() => {
    // A part of the page that isn't there has nothing to heal.
    if (within === null) return
    const root = within ?? document
    for (const element of root.querySelectorAll<HTMLElement>("[data-cut], [data-cut-fall], [data-cut-wanted]")) {
      unmark(element)
    }
    if (boxed(within)) unmark(within)
    if (ink) {
      for (const element of document.querySelectorAll("[data-cut-inked]")) element.removeAttribute("data-cut-inked")
    }
  })
