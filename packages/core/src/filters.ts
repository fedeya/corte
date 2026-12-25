import * as Native from "./pixels/filters.ts"

/**
 * Draws the layer with at least two opaque colors, ordered by their brightness. A pixel
 * already in the palette keeps its color. Shades in between mix the two surrounding colors
 * in proportion to their brightness, and shades outside the range take the nearest end.
 * `pattern` is `bayer2`, `bayer4` (the default) or `bayer8`, grids that hold still from frame
 * to frame. For solid pixel art, `pattern: "none"` picks the nearest shade by brightness.
 * Each pixel becomes opaque or clear. `bias` shifts brightness before matching, from -1
 * (all dark) to 1 (all light), with 0 the default.
 *
 * @category filters
 */
export const Dither = Native.Dither.filter

/**
 * Adds film grain over the layer's colors, `amount` from 0 to 1, anchored to the layer's pixel
 * grid and the same for the same `seed`. `size` is how many of the layer's pixels across each
 * grain is, 2 by default (classic 35 mm film grain at 1080p; pass `1` for raw 1 px static or
 * `3`–`4` for coarser 16 mm stock). Give `seed` a new value every 2–3 frames — or use
 * `Look.grain(h.reads.time)` — instead of every frame when file size matters, since per-frame
 * noise inflates MP4 bitrate sharply.
 *
 * @category filters
 */
export const Grain = Native.Grain.filter

/**
 * Keeps `levels` even steps of each of red, green and blue, from 2 to 256: banded, poster colors.
 *
 * @category filters
 */
export const Posterize = Native.Posterize.filter

/**
 * Maps brightness to at least two opaque colors in `colors`. The darkest pixels take
 * the first color and the lightest take the last. Use two for a duotone, brown to
 * cream for sepia or a ramp of heat for a thermal camera.
 *
 * @category filters
 */
export const GradientMap = Native.GradientMap.filter

/**
 * Moves each pixel of the layer by a smooth noise, up to `amount` of the layer's units and most
 * by a fraction of it, so its edges waver: a line that boils, air over hot asphalt, a picture
 * under water, the grain of chalk. The noise's waves are `size` units across, with `detail` finer
 * layers of them, from 1 to 6; it's laid on the layer, so it moves and scales with it. An
 * animated `offset` makes its waves flow, as heat rises; a new `seed` is another noise, so
 * changing it a few times a second makes a line boil, as `Look.boil` does.
 *
 * @also turbulent displace, heat haze, distortion
 * @category filters
 */
export const Displace = Native.Displace.filter

/**
 * Clears the layer in holes where a smooth noise falls low, `amount` of it from 0, none, to 1,
 * all of it: the specks chalk leaves on a board, a worn stamp, rust; animated from 0 to 1, the
 * layer crumbles away. A hole's edge fades across `softness`, from 0, hard, to 1, and the share
 * cleared stays `amount` at any softness. The noise is as `Displace`'s, its waves `size` of the
 * layer's units across, with `detail`, `seed` and `offset`.
 *
 * @category filters
 */
export const Holes = Native.Holes.filter
