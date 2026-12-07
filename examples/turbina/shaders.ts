import { Pixels } from "corte-video"
import { Effect, Schema } from "effect"

// Sources of pixels that bend whatever they're handed. `Viaje` takes any scene as its input, an
// `h.texture` named "in", and folds, twists, ripples, splits and recolors it: a fragment shader,
// on the GPU. `Fractal` draws the Mandelbrot set, deep, on the CPU, in doubles a GPU doesn't have.

const Unit = Schema.Finite
const defaulted = (value: number) => Unit.pipe(Schema.withConstructorDefault(Effect.succeed(value)))

export const TripParams = Schema.Struct({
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
  waves: defaulted(3),
  /** Scales the picture round its middle, mirrored where it runs out: 2 shows half as much. */
  zoom: defaulted(1),
  /** Pulls red out and blue in, as a share of the frame's height: a cheap lens. */
  split: Schema.optionalKey(Unit),
  /** Repaints by brightness with a turning rainbow, from 0, none, to 1, all. */
  acid: Schema.optionalKey(Unit),
  /** How many times the rainbow repeats from black to white, and where it starts. */
  bands: defaulted(1),
  hue: Schema.optionalKey(Unit),
  /** Turns the colors inside out, from 0 to 1. */
  invert: Schema.optionalKey(Unit),
})
/** A trip as a view writes it, for `Viaje.with`: anything but `t` may be left out. */
export type Trip = Schema.Struct.MakeIn<typeof TripParams.fields>

export const Viaje = Pixels.shader("Viaje", {
  params: TripParams,
  inputs: ["in"],
  wgsl: /* wgsl */ `
const tau = 6.283185307179586;

/** A turn of the color wheel, h from 0 to 1. */
fn rainbow(h: f32) -> vec3f {
  let x = fract(h) * 6.0;
  return clamp(vec3f(abs(x - 3.0) - 1.0, 2.0 - abs(x - 2.0), 2.0 - abs(x - 4.0)), vec3f(0.0), vec3f(1.0));
}

/** Mirrored repeat, in texels: a coordinate past an edge comes back the other way. */
fn mirror(value: f32, size: f32) -> f32 {
  let period = size * 2.0;
  let m = value - floor(value / period) * period;
  return select(m, period - m, m >= size);
}

/** The input at a point in its texels, smoothly, mirrored at the edges. */
fn texel(at: vec2f) -> vec4f {
  let size = vec2f(textureDimensions(in));
  return sample(in, (vec2f(mirror(at.x, size.x - 1.0), mirror(at.y, size.y - 1.0)) + 0.5) / size);
}

fn shade(uv: vec2f) -> vec4f {
  let size = canvas.size;
  let scale = f32(textureDimensions(in).y) / size.y;
  // Centred, in frame heights.
  var p = (uv * size - size * 0.5) / size.y / params.zoom;
  if (params.kaleido > 0.0 || params.swirl != 0.0) {
    let r = length(p);
    var a = atan2(p.y, p.x) + params.swirl * r * 2.0;
    if (params.kaleido > 0.0) {
      let wedge = tau / params.kaleido;
      a = a - params.spin;
      a = a - floor(a / wedge) * wedge;
      if (a > wedge * 0.5) { a = wedge - a; }
      a = a + params.spin;
    }
    p = vec2f(cos(a), sin(a)) * r;
  }
  if (params.warp != 0.0) {
    p = p + params.warp * vec2f(
      sin(p.y * params.waves * tau + params.t * 2.1),
      sin(p.x * params.waves * tau * 1.3 + params.t * 1.7),
    );
  }
  let at = (p * size.y + size * 0.5) * scale - 0.5;
  var color = texel(at).rgb;
  if (params.split != 0.0) {
    let off = p / (length(p) + 1e-6) * params.split * size.y * scale;
    color = vec3f(texel(at + off).r, color.g, texel(at - off).b);
  }
  if (params.acid > 0.0) {
    let light = dot(color, vec3f(0.3, 0.59, 0.11));
    color = mix(color, rainbow(light * params.bands + params.hue) * (0.35 + 0.65 * light), params.acid);
  }
  return vec4f(color + (1.0 - 2.0 * color) * params.invert, 1.0);
}
`,
})

/** A turn of the color wheel, `h` from 0 to 1, as red, green and blue from 0 to 1. */
const rainbow = (h: number, out: Float32Array) => {
  const x = (h - Math.floor(h)) * 6
  out[0] = Math.min(1, Math.max(0, Math.abs(x - 3) - 1))
  out[1] = Math.min(1, Math.max(0, 2 - Math.abs(x - 2)))
  out[2] = Math.min(1, Math.max(0, 2 - Math.abs(x - 4)))
}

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

export const Fractal = Pixels.source("Fractal", {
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
