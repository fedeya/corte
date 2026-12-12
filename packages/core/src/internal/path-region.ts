import * as BunPath from "@effect/platform-bun/BunPath"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scene from "../scene.ts"
import * as Native from "./native.ts"
import type { profile } from "./stroke.ts"

export type Operation = "union" | "subtract" | "intersect"
export type Join = "round" | "bevel" | "miter"

export const membership = Symbol("corte/Path/membership")

export interface Region {
  readonly membership: (points: Float64Array) => Uint8Array
  readonly toSvg: () => string
  readonly combine: (right: Region, operation: Operation) => Region
  readonly offset: (distance: number, join: Join) => Region
}

interface Constructor {
  new (svg: string, evenOdd: boolean): Region
  readonly outline: (d: string, geometry: Scene.StrokeGeometry & ReturnType<typeof profile>) => Region
}

const decode = Schema.decodeUnknownEffect(
  Schema.Struct({
    PathRegion: Schema.declare(
      (value): value is Constructor =>
        Predicate.isFunction(value) && Predicate.hasProperty(value, "outline") && Predicate.isFunction(value.outline),
    ),
  }),
)

// A frame view can resolve its first region before a renderer is open. BunPath supplies the
// host's Node-compatible path service synchronously, including for Windows file URLs.
export const binding = Effect.runSync(
  Effect.cached(
    Native.open.pipe(
      Effect.flatMap(({ exports }) => decode(exports)),
      Effect.provide(BunPath.layer),
    ),
  ),
)
