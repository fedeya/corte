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
 * Its `slots` take what its caller gives it. A slot placed among the view's parts takes meshes,
 * lights and groups. A slot sized with `Video.texture` takes a video drawing, for the view's
 * surfaces to show, and the call's types follow which it is. They read it from the slot itself,
 * alone or in a list: a slot inside another element of the drawing isn't seen, and the wrong kind
 * there fails when the frame is drawn. A slot is placed once, so make one
 * drawing of it and paint every surface that shows it: it's drawn once, by the view where it's
 * written, the surfaces of the parts that view gives to other views' slots included. Under a
 * shutter, a world is drawn at each sample's moment, what its surfaces show included.
 *
 * ```ts
 * import { Space, Video } from "corte-video"
 *
 * const Television = Space.view({
 *   name: "Television",
 *   slots: ["program"],
 *   view: h => {
 *     const program = Video.texture({ width: 640, height: 360 }, h.slots.program)
 *     return h.world.camera({ position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } }).children(
 *       h.box.geometry({ width: 3.4, height: 2, depth: 0.3 }).material({ color: "#222222" }),
 *       h.plane.geometry({ width: 3.2, height: 1.8 }).position([0, 0, 0.16]).material({ texture: program, unlit: true }),
 *     )
 *   },
 * })
 * export const Evening = Video.view({
 *   name: "Evening",
 *   view: h => h.space(Television(h, { slots: { program: h.label.children("ON AIR") } })),
 * })
 * ```
 *
 * @category views
 */
export const view = spatial.view
