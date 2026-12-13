import * as Space from "@corte/space/Space"
import * as Schema from "effect/Schema"

type Finish = Required<Pick<Space.Paint<never>, "shader">>
const share = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
const radius = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const params = Schema.Struct({ strength: share, roughness: share, blur: radius })

// Reflected light has already been lit. Composite in linear light, weighting
// by coverage before averaging so a transparent background leaves the base alone.
const finish = `
  let keep = 1.0 - params.strength * reflection.a;
  surface.color *= keep;
  surface.emission = surface.emission * keep + params.strength * reflection.rgb;`

const sharp = Space.shader("corte/Reflector", {
  params,
  inputs: { room: "passColor" },
  surface: `
  let c = sample_room(input.screenUV);
  let reflection = vec4f(c.rgb * c.a, c.a);
  ${finish}`,
})

// Equal-area taps in a disk. Measure both axes in pixels of the actual target.
const soften = `
  var reflection = vec4f(0.0);
  for (var i = 0; i < 24; i++) {
    let angle = f32(i) * 2.39996323;
    let offset = vec2f(cos(angle), sin(angle)) * sqrt((f32(i) + 0.5) / 24.0);
    let c = sample_room(input.screenUV + offset * radius / input.screenSize);
    reflection += vec4f(c.rgb * c.a, c.a) / 24.0;
  }
  ${finish}`

const blurred = Space.shader("corte/BlurredReflector", {
  params,
  inputs: { room: "passColor" },
  surface: `let radius = params.blur;
  ${soften}`,
})

const rough = Space.shader("corte/RoughReflector", {
  params,
  inputs: { room: "passColor", z: "passDepth" },
  surface: `
  let depth = sample_z(input.screenUV);
  let travel = max(0.0, depth.r - input.depth);
  let spread = select(1.0, travel / max(depth.r, 0.0001), depth.a > 0.0);
  let radius = params.blur + params.roughness * spread * min(input.screenSize.x, input.screenSize.y) * 0.04;
  ${soften}`,
})

/**
 * A mirror's finish. The base color and texture show through wherever the view is clear.
 *
 * @category models
 */
export interface Reflector {
  /** Reflection strength from 0 to 1. Defaults to 1. Zero removes the reflection pass. */
  readonly strength?: number | undefined
  /** From 0 to 1. Softens objects more as they get farther from the plane. Defaults to 0. */
  readonly roughness?: number | undefined
  /** Extra blur radius in raster pixels, including at contact. Defaults to 0. */
  readonly blur?: number | undefined
  /** Layers to keep out of the reflection. Their shadows remain in the shared shadow map. */
  readonly exclude?: ReadonlyArray<ReturnType<typeof Space.layer>> | undefined
}

/**
 * Reflect the world in a flat XY plane. The mirror follows the plane, including its
 * groups and copies, at every shutter sample. It replaces the surface shader and
 * keeps the underlying material. Surface mirrors omit one another for a single bounce.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Material } from "corte-video/kit"
 *
 * export const floor = Space.tags.plane
 *   .geometry({ width: 20, height: 20 })
 *   .rotation([-90, 0, 0])
 *   .material({ color: "#182633" })
 *   .material(Material.reflector({ strength: 0.8, roughness: 0.2, blur: 2 }))
 * ```
 *
 * @category constructors
 */
export const reflector = ({ strength = 1, roughness = 0, blur = 0, exclude = [] }: Reflector = {}): Finish => {
  const values = { strength, roughness, blur }
  if (strength === 0 && Schema.is(params)(values)) return { shader: null }
  const mirror = Space.pass("Reflector", { mirror: "surface", exclude })
  if (roughness !== 0) return rough.with(values, { room: mirror.color, z: mirror.depth })
  return (blur === 0 ? sharp : blurred).with(values, { room: mirror.color })
}

const shadow = Space.shader("corte/ShadowCatcher", {
  params: Schema.Struct({ opacity: share, color: Schema.String }),
  composite: { alpha: "blend", wgsl: "pixel = vec4f(params.color, params.opacity * input.shadow);" },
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
 * Show only the shadows falling on this surface. Turn on shadows for the sun,
 * a point light or a spotlight. Ambient light and other lamps soften the darkness of the shadow.
 * This replaces the shader, enables lighting and leaves the mesh's opacity in effect.
 * The surface casts no shadow of its own unless you call `.shadow(true)`.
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
