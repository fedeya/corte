import { Pixels } from "corte"
import { Schema } from "effect"

// Sources of pixels that bend whatever they're handed. `Viaje` takes any scene as its input, an
// `h.texture` named "in", and folds, twists, ripples, splits and recolors it, as a fragment shader
// would, a pixel at a time on the CPU. `Fractal` draws the Mandelbrot set, deep.

const Unit = Schema.Finite

export const Trip = Schema.Struct({
  /** Seconds, for whatever ripples. */
  t: Unit,
  /** Folds the picture into this many mirrored wedges round the middle; 0 leaves it whole. */
  kaleido: Schema.optionalKey(Unit),
  /** Turns the wedges, in radians. */
  spin: Schema.optionalKey(Unit),
  /** Twists the picture round its middle, more the further out: radians at the frame's half height. */
  swirl: Schema.optionalKey(Unit),
  /** Ripples, as a share of the frame's height, and how many fit across it. */
  warp: Schema.optionalKey(Unit),
  waves: Schema.optionalKey(Unit),
  /** Scales the picture round its middle, mirrored where it runs out: 2 shows half as much. */
  zoom: Schema.optionalKey(Unit),
  /** Pulls red out and blue in, as a share of the frame's height: a cheap lens. */
  split: Schema.optionalKey(Unit),
  /** Repaints by brightness with a turning rainbow, from 0, none, to 1, all. */
  acid: Schema.optionalKey(Unit),
  /** How many times the rainbow repeats from black to white, and where it starts. */
  bands: Schema.optionalKey(Unit),
  hue: Schema.optionalKey(Unit),
  /** Turns the colors inside out, from 0 to 1. */
  invert: Schema.optionalKey(Unit),
  /** Sorts runs of pixels brighter than this down each column, from 0 to 1; 0 or less sorts nothing. */
  sort: Schema.optionalKey(Unit),
})
export type Trip = typeof Trip.Type

const tau = Math.PI * 2

/** A turn of the color wheel, `h` from 0 to 1, as red, green and blue from 0 to 1. */
const rainbow = (h: number, out: Float32Array) => {
  const x = (h - Math.floor(h)) * 6
  out[0] = Math.min(1, Math.max(0, Math.abs(x - 3) - 1))
  out[1] = Math.min(1, Math.max(0, 2 - Math.abs(x - 2)))
  out[2] = Math.min(1, Math.max(0, 2 - Math.abs(x - 4)))
}

/** Mirrored repeat: a coordinate past an edge comes back the other way. */
const mirror = (value: number, size: number) => {
  const period = size * 2
  let m = value % period
  if (m < 0) m += period
  return m >= size ? period - m - 1 : m
}

export const Viaje = Pixels.source("viaje", {
  params: Trip,
  draw: ({ width, height, rgba }, trip, inputs) => {
    const input = inputs.get("in")
    if (input === undefined) return
    const { width: iw, height: ih, rgba: src } = input
    const scale = ih / height
    const kaleido = trip.kaleido ?? 0
    const spin = trip.spin ?? 0
    const swirl = trip.swirl ?? 0
    const warp = trip.warp ?? 0
    const waves = trip.waves ?? 3
    const zoom = trip.zoom ?? 1
    const split = trip.split ?? 0
    const acid = trip.acid ?? 0
    const bands = trip.bands ?? 1
    const hue = trip.hue ?? 0
    const invert = trip.invert ?? 0
    const t = trip.t
    const wedge = kaleido > 0 ? tau / kaleido : 0
    const color = new Float32Array(3)
    const plain = kaleido === 0 && swirl === 0 && warp === 0 && zoom === 1

    // Bilinear, mirrored at the edges, one channel at a time.
    const sample = (x: number, y: number, channel: number) => {
      const fx = mirror(x, iw - 1)
      const fy = mirror(y, ih - 1)
      const x0 = Math.floor(fx)
      const y0 = Math.floor(fy)
      const x1 = Math.min(iw - 1, x0 + 1)
      const y1 = Math.min(ih - 1, y0 + 1)
      const ax = fx - x0
      const ay = fy - y0
      const a = src[(y0 * iw + x0) * 4 + channel] ?? 0
      const b = src[(y0 * iw + x1) * 4 + channel] ?? 0
      const c = src[(y1 * iw + x0) * 4 + channel] ?? 0
      const d = src[(y1 * iw + x1) * 4 + channel] ?? 0
      return (a * (1 - ax) + b * ax) * (1 - ay) + (c * (1 - ax) + d * ax) * ay
    }

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // Centred, in frame heights.
        let u = (x + 0.5 - width / 2) / height
        let v = (y + 0.5 - height / 2) / height
        if (!plain) {
          u /= zoom
          v /= zoom
          if (kaleido > 0 || swirl !== 0) {
            const r = Math.hypot(u, v)
            let a = Math.atan2(v, u) + swirl * r * 2
            if (kaleido > 0) {
              a -= spin
              a = ((a % wedge) + wedge) % wedge
              if (a > wedge / 2) a = wedge - a
              a += spin
            }
            u = Math.cos(a) * r
            v = Math.sin(a) * r
          }
          if (warp !== 0) {
            const du = warp * Math.sin(v * waves * tau + t * 2.1)
            const dv = warp * Math.sin(u * waves * tau * 1.3 + t * 1.7)
            u += du
            v += dv
          }
        }
        const sx = (u * height + width / 2) * scale - 0.5
        const sy = (v * height + height / 2) * scale - 0.5
        let r: number
        let g: number
        let b: number
        if (split !== 0) {
          const off = split * height * scale
          const length = Math.hypot(u, v) + 1e-6
          const [ox, oy] = [(u / length) * off, (v / length) * off]
          r = sample(sx + ox, sy + oy, 0)
          g = sample(sx, sy, 1)
          b = sample(sx - ox, sy - oy, 2)
        } else {
          r = sample(sx, sy, 0)
          g = sample(sx, sy, 1)
          b = sample(sx, sy, 2)
        }
        if (acid > 0) {
          const light = (0.3 * r + 0.59 * g + 0.11 * b) / 255
          rainbow(light * bands + hue, color)
          const lift = 0.35 + 0.65 * light
          r = r * (1 - acid) + 255 * (color[0] ?? 0) * lift * acid
          g = g * (1 - acid) + 255 * (color[1] ?? 0) * lift * acid
          b = b * (1 - acid) + 255 * (color[2] ?? 0) * lift * acid
        }
        if (invert > 0) {
          r = r + (255 - 2 * r) * invert
          g = g + (255 - 2 * g) * invert
          b = b + (255 - 2 * b) * invert
        }
        const at = (y * width + x) * 4
        rgba[at] = r
        rgba[at + 1] = g
        rgba[at + 2] = b
        rgba[at + 3] = 255
      }
    }

    const threshold = trip.sort ?? 0
    if (threshold > 0) sortColumns(rgba, width, height, threshold * 255)
  },
})

/** Pixel sorting: each run of pixels brighter than `threshold` down a column, sorted dark to light. */
const sortColumns = (rgba: Uint8Array, width: number, height: number, threshold: number) => {
  const run: Array<number> = []
  const light = (at: number) => 0.3 * (rgba[at] ?? 0) + 0.59 * (rgba[at + 1] ?? 0) + 0.11 * (rgba[at + 2] ?? 0)
  for (let x = 0; x < width; x++) {
    let start = -1
    for (let y = 0; y <= height; y++) {
      const at = (y * width + x) * 4
      const bright = y < height && light(at) > threshold
      if (bright && start < 0) start = y
      if (!bright && start >= 0) {
        if (y - start > 2) {
          run.length = 0
          for (let k = start; k < y; k++) {
            const p = (k * width + x) * 4
            run.push(((rgba[p] ?? 0) << 16) | ((rgba[p + 1] ?? 0) << 8) | (rgba[p + 2] ?? 0))
          }
          run.sort((a, b) => lum(a) - lum(b))
          for (let k = start; k < y; k++) {
            const p = (k * width + x) * 4
            const value = run[k - start] ?? 0
            rgba[p] = (value >> 16) & 255
            rgba[p + 1] = (value >> 8) & 255
            rgba[p + 2] = value & 255
          }
        }
        start = -1
      }
    }
  }
}
const lum = (value: number) => 0.3 * ((value >> 16) & 255) + 0.59 * ((value >> 8) & 255) + 0.11 * (value & 255)

export const FractalParams = Schema.Struct({
  /** The point the view is centred on, and how many units of the plane the frame's height shows. */
  x: Unit,
  y: Unit,
  height: Unit,
  /** Turns the palette. */
  phase: Unit,
  iterations: Unit,
  /** Turns the view, in radians. */
  angle: Unit,
})

/** Spot's own colors and an acid rainbow, as the escape count runs through them. */
const palette = (n: number, phase: number, out: Float32Array) => {
  const s = Math.sqrt(n) * 0.9 + phase
  const band = s - Math.floor(s)
  // A rainbow, striped with Spot's cream and ink.
  rainbow(s * 0.21, out)
  const stripe = band < 0.18 ? 0.08 : band < 0.3 ? 1.25 : 1
  out[0] = Math.min(1, (out[0] ?? 0) * stripe)
  out[1] = Math.min(1, (out[1] ?? 0) * stripe)
  out[2] = Math.min(1, (out[2] ?? 0) * stripe)
}

export const Fractal = Pixels.source("fractal", {
  params: FractalParams,
  draw: ({ width, height, rgba }, { x: cx, y: cy, height: span, phase, iterations, angle }) => {
    const color = new Float32Array(3)
    const step = span / height
    const [ca, sa] = [Math.cos(angle), Math.sin(angle)]
    const limit = Math.round(iterations)
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const dx = (px + 0.5 - width / 2) * step
        const dy = (py + 0.5 - height / 2) * step
        const x0 = cx + dx * ca - dy * sa
        const y0 = cy + dx * sa + dy * ca
        let zx = 0
        let zy = 0
        let n = 0
        let zx2 = 0
        let zy2 = 0
        while (n < limit && zx2 + zy2 < 256) {
          zy = 2 * zx * zy + y0
          zx = zx2 - zy2 + x0
          zx2 = zx * zx
          zy2 = zy * zy
          n++
        }
        const at = (py * width + px) * 4
        if (n >= limit) {
          rgba[at] = 20
          rgba[at + 1] = 16
          rgba[at + 2] = 24
        } else {
          const smooth = n + 1 - Math.log2(Math.log2(zx2 + zy2) / 2)
          palette(smooth, phase, color)
          rgba[at] = 255 * (color[0] ?? 0)
          rgba[at + 1] = 255 * (color[1] ?? 0)
          rgba[at + 2] = 255 * (color[2] ?? 0)
        }
        rgba[at + 3] = 255
      }
    }
  },
})
