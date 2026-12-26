import { clampRgb, type Color as Mixed, converter, formatHex8, getMode, parse as parseCss, toGamut } from "culori"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Blend from "../internal/blend.ts"

// A color past sRGB, as `oklch(…)` or display-p3 can be, is brought into it as CSS Color 4 says a
// browser does: chroma lowered in OKLCH, keeping its lightness and hue, until it fits.
const intoSrgb = toGamut("rgb", "oklch")

/** A color as `#RRGGBB` or `#RRGGBBAA`, or undefined when it isn't one this reads. `#rrggbb` comes back as written. */
export const parse = (input: string): string | undefined => {
  const text = input.trim()
  if (/^#[0-9a-f]{6}$/i.test(text)) return text
  // CSS's names and functions are case-insensitive; culori reads them in lower case only.
  const color = parseCss(text.toLowerCase())
  if (color === undefined) return undefined
  // sRGB's own forms clamp each channel, as CSS does with `rgb(300 0 0)`; the others map into it.
  const srgb = color.mode === "rgb" || color.mode === "hsl" || color.mode === "hwb" ? clampRgb(color) : intoSrgb(color)
  const hex = formatHex8(srgb).toUpperCase()
  return hex.endsWith("FF") ? hex.slice(0, 7) : hex
}

export const Color = Schema.String.check(
  Schema.makeFilter(
    (input) =>
      parse(input) !== undefined ||
      `Expected a CSS color such as #FF00DC, #FF00DC80, tomato, rgb(255 0 220 / 50%) or oklch(70% 0.15 200), got ${JSON.stringify(input)}`,
  ),
).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (input: string) => parse(input) ?? input,
      encode: (color: string) => color,
    }),
  ),
  // Between two keys of a track read `{ as }` it, a color mixes as a gradient's stops do: one rule.
  Schema.annotate({ [Blend.key]: () => Blend.given(Predicate.isString, (from, to, share) => mix(from, to, share)) }),
)

// The ways corte mixes two colors, in CSS Color 4's words for a `<color-interpolation-method>`.
// The renderer's gradients hand Skia the same ones (`packages/skia/native/src/scene.rs`).
export const interpolations = [
  "oklab",
  "oklch",
  "oklch longer hue",
  "oklch increasing hue",
  "oklch decreasing hue",
  "srgb",
  "srgb-linear",
] as const
export type Interpolation = (typeof interpolations)[number]

// How a film mixes two colors when it names no way: in OKLab, as CSS Color 4 interpolates by default.
export const defaultInterpolation: Interpolation = "oklab"

// How far a hue turns from one end to the other, given the difference of the two in [-360, 360],
// as CSS Color 4 §13.6 adjusts it: the longer way round turns a whole circle between two equal hues.
const shorter = (turn: number) => (turn > 180 ? turn - 360 : turn < -180 ? turn + 360 : turn)
const longer = (turn: number) => (turn > 0 && turn < 180 ? turn - 360 : turn > -180 && turn <= 0 ? turn + 360 : turn)
const increasing = (turn: number) => (turn < 0 ? turn + 360 : turn)
const decreasing = (turn: number) => (turn > 0 ? turn - 360 : turn)
const ways = {
  oklab: { mode: "oklab", hue: shorter },
  oklch: { mode: "oklch", hue: shorter },
  "oklch longer hue": { mode: "oklch", hue: longer },
  "oklch increasing hue": { mode: "oklch", hue: increasing },
  "oklch decreasing hue": { mode: "oklch", hue: decreasing },
  srgb: { mode: "rgb", hue: shorter },
  "srgb-linear": { mode: "lrgb", hue: shorter },
} as const
type Channels = Readonly<Record<string, number | undefined>>
const channelsOf = (color: Mixed): Channels =>
  Object.fromEntries(Object.entries(color).filter((entry): entry is [string, number] => typeof entry[1] === "number"))
// A mixed color of a way's mode, from its channels by name.
const made = (mode: (typeof ways)[Interpolation]["mode"], channels: Channels, alpha: number): Mixed => {
  const at = (name: string) => channels[name] ?? 0
  switch (mode) {
    case "oklab":
      return { mode, l: at("l"), a: at("a"), b: at("b"), alpha }
    case "oklch":
      return { mode, l: at("l"), c: at("c"), h: at("h"), alpha }
    case "rgb":
    case "lrgb":
      return { mode, r: at("r"), g: at("g"), b: at("b"), alpha }
  }
}

/**
 * The color `share` of the way from `from` to `to`, mixed as `interpolation` says, as CSS Color 4
 * interpolates: alpha premultiplied, so a transparent end adds no color of its own, a hue
 * premultiplied by nothing, and a component one end lacks (white's hue) taken from the other. A
 * share past 0 or 1, as an easing that overshoots gives, goes on past the end, and the result is
 * clamped into sRGB. This is the one rule for every mix corte makes between two colors.
 */
export const mix = (from: string, to: string, share: number, interpolation: Interpolation = defaultInterpolation) =>
  between(from, to, interpolation)(share)

/** `mix` between two colors read once, for many shares of the way. */
export const between = (
  from: string,
  to: string,
  interpolation: Interpolation = defaultInterpolation,
): ((share: number) => string) => {
  const way = ways[interpolation]
  const into = converter(way.mode)
  const read = (text: string): Channels | undefined => {
    const color = parseCss((parse(text) ?? text).toLowerCase())
    return color === undefined ? undefined : channelsOf(into(color))
  }
  const a = read(from)
  const b = read(to)
  if (a === undefined || b === undefined) return () => from
  const alphaA = a["alpha"] ?? 1
  const alphaB = b["alpha"] ?? 1
  // Each channel as where it starts and how far it goes: premultiplied, or a hue's turn.
  const channels = getMode(way.mode)
    .channels.filter((channel) => channel !== "alpha")
    .map((channel) => {
      const [x = 0, y = 0] = [a[channel] ?? b[channel], b[channel] ?? a[channel]]
      if (channel === "h") {
        const start = ((x % 360) + 360) % 360
        const end = ((y % 360) + 360) % 360
        return { channel, hue: true, start, run: way.hue(end - start) }
      }
      return { channel, hue: false, start: x * alphaA, run: y * alphaB - x * alphaA }
    })
  return (share) => {
    const alpha = alphaA + (alphaB - alphaA) * share
    const mixed = Object.fromEntries(
      channels.map(({ channel, hue, start, run }) => {
        const value = start + run * share
        return [channel, hue ? value : alpha === 0 ? 0 : value / alpha]
      }),
    )
    const hex = formatHex8(clampRgb(made(way.mode, mixed, Math.min(1, Math.max(0, alpha))))).toUpperCase()
    return hex.endsWith("FF") ? hex.slice(0, 7) : hex
  }
}

// Palettes, 3D lighting and float3 uniforms carry RGB only.
export const parseOpaque = (input: string) => {
  const hex = parse(input)
  return hex?.length === 7 ? hex : undefined
}
export const Opaque = Color.check(
  Schema.makeFilter((input) => parseOpaque(input) !== undefined || "Expected an opaque CSS color for RGB input"),
)

// What a medium does to light accumulates over the entire path, so a share close to one counts.
// Rounding it to an eight-bit display color can lose all absorption.
export const linearChannels = (input: string): readonly [number, number, number] | undefined => {
  const value = parseCss(input.toLowerCase())
  if (value?.mode !== "lrgb" || (value.alpha ?? 1) !== 1) return undefined
  const { r = 0, g = 0, b = 0 } = value
  return [r, g, b].every((c) => c >= 0 && c <= 1) ? [r, g, b] : undefined
}

/** An opaque color, kept as written where it says linear light, `color(srgb-linear …)`. */
export const Unrounded = Schema.Union([
  Schema.String.check(
    Schema.makeFilter(
      (input) =>
        linearChannels(input) !== undefined || "Expected opaque linear light such as color(srgb-linear 0.9 1 1)",
    ),
  ),
  Opaque,
])

// How light divides between its channels, whatever its brightness: black divides nothing.
export const Proportions = Unrounded.check(
  Schema.makeFilter(
    (input) =>
      (linearChannels(input) ?? channels(input)).some((channel) => channel > 0) ||
      `Expected a color with some red, green or blue in it, got ${JSON.stringify(input)}: a scattering's tint says how much of each it scatters beside the others. To scatter less, make its distance longer; for none, say \`scattering: false\``,
  ),
)

/** A color's red, green and blue, from 0 to 1. */
export const channels = (color: string): readonly [number, number, number] => {
  const value = parse(color) ?? "#000000"
  const at = (offset: number) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255
  return [at(1), at(3), at(5)]
}
