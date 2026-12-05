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

/** Which way a hose goes where it ends, in degrees: 0 up, 90 right. */
export const hoseEnd = (from: Point, to: Point, bow: number) => {
  const [fx, fy] = from
  const [tx, ty] = to
  const cx = (fx + tx) / 2 - (ty - fy) * bow
  const cy = (fy + ty) / 2 + (tx - fx) * bow
  return (Math.atan2(tx - cx, -(ty - cy)) * 180) / Math.PI
}

/** A pie-cut eye's pupil: a tall black oval with a wedge out of its top, looking along `look`. */
export const Pupil = (h: Video.H, cx: number, cy: number, rx: number, ry: number) =>
  h.group(
    h.ellipse.geometry({ cx, cy, rx, ry }).style({ fill: color.ink }),
    h.path
      .geometry({
        d: `M ${cx + rx * 0.1} ${cy - ry * 0.1} L ${cx + rx * 0.45} ${cy - ry} L ${cx + rx * 1.05} ${cy - ry * 0.55} Z`,
      })
      .style({ fill: color.paper }),
  )

/** A white cartoon glove, its back to us, at (`x`, `y`): a puffy palm, three stitches, a cuff. */
export const Glove = (h: Video.H, px: number, x: number, y: number, turn = 0, size = 1) =>
  h.group
    .translateBy({ x, y })
    .transform({ rotation: turn, scale: size })
    .children(
      h.path
        .geometry({ d: "M -14 12 L -18 28 Q 0 36 18 28 L 14 12 Z" })
        .style({ fill: color.paper, stroke: pen(px * size, 3) }),
      h.path
        .geometry({
          d: "M -22 8 C -32 -8 -24 -30 -10 -30 C -8 -40 8 -40 10 -30 C 24 -32 32 -10 22 8 C 14 17 -14 17 -22 8 Z",
        })
        .style({ fill: color.paper, stroke: pen(px * size, 3) }),
      h.path.geometry({ d: "M -8 -16 L -6 0 M 0 -18 L 0 0 M 8 -16 L 6 0" }).style({ stroke: pen(px * size, 2) }),
    )

/** A big round cartoon shoe at a foot, its toe toward `side`. */
export const Shoe = (h: Video.H, px: number, x: number, y: number, side: -1 | 1, fill: string, size = 1) =>
  h.group
    .translateBy({ x, y })
    .transform({ scale: size })
    .children(
      h.path
        .geometry({
          d: `M ${-side * 62} -6 C ${-side * 70} -50 ${side * 10} -66 ${side * 56} -44 C ${side * 96} -26 ${side * 92} 12 ${side * 54} 16 L ${-side * 44} 16 C ${-side * 66} 14 ${-side * 68} 4 ${-side * 62} -6 Z`,
        })
        .style({ fill, stroke: pen(px * size, 3.4) }),
      h.ellipse
        .geometry({ cx: side * 40, cy: -30, rx: 16, ry: 7 })
        .style({ fill: fill === color.ink ? color.paper : color.light, opacity: 0.9 }),
    )
