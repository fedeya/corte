import * as Animation from "./animation.ts"
import type { Now } from "./effect-ui/shared.ts"
import * as Moment from "./moment.ts"
import * as Scene from "./scene.ts"

// A catalog of how a picture looks, as `Futz` is of what a sound goes through: chalk on a board, a
// line that boils, sepia, a thermal camera. Each is a chain of `Scene.Filter`s, a function of its
// options, for a layer's `filters`, so any of them can be copied out and changed, and two can be
// put in a row: `filters: [Look.chalk(), Look.sepia()]`. A look is only filters: what the layer
// itself needs, such as a low `resolution`, stays on the layer.

/**
 * Chalk's grain: how far across it is, in the layer's units, and which of its patterns.
 *
 * @category models
 */
export interface Chalk {
  /** How far across the grain is, in the layer's units: 1.5 by default, for strokes a few dozen units thick. */
  readonly size?: number | undefined
  /** Which pattern of specks: the same seed gives the same specks. */
  readonly seed?: number | undefined
}

/**
 * How a line boils: how far its edges waver, how often it's drawn again, and which of its patterns.
 *
 * @category models
 */
export interface Boil {
  /** How far its edges waver at most, in the layer's units: 2.5 by default. */
  readonly amount?: number | undefined
  /** How many times a second of the film it's drawn again: 12 by default, animation on twos at 24 fps. */
  readonly perSecond?: number | undefined
  /** Which pattern of wavering: layers that boil apart take different seeds. */
  readonly seed?: number | undefined
}

/**
 * Chalk on a board: the layer speckled where the chalk didn't take, its edges ragged. Its grain is
 * `size` of the layer's units across, 1.5 by default, for strokes a few dozen units thick; the same
 * `seed` gives the same specks. Draw the strokes in a pale color over a dark ground, outside the
 * layer, so the specks show the board.
 *
 * ```ts
 * import { Look, Video } from "corte-video"
 *
 * export const Board = Video.view({
 *   name: "Board",
 *   view: (h) =>
 *     h.group
 *       .geometry({ width: "fill", height: "fill" })
 *       .style({ fill: "#262927" })
 *       .children(
 *         h.layer
 *           .geometry({ align: "center" })
 *           .style({ filters: Look.chalk() })
 *           .children(h.label.style({ fontSize: 140, fill: "#F1EFE8" }).children("corte")),
 *       ),
 * })
 * ```
 *
 * @category materials
 */
export const chalk = ({ size = 1.5, seed = 0 }: Chalk = {}): ReadonlyArray<Scene.Filter> => [
  Scene.Filter.Holes({ amount: 0.3, softness: 1, size, detail: 2, seed }),
  Scene.Filter.Displace({ amount: size * 0.65, size, detail: 2, seed: seed + 0.5 }),
]

/**
 * A hand-drawn line that boils: its edges waver, up to `amount` of the layer's units, 2.5 by
 * default, and are drawn again `perSecond` times a second of the film, 12 by default, as animation
 * on twos at 24 fps is, at any frame rate and across cuts. Give it the moment drawn,
 * `h.reads.time`; layers that boil apart take different seeds.
 *
 * ```ts
 * import { Look, Video } from "corte-video"
 *
 * export const Sketch = Video.view({
 *   name: "Sketch",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.layer
 *       .geometry({ width: "fill", height: "fill" })
 *       .style({ filters: Look.boil(h.reads.time, { seed: 2 }) })
 *       .children(
 *         h.ellipse
 *           .geometry({ align: "center", width: 300, height: 300 })
 *           .style({ stroke: { color: "#151515", width: 8 } }),
 *       ),
 * })
 * ```
 *
 * @category drawing
 */
export const boil = (now: Now, { amount = 2.5, perSecond = 12, seed = 0 }: Boil = {}): ReadonlyArray<Scene.Filter> => {
  // Which drawing of the line the film is at, from its start: counted in whole flicks, so a drawing
  // that starts on a frame starts on it, not a rounding error before.
  const drawing = Math.floor((now.at.flicks * perSecond) / Moment.flicksPerSecond)
  return [Scene.Filter.Displace({ amount, size: amount * 10, detail: 2, seed: Animation.random(seed, drawing) })]
}

/**
 * An old photograph's browns, from a dark umber to cream, by how light each pixel is.
 *
 * @category color
 */
export const sepia = (): ReadonlyArray<Scene.Filter> => [
  Scene.Filter.GradientMap({ colors: ["#2B1B12", "#8C6A48", "#C9A27A", "#F4E9D8"] }),
]

/**
 * A thermal camera: the coldest pixels black and purple, the warmer red and orange, the hottest
 * yellow and white, by how light each is.
 *
 * @category color
 */
export const thermal = (): ReadonlyArray<Scene.Filter> => [
  Scene.Filter.GradientMap({ colors: ["#05030F", "#3B0F70", "#B7307A", "#F7834B", "#FCE97A", "#FFFFFF"] }),
]
