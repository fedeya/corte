import { clampRgb, formatHex, parse as parseCss, toGamut } from "culori"

// Colors as CSS Color 4 writes the opaque ones, read by culori: `#rgb`, `#rrggbb`, names such as
// `tomato`, `rgb(…)`, `hsl(…)`, `hwb(…)`, `lab(…)`, `oklch(…)`, `color(display-p3 …)` and the rest,
// each into the `#rrggbb` every renderer takes. Transparency belongs to `opacity`, so a color with
// alpha under 1 isn't one this reads.

// A color past sRGB, as `oklch(…)` or display-p3 can be, is brought into it as CSS Color 4 says a
// browser does: chroma lowered in OKLCH, keeping its lightness and hue, until it fits.
const intoSrgb = toGamut("rgb", "oklch")

/** A color as `#RRGGBB`, or undefined when it isn't one this reads. `#rrggbb` comes back as written. */
export const parse = (input: string): string | undefined => {
  const text = input.trim()
  if (/^#[0-9a-f]{6}$/i.test(text)) return text
  // CSS's names and functions are case-insensitive; culori reads them in lower case only.
  const color = parseCss(text.toLowerCase())
  if (color === undefined || (color.alpha !== undefined && color.alpha < 1)) return undefined
  // sRGB's own forms clamp each channel, as CSS does with `rgb(300 0 0)`; the others map into it.
  const srgb = color.mode === "rgb" || color.mode === "hsl" || color.mode === "hwb" ? clampRgb(color) : intoSrgb(color)
  return formatHex(srgb).toUpperCase()
}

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
