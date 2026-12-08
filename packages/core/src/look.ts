import * as Scene from "./scene.ts"

// A catalog of how a picture looks, as `Futz` is of what a sound goes through: chalk on a board, a
// line that boils, sepia, a thermal camera, a Game Boy's screen. Each is a chain of
// `Scene.Filter`s, a function of its options, for a layer's `filters`, so any of them can be copied
// out and changed, and two can be put in a row: `[...Look.chalk(), ...Look.sepia()]`.

/**
 * Chalk on a board: the layer speckled where the chalk didn't take, its edges ragged. Its grain is
 * `size` of the layer's units across, 1.5 by default, for strokes a few dozen units thick; the same
 * `seed` gives the same specks. Draw the strokes in a pale color over a dark ground.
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
export const chalk = ({
  size = 1.5,
  seed = 0,
}: { readonly size?: number | undefined; readonly seed?: number | undefined } = {}): ReadonlyArray<Scene.Filter> => [
  Scene.Filter.Holes({ amount: 0.45, softness: 1, size, detail: 2, seed }),
  Scene.Filter.Displace({ amount: size * 1.2, size, detail: 2, seed: seed + 1 }),
]

/**
 * A hand-drawn line that boils: its edges waver by `amount` of the layer's units, 1.5 by default,
 * and are drawn again every `every` frames, 2 by default, as animation on twos is. Give it the
 * frame, `h.reads.time.frame`.
 *
 * @category drawing
 */
export const boil = ({
  frame,
  amount = 1.5,
  every = 2,
}: {
  readonly frame: number
  readonly amount?: number | undefined
  readonly every?: number | undefined
}): ReadonlyArray<Scene.Filter> => [
  Scene.Filter.Displace({ amount, size: amount * 8, detail: 2, seed: Math.floor(frame / Math.max(1, every)) }),
]

/**
 * An old photograph's browns, from a dark umber to cream.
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

/**
 * A Game Boy's screen: four greens, shaded in an ordered pattern. Draw the layer at a low
 * `resolution` with `sampling: "pixelated"` for its big pixels.
 *
 * @category screens
 */
export const gameBoy = (): ReadonlyArray<Scene.Filter> => [
  Scene.Filter.Dither({ palette: ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"], pattern: "bayer4" }),
]
