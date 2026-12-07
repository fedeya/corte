import * as Scene from "@corte/core/Scene"
import type * as Focus from "./focus.ts"

// `corte frame --grid`: the frame's own coordinates drawn over the picture, a line every round
// number of pixels with its number beside it, so a thing placed by numbers lands near on the first
// try. Over a `--focus` crop the lines and numbers are still the frame's, closer together. The
// numbers are drawn as strokes, not set in a font, so the grid needs none of the film's.

/** The longest a side of the shown area is cut into, at most. */
const cells = 16

/** The height of a number's digits, in the picture's pixels. */
const digitHeight = 10

// A digit as the segments of a seven-segment display, each from one corner to another of a box 2
// wide and 2 tall: the top, the right side's halves, the bottom, the left side's, and the middle;
// and a one's stroke, down the middle, so it doesn't read as a gap before the next digit.
const segments = {
  i: [0.5, 0, 0.5, 2],
  a: [0, 0, 1, 0],
  b: [1, 0, 1, 1],
  c: [1, 1, 1, 2],
  d: [0, 2, 1, 2],
  e: [0, 1, 0, 2],
  f: [0, 0, 0, 1],
  g: [0, 1, 1, 1],
} as const
type Segment = keyof typeof segments

const digits = new Map<string, ReadonlyArray<Segment>>([
  ["0", ["a", "b", "c", "d", "e", "f"]],
  ["1", ["i"]],
  ["2", ["a", "b", "g", "e", "d"]],
  ["3", ["a", "b", "g", "c", "d"]],
  ["4", ["f", "g", "b", "c"]],
  ["5", ["a", "f", "g", "c", "d"]],
  ["6", ["a", "f", "g", "e", "c", "d"]],
  ["7", ["a", "b", "c"]],
  ["8", ["a", "b", "c", "d", "e", "f", "g"]],
  ["9", ["a", "b", "c", "d", "f", "g"]],
  ["-", ["g"]],
])

/** A digit's width and the gap after it, in the picture's pixels. */
const digitWidth = (digitHeight * 4) / 6
const digitGap = digitHeight / 3

/** How wide a number is drawn. */
const numberWidth = (text: string) => text.length * (digitWidth + digitGap) - digitGap

/** A number drawn as strokes, its top-left corner at (x, y). */
const numberPath = (text: string, x: number, y: number): string =>
  // A number's characters are digits and a minus, one code unit each.
  text
    .split("")
    .flatMap((character, index) => {
      const left = x + index * (digitWidth + digitGap)
      return (digits.get(character) ?? []).map((name) => {
        const [x1, y1, x2, y2] = segments[name]
        const at = (across: number, down: number) =>
          `${round(left + across * digitWidth)} ${round(y + (down * digitHeight) / 2)}`
        return `M${at(x1, y1)}L${at(x2, y2)}`
      })
    })
    .join("")

const round = (value: number) => Math.round(value * 100) / 100

/**
 * The step between lines, in the frame's pixels: a round number (1, 2 or 5 times a power of ten)
 * that cuts the longer side into at most 16, and leaves room for the widest number between two lines.
 */
export const stepFor = (area: Focus.Box, scale: number): number => {
  const span = Math.max(area.right - area.left, area.bottom - area.top)
  const widest = Math.max(numberWidth(String(Math.round(area.right))), numberWidth(String(Math.round(area.bottom))))
  const least = Math.max(span / cells, (widest + 12) / scale, 1)
  const power = 10 ** Math.floor(Math.log10(least))
  return [1, 2, 5, 10].map((factor) => factor * power).find((step) => step >= least) ?? 10 * power
}

/** The multiples of `step` from `from` to `to`, both included. */
const multiples = (from: number, to: number, step: number) =>
  Array.from(
    { length: Math.max(0, Math.floor(to / step) - Math.ceil(from / step) + 1) },
    (_, index) => (Math.ceil(from / step) + index) * step,
  )

/**
 * The picture with the frame's coordinates over it: `area` is the part of the frame it shows, in
 * the frame's pixels, drawn `scale` times its size. Each line has its number at the picture's top
 * or left edge. The lines and numbers are light with a dark edge, to read on light and dark alike.
 */
export const over = (picture: Scene.Frame, area: Focus.Box, scale: number) => {
  const step = stepFor(area, scale)
  const xs = multiples(area.left, area.right, step)
  const ys = multiples(area.top, area.bottom, step)
  const across = (x: number) => round((x - area.left) * scale)
  const down = (y: number) => round((y - area.top) * scale)
  const lines = [
    ...xs.map((x) => `M${across(x)} 0V${picture.height}`),
    ...ys.map((y) => `M0 ${down(y)}H${picture.width}`),
  ].join("")
  const margin = 3
  // The top edge's numbers take its band: a line in it is left unnumbered at the left edge. A number
  // that would run off the picture is left out, not cut.
  const band = digitHeight + 2 * margin
  const numbers = [
    ...xs
      .filter((x) => across(x) + margin + numberWidth(String(x)) <= picture.width)
      .map((x) => numberPath(String(x), across(x) + margin, margin)),
    ...ys
      .filter((y) => down(y) >= band && down(y) + margin + digitHeight <= picture.height)
      .map((y) => numberPath(String(y), margin, down(y) + margin)),
  ].join("")
  const drawn = (d: string, width: number, halo: number) =>
    d === ""
      ? []
      : [
          Scene.Path({
            at: { x: 0, y: 0 },
            d,
            stroke: { color: "#000000", width: halo, opacity: 0.55, join: "round" },
          }),
          Scene.Path({ at: { x: 0, y: 0 }, d, stroke: { color: "#7FF6FF", width, join: "round", cap: "round" } }),
        ]
  const { width, height } = picture
  return {
    step,
    picture: Scene.Frame({
      width,
      height,
      root: Scene.Group({
        children: [
          // The picture laid out at its size, as it is alone, then the grid over it.
          Scene.Group({
            at: { x: 0, y: 0 },
            width,
            height,
            layout: { direction: "overlap", fit: "expand" },
            children: [picture.root],
          }),
          Scene.Group({
            at: { x: 0, y: 0 },
            width,
            height,
            layout: { direction: "overlap" },
            children: [...drawn(lines, 1, 3), ...drawn(numbers, 1.5, 4)],
          }),
        ],
      }),
    }),
  }
}
