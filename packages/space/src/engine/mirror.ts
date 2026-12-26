import { InvalidPartError } from "@corte/core/Space"
import type { Definition } from "@corte/core/internal/space-engine"
import type { Reflections } from "../world.ts"
import type { Call } from "./pass.ts"

const program = (name: string, edit: string, depth = false): Definition => ({
  name,
  params: [
    ["strength", "f32"],
    ["roughness", "f32"],
    ["blur", "f32"],
  ],
  inputs: [],
  camera: depth
    ? [
        ["room", "passColor"],
        ["z", "passDepth"],
      ]
    : [["room", "passColor"]],
  // A capture sees the base of a mirror. Its six faces cannot reuse the main
  // camera's reflected image. Only cube faces have a nonnegative hidden range.
  composite: {
    alpha: "preserve",
    wgsl: `if (frame.capture_hidden.x >= 0.0) { return original; }
  ${edit}`,
  },
})

// Reflected light has already been lit. Composite in linear light, weighting
// by coverage before averaging so a transparent background leaves the base alone.
const finish = `
  let keep = 1.0 - params.strength * reflection.a;
  pixel = pixel * keep + params.strength * reflection.rgb;`

const sharp = program(
  "corte/Reflector",
  `
  let c = sample_room(input.screenUV);
  let reflection = vec4f(c.rgb * c.a, c.a);
  ${finish}`,
)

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

const blurred = program(
  "corte/BlurredReflector",
  `let radius = params.blur;
  ${soften}`,
)

const rough = program(
  "corte/RoughReflector",
  `
  let depth = sample_z(input.screenUV);
  let travel = max(0.0, depth.r - input.depth);
  let spread = select(1.0, travel / max(depth.r, 0.0001), depth.a > 0.0);
  let radius = params.blur + params.roughness * spread * min(input.screenSize.x, input.screenSize.y) * 0.04;
  ${soften}`,
  true,
)

// Resolve only the nearest reflection declaration. Mirrors are ordinary surface-pass
// readers, so inspection, rendering and camera ordering see the very same dependencies.
export const mirrorProgram = (value: Reflections | undefined) => {
  if (value === "mirror") return sharp
  if (typeof value !== "object" || value.strength === 0) return undefined
  return value.roughness ? rough : value.blur ? blurred : sharp
}

export const mirrorSettings = (value: Reflections | undefined) => {
  if (value !== "mirror" && typeof value !== "object") return undefined
  const { strength = 1, roughness = 0, blur = 0, exclude = [] } = value === "mirror" ? {} : value
  return { strength, roughness, blur, excluded: exclude.map((layer) => layer.name) }
}

// Mirror strength controls the reflected overlay. The lighting underneath stays
// the same as the mirror fades, including any surrounding group capture.
export const localLighting = (value: Reflections | undefined, parent: boolean) =>
  value === "surroundings" || (value !== "sky" && value !== "planar" && parent)

// Named surfaces on one mesh share one capture. A group only needs a capture
// when some visible surface uses its lighting instead of overriding it.
export const reflectionSource = (mesh: Reflections | undefined, named: Reflections | undefined, lighting: boolean) => {
  if (!localLighting(named, lighting)) return "sky"
  return !lighting || mesh === "surroundings" ? "mesh" : "group"
}

// Keep a film's shader and all its inputs. The extra pair belongs to the
// renderer, outside the namespace a film can declare for shader inputs.
const planarName = (name?: string) => (name === undefined ? "corte/Planar" : "corte/Planar/" + name)
const channels = [
  ["_reflectionColor", "passColor"],
  ["_reflectionDepth", "passDepth"],
] as const
export const planarProgram = (base?: Definition): Definition => ({
  ...base,
  name: planarName(base?.name),
  params: [...(base?.params ?? []), ["_reflectionPlane", "vec4f"]],
  inputs: base?.inputs ?? [],
  camera: [...(base?.camera ?? []), ...channels],
  surface: base?.surface ?? "",
})

export const planarCall = (base: Call | null | undefined): Call => {
  const pass = { name: "corte/Planar", mirror: "surface" as const, exclude: [] }
  return {
    ...base,
    name: planarName(base?.name),
    params: { ...base?.params, _reflectionPlane: [0, 0, 0, 0] },
    maxDisplacement: base?.maxDisplacement ?? 0,
    roles: { ...base?.roles, ...Object.fromEntries(channels) },
    camera: { ...base?.camera, _reflectionColor: pass.name + ".color", _reflectionDepth: pass.name + ".depth" },
    passes: {
      ...base?.passes,
      _reflectionColor: { pass, channel: "color" },
      _reflectionDepth: { pass, channel: "depth" },
    },
  }
}

export const mirrorCall = (value: Reflections | undefined, custom: Call | null | undefined, at: string) => {
  const definition = mirrorProgram(value)
  if (!definition) return custom
  const settings = mirrorSettings(value)
  if (!settings) return custom
  const { strength, roughness, blur, excluded } = settings
  if (custom) {
    throw new InvalidPartError({
      field: "shader",
      at,
      named: "mirror",
      issue:
        'A mirror and a custom shader both set the surface finish. Use Space.pass with mirror: "surface" in your shader, or remove the shader.',
    })
  }
  const pass = { name: "corte/Mirror", mirror: "surface" as const, exclude: excluded }
  const room = { pass, channel: "color" as const }
  const shader: Call = {
    name: definition.name,
    roles: Object.fromEntries(definition.camera),
    params: { strength, roughness, blur },
    maxDisplacement: 0,
    camera:
      definition === rough ? { room: "corte/Mirror.color", z: "corte/Mirror.depth" } : { room: "corte/Mirror.color" },
    passes: definition === rough ? { room, z: { pass, channel: "depth" } } : { room },
  }
  return shader
}
