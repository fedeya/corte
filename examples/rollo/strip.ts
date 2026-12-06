import type { Video } from "corte"
import { color, type Format } from "./look.ts"

// The print as a thing Clac can get its gloves on: the black line between two frames and the tape
// of a bad splice, for the cut that takes the director out of the picture.

/** The black between two frames of the print, in pixels of a frame. */
export const frameLine = 64

/** The picture's own rectangle, to clip a scene that draws past its edges. */
const inside = (f: Format) => `M 0 0 L ${f.width} 0 L ${f.width} ${f.height} L 0 ${f.height} Z`

/** A scene kept inside its frame. */
export const Framed = (h: Video.H, f: Format, scene: Video.Content) => h.group.clip({ d: inside(f) }).children(scene)

/** A splice's tape across the frame line at `y`: a strip of cloudy cellophane with a torn edge. */
export const Tape = (h: Video.H, f: Format, y: number) =>
  h.group(
    h.rect.geometry({ x: -20, y: y - 46, width: f.width + 40, height: 92 }).style({ fill: color.light, opacity: 0.4 }),
    h.path
      .geometry({
        d: `M -20 ${y - 46} ${Array.from({ length: 24 }, (_, index) => `L ${(index + 1) * (f.width / 23)} ${y - 46 + (index % 2 === 0 ? 7 : -3)}`).join(" ")}`,
      })
      .style({ stroke: { color: color.paper, width: 3, opacity: 0.7 } }),
  )

/**
 * The picture slipping in the gate, as a bad splice makes it: `before` slides up and off by `slide`
 * (0 to 1) of a frame, and `after` comes up under it, the frame line between them taped.
 */
export const Roll = (h: Video.H, f: Format, slide: number, before: Video.Content, after: Video.Content) => {
  const pitch = f.height + frameLine
  const y = -slide * pitch
  return h.group(
    h.rect.geometry({ x: -20, y: -20, width: f.width + 40, height: f.height + 40 }).style({ fill: "#050505" }),
    h.group.translateBy({ x: 0, y }).children(Framed(h, f, before)),
    h.group.translateBy({ x: 0, y: y + pitch }).children(Framed(h, f, after)),
    Tape(h, f, y + f.height + frameLine / 2),
  )
}
