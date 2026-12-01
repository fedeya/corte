// Colors as CSS writes the opaque ones: `#rgb`, `#rrggbb`, `rgb(…)` and `hsl(…)`, each read into
// the `#rrggbb` every renderer takes. Transparency belongs to `opacity`, so there's no alpha here.

const hex = (value: number) =>
  Math.round(Math.max(0, Math.min(255, value)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase()

/** A number, or a percentage of `full`. */
const amount = (token: string, full: number): number | undefined => {
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(%?)$/.exec(token)
  if (match === null) return undefined
  const value = Number(match[1])
  return match[2] === "%" ? (value / 100) * full : value
}

/** A hue in degrees, from a bare number, `deg` or `turn`. */
const hue = (token: string): number | undefined => {
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(deg|turn)?$/.exec(token)
  if (match === null) return undefined
  const value = Number(match[1])
  return match[2] === "turn" ? value * 360 : value
}

/** The three arguments of `name(…)`, separated by commas or spaces; undefined with any other count. */
const args = (input: string, name: string): ReadonlyArray<string> | undefined => {
  const match = new RegExp(`^${name}\\(\\s*([^)]*?)\\s*\\)$`, "i").exec(input)
  if (match === null) return undefined
  const parts = (match[1] ?? "").split(/\s*,\s*|\s+/).filter((part) => part.length > 0)
  return parts.length === 3 ? parts : undefined
}

/** `h` in degrees, `s` and `l` from 0 to 1, as red, green and blue from 0 to 255. */
const fromHsl = (h: number, s: number, l: number): readonly [number, number, number] => {
  const turn = (((h % 360) + 360) % 360) / 60
  const chroma = (1 - Math.abs(2 * l - 1)) * s
  const x = chroma * (1 - Math.abs((turn % 2) - 1))
  const [r, g, b] =
    turn < 1
      ? [chroma, x, 0]
      : turn < 2
        ? [x, chroma, 0]
        : turn < 3
          ? [0, chroma, x]
          : turn < 4
            ? [0, x, chroma]
            : turn < 5
              ? [x, 0, chroma]
              : [chroma, 0, x]
  const m = l - chroma / 2
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
}

/** A color as `#RRGGBB`, or undefined when it isn't one this reads. `#rrggbb` comes back as written. */
export const parse = (input: string): string | undefined => {
  const text = input.trim()
  if (/^#[0-9a-f]{6}$/i.test(text)) return text
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text)
  if (short !== null) {
    return `#${short
      .slice(1, 4)
      .map((digit) => `${digit}${digit}`)
      .join("")}`.toUpperCase()
  }
  const rgb = args(text, "rgb")
  if (rgb !== undefined) {
    const channels = rgb.map((token) => amount(token, 255))
    if (channels.some((channel) => channel === undefined)) return undefined
    return `#${channels.map((channel) => hex(channel ?? 0)).join("")}`
  }
  const hsl = args(text, "hsl")
  if (hsl !== undefined) {
    const [h, s, l] = [hue(hsl[0] ?? ""), amount(hsl[1] ?? "", 1), amount(hsl[2] ?? "", 1)]
    if (h === undefined || s === undefined || l === undefined) return undefined
    // Saturation and lightness are percentages; a bare number counts as one too, as CSS's newer syntax has it.
    const share = (value: number, token: string) => Math.max(0, Math.min(1, token.endsWith("%") ? value : value / 100))
    return `#${fromHsl(h, share(s, hsl[1] ?? ""), share(l, hsl[2] ?? ""))
      .map(hex)
      .join("")}`
  }
  return undefined
}

/** A color's red, green and blue, from 0 to 1. */
export const channels = (color: string): readonly [number, number, number] => {
  const value = parse(color) ?? "#000000"
  const at = (offset: number) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255
  return [at(1), at(3), at(5)]
}
