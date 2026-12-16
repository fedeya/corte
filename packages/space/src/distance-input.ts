import type { Uniform } from "@corte/core/Pixels"
import { Camera } from "@corte/core/Space"
import type { Now } from "@corte/core/Video"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Result from "effect/Result"
import { affine } from "./engine/math.ts"
import { BakedField } from "./query/distance.ts"
import type { Placement } from "./world.ts"
import { distanceKeys } from "./wgsl.ts"

const rigid = Schema.Struct({
  position: Schema.optionalKey(Camera.fields.position),
  rotation: Schema.optionalKey(Camera.fields.position),
})
type Rigid = typeof rigid.Type & { readonly [K in Exclude<keyof Placement, keyof typeof rigid.Type>]?: never }
const poseOf = Schema.decodeUnknownResult(rigid, { onExcessProperty: "error" })
const moving = Schema.declare((value: unknown): value is (now: Now) => Rigid => Predicate.isFunction(value))
const binding = Schema.Struct({
  field: BakedField,
  placement: Schema.optionalKey(
    Schema.Union([Schema.declare((value: unknown): value is Rigid => Result.isSuccess(poseOf(value))), moving]),
  ),
})

/**
 * What a simulation gives a `Space.input.distance`. Bake the field once in local
 * coordinates. Its optional placement moves it into the world with position
 * and rotation (degrees) each step. Bake scale and deformation into the parts.
 * @category models
 */
export type DistanceBinding = typeof binding.Type

export const readDistance = Schema.decodeUnknownResult(binding, { onExcessProperty: "error" })

// One affine matrix per step, packed by rows, followed by the extent of the
// corner samples and their spacing. The field itself stays in the grid binding.
export const distanceParams = (key: string): ReadonlyArray<readonly [string, string]> => {
  const { transform, low, high } = distanceKeys(key)
  return [
    [transform, "mat3x4f"],
    [low, "vec4f"],
    [high, "vec3f"],
  ]
}

export const distanceValues = (
  key: string,
  { field, placement }: DistanceBinding,
  now: Now | undefined,
  fail: (message: string) => never,
) => {
  const pose = poseOf(typeof placement === "function" && now !== undefined ? placement(now) : (placement ?? {}))
  if (Result.isFailure(pose)) return fail(`${key}.placement: give only position and rotation. ${pose.failure.message}`)
  const m = affine(pose.success)
  if (!m.every((n) => Number.isFinite(Math.fround(n)))) return fail(`${key}.placement needs finite GPU coordinates`)
  const row = (i: number): readonly [number, number, number, number] => [
    m[i] ?? 0,
    m[i + 1] ?? 0,
    m[i + 2] ?? 0,
    m[i + 3] ?? 0,
  ]
  const { transform, low, high } = distanceKeys(key)
  return {
    [transform]: [row(0), row(4), row(8)],
    [low]: [...field.low, field.cellSize],
    [high]: field.high,
  } satisfies Record<string, Uniform>
}
