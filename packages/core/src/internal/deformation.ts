import type * as Schema from "effect/Schema"
import type * as Result from "effect/Result"
import type { Bounds, Grid, Point, UV, Call } from "../deform.ts"
import type { Vec3 } from "../space.ts"

export const sheet = Symbol.for("corte/Space/sheet")
export const definition = Symbol.for("corte/Deform/definition")
export interface Registered {
  readonly name: string
  readonly [definition]: Definition
  readonly with: (input: never) => Call
}
export interface Definition<N extends string = string> {
  readonly name: N
  readonly encode: (input: unknown) => Result.Result<Schema.Json, Schema.SchemaError>
  readonly bind: (data: unknown) => Result.Result<(p: Vec3, b: Bounds) => Vec3, Schema.SchemaError>
}

export const interpolate = (g: Grid, { u, v }: UV): Point => {
  const i = Math.max(0, Math.min(g.columns - 1, Math.floor(u * g.columns)))
  const j = Math.max(0, Math.min(g.rows - 1, Math.floor(v * g.rows)))
  const a = j * (g.columns + 1) + i
  const s = u * g.columns - i,
    t = v * g.rows - j
  const p = g.points[s + t <= 1 ? a : a + g.columns + 2],
    q = g.points[a + 1],
    r = g.points[a + g.columns + 1]
  if (!p || !q || !r) throw new RangeError("Missing grid vertex")
  const mix = (axis: keyof Point) =>
    p[axis] * Math.abs(1 - s - t) + q[axis] * Math.min(s, 1 - t) + r[axis] * Math.min(t, 1 - s)
  return { across: mix("across"), down: mix("down"), depth: mix("depth") }
}
