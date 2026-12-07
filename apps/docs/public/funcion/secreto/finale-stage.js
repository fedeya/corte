// The finale's own layer, laid over the real site: everything it adds lives here, outside the
// site's #app, so the site's renderer never meets a node it didn't make. In stacking order: the
// drain (the colors going), the cutting-room floor, the scissors' lines, Clac and his bubble,
// grain, the lamp's flicker, the black, the celluloid scrollbar, the slate and the table.

const css = document.createElement("link")
css.rel = "stylesheet"
css.href = new URL("./finale.css", import.meta.url).href
export const styled = new Promise((resolve) => {
  css.onload = resolve
  css.onerror = resolve
})
document.head.append(css)

const SVG = "http://www.w3.org/2000/svg"
const make = (tag, id, parent) => {
  const el = document.createElement(tag)
  if (id) el.id = id
  parent.append(el)
  return el
}

export const root = make("div", "finale", document.body)
root.setAttribute("aria-hidden", "true")

// The boiling line, for headings gone to 1930.
const defs = document.createElementNS(SVG, "svg")
defs.setAttribute("class", "finale-defs")
defs.setAttribute("width", "0")
defs.setAttribute("height", "0")
defs.innerHTML = `<filter id="finale-boil" x="-2%" y="-2%" width="104%" height="104%">
  <feTurbulence id="finale-boil-noise" type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="1" />
  <feDisplacementMap in="SourceGraphic" scale="2.2" />
</filter>`
root.append(defs)

export const drain = make("div", "finale-drain", root)
export const holes = make("div", "finale-holes", root)
export const floor = make("div", "finale-floor", root)
export const fx = document.createElementNS(SVG, "svg")
fx.id = "finale-fx"
root.append(fx)
export const clac = make("div", "finale-clac", root)
export const bubble = make("div", "finale-bubble", root)
export const grain = make("div", "finale-grain", root)
export const flicker = make("div", "finale-flicker", root)
export const blackout = make("div", "finale-black", root)
export const strip = make("div", "finale-strip", root)
export const stage = make("div", "finale-stage", root)

/** An asset of the finale's own, by name. */
export const art = (name) => new URL(`./finale/art/${name}`, import.meta.url).href

export const sleep = (ms) =>
  new Promise((r) => {
    setTimeout(r, ms)
  })
export const phone = () => window.innerWidth < 760
export const rand = (a, b) => a + Math.random() * (b - a)
