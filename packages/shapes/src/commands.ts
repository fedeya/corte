import * as Schema from "effect/Schema"

export const Point = Schema.Struct({ _tag: Schema.optionalKey(Schema.Never), x: Schema.Finite, y: Schema.Finite })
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

export type Command = typeof numeric.command.Type
export type Commands = typeof numeric.commands.Type

// Layout owns the meaning of a reference. Numeric commands need no resolver.
type Steps<R> = ReturnType<typeof make<Schema.Schema<typeof Point.Type | R>>>["commands"]["Type"]
type Resolve<R> = (ref: R) => typeof Point.Type | undefined

const numericPoint = <R extends object>(value: typeof Point.Type | R): value is typeof Point.Type =>
  "x" in value && typeof value.x === "number" && "y" in value && typeof value.y === "number"

export function write(commands: Commands): string
export function write<R extends object>(commands: Steps<R>, resolve: Resolve<R>): string | undefined
export function write<R extends object>(commands: Steps<R>, resolve?: Resolve<R>): string | undefined {
  const parts: Array<string | number> = []
  let complete = true
  for (const command of commands) {
    for (const value of command) {
      if (typeof value !== "object") {
        parts.push(value)
        continue
      }
      const point = numericPoint(value) ? value : resolve?.(value)
      // Visit every reference so layout can report all missing targets in one pass.
      if (point === undefined) complete = false
      else parts.push(point.x, point.y)
    }
  }
  return complete ? parts.join(" ") : undefined
}

export abstract class Drawing {
  readonly #svg: string

  protected constructor(svg: string) {
    this.#svg = svg
  }

  static is(path: unknown): path is Drawing {
    return typeof path === "object" && path !== null && #svg in path
  }

  static svg(path: Drawing): string {
    return path.#svg
  }
}
