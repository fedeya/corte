import { Pixels } from "corte-video"
import { Effect, Schema } from "effect"

// Sources of pixels that bend whatever they're handed. `Viaje` takes any scene as its input, an
// `h.texture` named "picture", and folds, twists, ripples, splits and recolors it in SkSL.
// `Fractal` draws the Mandelbrot set, deep, on the CPU, in double precision.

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
  inputs: ["picture"],
  sksl: `
uniform shader picture;
uniform float2 pictureSize;
uniform float2 canvasSize;
uniform float t;
uniform float kaleido;
uniform float spin;
uniform float swirl;
uniform float warp;
uniform float waves;
uniform float zoom;
uniform float split;
uniform float acid;
uniform float bands;
uniform float hue;
uniform float invert;

const float tau = 6.283185307179586;

float3 rainbow(float h) {
  float x = fract(h) * 6.0;
  return clamp(float3(abs(x - 3.0) - 1.0, 2.0 - abs(x - 2.0), 2.0 - abs(x - 4.0)), 0.0, 1.0);
}

float2 mirror(float2 p, float2 size) {
  float2 period = 2.0 * max(size, float2(1.0));
  float2 m = p - floor(p / period) * period;
  return min(m, period - m);
}

float3 texel(float2 p) {
  return float3(picture.eval(mirror(p - 0.5, pictureSize - 1.0) + 0.5).rgb);
}

half4 main(float2 xy) {
  // Centred, in frame heights.
  float2 p = (xy - 0.5 * canvasSize) / canvasSize.y / zoom;
  if (kaleido > 0.0 || swirl != 0.0) {
    float r = length(p);
    float a = atan(p.y, p.x) + swirl * r * 2.0;
    if (kaleido > 0.0) {
      float wedge = tau / kaleido;
      a -= spin;
      a -= floor(a / wedge) * wedge;
      a = min(a, wedge - a) + spin;
    }
    p = float2(cos(a), sin(a)) * r;
  }
  if (warp != 0.0) {
    p += warp * float2(sin(p.y * waves * tau + t * 2.1), sin(p.x * waves * tau * 1.3 + t * 1.7));
  }
  float2 at = (p * canvasSize.y + canvasSize * 0.5) * pictureSize.y / canvasSize.y;
  float3 color = texel(at);
  if (split != 0.0) {
    float2 off = p / (length(p) + 1e-6) * split * pictureSize.y;
    color = float3(texel(at + off).r, color.g, texel(at - off).b);
  }
  if (acid > 0.0) {
    float light = dot(color, float3(0.3, 0.59, 0.11));
    color = mix(color, rainbow(light * bands + hue) * (0.35 + 0.65 * light), acid);
  }
  return half4(half3(color + (1.0 - 2.0 * color) * invert), 1.0);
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
