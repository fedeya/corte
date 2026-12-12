import { clampRgb, formatHex8, parse as parseCss, toGamut } from "culori"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"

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
)

// Palettes, 3D lighting and float3 uniforms carry RGB only.
export const parseOpaque = (input: string) => {
  const hex = parse(input)
  return hex?.length === 7 ? hex : undefined
}
export const Opaque = Color.check(
  Schema.makeFilter((input) => parseOpaque(input) !== undefined || "Expected an opaque CSS color for RGB input"),
)

/** A color's red, green and blue, from 0 to 1. */
export const channels = (color: string): readonly [number, number, number] => {
  const value = parse(color) ?? "#000000"
  const at = (offset: number) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255
  return [at(1), at(3), at(5)]
}

/** Transfers a channel between sRGB and linear light, each on a scale of zero to one. */
export const toLinear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)

export const fromLinear = (channel: number) =>
  channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055
