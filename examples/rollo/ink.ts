import type { Video } from "corte"
import { color } from "./look.ts"

// The pen and the hose. A 1928 cartoon was inked with one pen at one size on every drawing, so a
// line is as thick on the screen in a close-up as in a long shot: every drawing here takes `px`,
// how many pixels of the screen one of its units is, and inks its lines that many times thinner.

export type Point = readonly [number, number]

/** An ink line `width` pixels wide on the screen, for a drawing at `px` pixels a unit. */
export const pen = (px: number, width = 3.4, ink: string = color.ink) =>
  ({ color: ink, width: width / px, cap: "round", join: "round" }) as const

/**
 * A rubber-hose limb from `from` to `to`, bowed out by `bow` (a share of its length, to the
 * left of its direction when positive), as thick as a body part: it scales with the drawing.
 */
export const Hose = (h: Video.H, from: Point, to: Point, bow: number, width: number, ink: string = color.ink) => {
  const [fx, fy] = from
  const [tx, ty] = to
  const dx = tx - fx
  const dy = ty - fy
  const cx = (fx + tx) / 2 - dy * bow
  const cy = (fy + ty) / 2 + dx * bow
  return h.path
    .geometry({ d: `M ${fx} ${fy} Q ${cx} ${cy} ${tx} ${ty}` })
    .style({ stroke: { color: ink, width, cap: "round", join: "round" } })
}
