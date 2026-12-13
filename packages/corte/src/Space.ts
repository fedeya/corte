import { vocabulary } from "@corte/core/internal/space-view"
import { build } from "@corte/geometry/internal/build"

export * from "@corte/core/Space"
export * from "@corte/geometry/Space"

const spatial = vocabulary(build)

/**
 * Spatial builders for static parts and helpers outside a view. They take the same
 * resources as the builders on `h` inside a spatial view.
 *
 * @category views
 */
export const tags = spatial.tags

/**
 * A spatial component that draws a part or a world. Draw a world with `h.space` in a video view.
 * Pass meshes, textures, fields and panoramas directly where the tree uses them.
 *
 * ```ts
 * import { GoogleFonts, Space, Video } from "corte-video"
 * import { Schema } from "effect"
 *
 * const face = GoogleFonts.Bungee()
 * const Sign = Space.view({
 *   name: "Sign",
 *   props: Schema.Struct({ title: Schema.String }),
 *   view: h => h.world.camera({ position: [0, 0, 8], projection: { kind: "perspective", fov: 42 } }).children(
 *     h.text.geometry({ font: face, depth: 0.2 }).material({ color: "gold" }).children(h.props.title),
 *     h.box.geometry({ width: 5, height: 0.2 }).position([0, -0.2, 0]),
 *   ),
 * })
 * export const Shot = Video.view({
 *   name: "Shot",
 *   view: h => h.space(Sign(h, { props: { title: "OPEN" } })),
 * })
 * ```
 *
 * @category views
 */
export const view = spatial.view
