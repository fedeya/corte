import * as Space from "@corte/space/Space"
import * as Schema from "effect/Schema"

const share = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

const shadow = Space.shader("corte/ShadowCatcher", {
  params: Schema.Struct({ opacity: share, color: Schema.String }),
  composite: { alpha: "blend", wgsl: Space.wgsl`pixel = vec4f(params.color, params.opacity * input.shadow);` },
})

/**
 * A shadow over the picture behind the world.
 *
 * @category models
 */
export interface ShadowCatcher {
  /** Scale the shadow from 0 to 1. Defaults to 1. */
  readonly opacity?: number | undefined
  /** An opaque CSS color. Defaults to black. */
  readonly color?: string | undefined
}

/**
 * Show only the shadows falling on this surface. Shadows are on by default for the sun,
 * a point light or a spotlight. Ambient light and other lamps soften the darkness of the shadow.
 * This replaces the shader, enables lighting and leaves the mesh's opacity in effect.
 * The surface casts no shadow of its own unless you call `.shadow(true)`.
 *
 * Elsewhere it's clear, so things set in footage or a photo cast their shadows on it: give the
 * world no `background` and no shown sky, and draw it over the picture, as `h.space` over an
 * `h.video` in one group. It's a `Space.shader` with a `composite` block that writes
 * `pixel = vec4f(color, opacity * input.shadow)` with `alpha: "blend"`: copy it to tint the shadow
 * or keep the surface's own color, with `alpha: "preserve"` to change only its color and keep its
 * depth and the shadows it casts.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Material } from "corte-video/kit"
 *
 * const h = Space.tags
 * export const scene = h.world
 *   .camera({ position: [2, 3, 5], projection: { kind: "perspective", fov: 40 } })
 *   .environment({ light: { direction: [-1, 2, 1], shadow: {} } })
 *   .children(
 *     h.box.position([0, 0.5, 0]),
 *     h.plane.geometry({ width: 10, height: 10 }).rotation([-90, 0, 0])
 *       .material(Material.shadowCatcher({ opacity: 0.6 })),
 *   )
 * ```
 *
 * @category constructors
 */
export const shadowCatcher = ({ opacity = 1, color = "black" }: ShadowCatcher = {}) => ({
  unlit: false,
  ...shadow.with({ opacity, color }),
})
