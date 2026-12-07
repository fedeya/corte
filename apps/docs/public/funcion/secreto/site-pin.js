// Where the site layer draws: two layers in <body>, outside the site's own #app, so Effect UI's
// rendering and hydration never meet a node it didn't make. Things that sit on the page's flow go on
// the page layer (absolute, in page coordinates, so they scroll with it natively); things on the
// sticky top bar or the cartoon's sticky screen go on the screen layer (fixed, moved every frame).

const make = (id, css) => {
  const layer = document.createElement("div")
  layer.id = id
  layer.setAttribute("aria-hidden", "true")
  layer.style.cssText = css
  return layer
}

export const pageLayer = make(
  "secreto-page",
  "position:absolute;left:0;top:0;width:100%;height:0;overflow-x:clip;overflow-y:visible;pointer-events:none;z-index:9;",
)
export const screenLayer = make(
  "secreto-screen",
  "position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:2147480000;",
)

export const mountLayers = () => {
  if (!pageLayer.isConnected) document.body.append(pageLayer)
  if (!screenLayer.isConnected) document.body.append(screenLayer)
}

/** Whether `element` stays put while the page scrolls under it: inside something sticky or fixed. */
export const pinned = (element) => {
  for (let at = element; at && at !== document.body; at = at.parentElement) {
    const position = getComputedStyle(at).position
    if (position === "sticky" || position === "fixed") return true
  }
  return false
}

/** `rect` (from getBoundingClientRect) in the coordinates of the layer for `onScreen`. */
export const inLayer = (rect, onScreen) =>
  onScreen
    ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    : { left: rect.left + window.scrollX, top: rect.top + window.scrollY, width: rect.width, height: rect.height }

export const place = (element, box) => {
  element.style.transform = `translate(${box.left.toFixed(1)}px, ${box.top.toFixed(1)}px)`
  if (box.width !== undefined) element.style.width = `${box.width.toFixed(1)}px`
  if (box.height !== undefined) element.style.height = `${box.height.toFixed(1)}px`
}

// The clock: every frame for what is on the screen layer, a few times a second for the page layer,
// and at once on a route change, a resize or the site rendering something new.
const frames = new Set()
const slows = new Set()
const changes = new Set()

export const everyFrame = (f) => frames.add(f)
export const everySlow = (f) => slows.add(f)
/** Runs `f` when the page changes: a route, a resize, or the site rendering. */
export const onChange = (f) => changes.add(f)

const run = (set, ...args) => {
  for (const f of set) {
    try {
      f(...args)
    } catch (error) {
      console.debug("secreto:", error)
    }
  }
}

let lastSlow = 0
const tick = (time) => {
  run(frames, time)
  if (time - lastSlow > 200) {
    lastSlow = time
    run(slows, time)
  }
  requestAnimationFrame(tick)
}

let pending = 0
export const changed = () => {
  if (pending) return
  pending = requestAnimationFrame(() => {
    pending = 0
    run(changes)
    run(slows, performance.now())
  })
}

export const startClock = () => {
  requestAnimationFrame(tick)
  // The site is an SPA after its first load: a link pushes a route, back pops one.
  for (const name of ["pushState", "replaceState"]) {
    const original = history[name]
    history[name] = function (...args) {
      const result = original.apply(this, args)
      window.dispatchEvent(new Event("secreto:route"))
      return result
    }
  }
  window.addEventListener("secreto:route", changed)
  window.addEventListener("popstate", changed)
  window.addEventListener("resize", changed)
  const app = document.getElementById("app")
  if (app) new MutationObserver(changed).observe(app, { childList: true, subtree: true })
  void document.fonts?.ready.then(changed)
  changed()
}
