import * as Animation from "@corte/core/Animation"
import * as Filters from "@corte/core/Filters"
import * as Moment from "@corte/core/Moment"
import type * as Pixels from "@corte/core/Pixels"
import type * as Video from "@corte/core/Video"

// A catalog of how a picture looks, as `Futz` is of what a sound goes through: chalk on a board, a
// line that boils, sepia, a thermal camera. Each is a chain of `Pixels.FilterCall`s, a function of its
// options, for a layer's `filters`, so any of them can be copied out and changed, and two can be
// put in a row: `filters: [Look.chalk(), Look.sepia()]`. A look is only filters: what the layer
// itself needs, such as a low `resolution`, stays on the layer.

/**
 * Film grain: how strong it is, how coarse each clump is, how often it changes, and which pattern.
 *
 * @category models
 */
export interface Grain {
  /** How strong, from 0 to 1: 0.06 by default. */
  readonly amount?: number | undefined
  /**
   * How many of the layer's pixels across each grain is, 2 by default: coarser than 1 px noise so
   * it reads as film rather than digital static and compresses much smaller in H.264. Measured in
   * the layer's pixels, as `Filters.Grain` and `Dither` are (a lower-`resolution` layer scales
   * the grain up with its pixels).
   */
  readonly size?: number | undefined
  /**
   * How many times a second of the film the grain changes: 12 by default (every 2 frames at 24 fps,
   * every 2–3 at 30 fps), at any frame rate and across cuts. For fixed texture on a view that
   * doesn't read `Video.Time`, use `Filters.Grain.with({ amount, size: 2 })` directly.
   */
  readonly perSecond?: number | undefined
  /** Which pattern of grain: layers grained apart take different seeds. */
  readonly seed?: number | undefined
}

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
 * Film grain that is kind to the encoder: coarser clumps (`size` 2 pixels across by default) that
 * change `perSecond` times a second of the film (12 by default, every 2 frames at 24 fps and every
 * 2–3 at 30 fps) rather than every frame, cutting an H.264 file roughly in half compared to
 * per-frame 1 px noise (or to a third at `size: 3`) while still reading as live film. Give it the
 * moment drawn, `h.reads.time`; layers grained apart take different `seed`s, and `amount <= 0`
 * emits no filter so fading grain out keeps incremental frame reuse intact. For fixed paper
 * texture without reading `Video.Time`, use `Filters.Grain.with({ amount: 0.06, size: 2 })`.
 *
 * ```ts
 * import { Video } from "corte-video"
 * import { Look } from "corte-video/kit"
 *
 * export const Stock = Video.view({
 *   name: "Stock",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.layer
 *       .geometry({ width: "fill", height: "fill" })
 *       .style({ fill: "#283040", filters: Look.grain(h.reads.time, { amount: 0.08 }) })
 *       .children(h.label.geometry({ align: "center" }).style({ fontSize: 120, fill: "#F1EFE8" }).children("corte")),
 * })
 * ```
 *
 * @category materials
 */
export const grain = (
  now: Video.Now,
  { amount = 0.06, size = 2, perSecond = 12, seed = 0 }: Grain = {},
): ReadonlyArray<Pixels.FilterCall> => {
  // Keep non-finite params flowing into `GrainParams` (`Schema.Finite`) so invalid inputs fail
  // with `Pixels.SourceError` instead of being silently hashed to a finite seed.
  if (!Number.isFinite(seed) || !Number.isFinite(perSecond)) {
    return [Filters.Grain.with({ amount, size, seed: Number.NaN })]
  }
  if (Number.isFinite(amount) && Number.isFinite(size) && amount <= 0) return []
  const drawing = perSecond <= 0 ? 0 : Math.floor((now.at.flicks * perSecond) / Moment.flicksPerSecond)
  return [Filters.Grain.with({ amount, size, seed: Animation.random(seed, drawing) })]
}

/**
 * Chalk on a board: the layer speckled where the chalk didn't take, its edges ragged. Its grain is
 * `size` of the layer's units across, 1.5 by default, for strokes a few dozen units thick; the same
 * `seed` gives the same specks. Draw the strokes in a pale color over a dark ground, outside the
 * layer, so the specks show the board.
 *
 * ```ts
 * import { Video } from "corte-video"
 * import { Look } from "corte-video/kit"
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
export const chalk = ({ size = 1.5, seed = 0 }: Chalk = {}): ReadonlyArray<Pixels.FilterCall> => [
  Filters.Holes.with({ amount: 0.3, softness: 1, size, detail: 2, seed }),
  Filters.Displace.with({ amount: size * 0.65, size, detail: 2, seed: seed + 0.5 }),
]

/**
 * A hand-drawn line that boils: its edges waver, up to `amount` of the layer's units, 2.5 by
 * default, and are drawn again `perSecond` times a second of the film, 12 by default, as animation
 * on twos at 24 fps is, at any frame rate and across cuts. Give it the moment drawn,
 * `h.reads.time`; layers that boil apart take different seeds.
 *
 * ```ts
 * import { Video } from "corte-video"
 * import { Look } from "corte-video/kit"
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
 *           .style({ stroke: { paint: "#151515", width: 8 } }),
 *       ),
 * })
 * ```
 *
 * @category drawing
 */
export const boil = (
  now: Video.Now,
  { amount = 2.5, perSecond = 12, seed = 0 }: Boil = {},
): ReadonlyArray<Pixels.FilterCall> => {
  // Which drawing of the line the film is at, from its start: counted in whole flicks, so a drawing
  // that starts on a frame starts on it, not a rounding error before.
  const drawing = Math.floor((now.at.flicks * perSecond) / Moment.flicksPerSecond)
  return [Filters.Displace.with({ amount, size: amount * 10, detail: 2, seed: Animation.random(seed, drawing) })]
}

/**
 * An old photograph's browns, from a dark umber to cream, by how light each pixel is.
 *
 * @category color
 */
export const sepia = (): ReadonlyArray<Pixels.FilterCall> => [
  Filters.GradientMap.with({ colors: ["#2B1B12", "#8C6A48", "#C9A27A", "#F4E9D8"] }),
]

/**
 * A thermal camera: the coldest pixels black and purple, the warmer red and orange, the hottest
 * yellow and white, by how light each is.
 *
 * @category color
 */
export const thermal = (): ReadonlyArray<Pixels.FilterCall> => [
  Filters.GradientMap.with({ colors: ["#05030F", "#3B0F70", "#B7307A", "#F7834B", "#FCE97A", "#FFFFFF"] }),
]
