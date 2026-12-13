import * as Schema from "effect/Schema"
import type * as Scene from "../scene.ts"

export const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
const Radius = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const ArcFlag = Schema.Literals([0, 1])

// The only difference between a measurable path and a linked one is where its points come from.
export const make = <P extends Schema.Constraint>(point: P) => {
  const move = Schema.Tuple([Schema.Literal("M"), point])
  const cubic = Schema.Tuple([Schema.Literal("C"), point, point, point])
  const command = Schema.Union([
    move,
    Schema.Tuple([Schema.Literal("L"), point]),
    Schema.Tuple([Schema.Literal("Q"), point, point]),
    cubic,
    Schema.Tuple([Schema.Literal("A"), Radius, Radius, Schema.Finite, ArcFlag, ArcFlag, point]),
    Schema.Tuple([Schema.Literal("Z")]),
  ])
  return { command, commands: Schema.TupleWithRest(Schema.Tuple([move]), [command]), cubic }
}

export const numeric = make(Point)

type Resolve = (ref: Scene.AnchorRef) => typeof Point.Type | undefined

export function write(commands: typeof numeric.commands.Type): string
export function write(commands: Scene.LinkedPath["commands"], resolve: Resolve): string | undefined
export function write(commands: Scene.LinkedPath["commands"], resolve?: Resolve): string | undefined {
  const parts: Array<string | number> = []
  let complete = true
  for (const command of commands) {
    for (const value of command) {
      if (typeof value !== "object") {
        parts.push(value)
        continue
      }
      const point = "x" in value ? value : resolve?.(value)
      // Visit every reference so layout can report all missing targets in one pass.
      if (point === undefined) complete = false
      else parts.push(point.x, point.y)
    }
  }
  return complete ? parts.join(" ") : undefined
}
