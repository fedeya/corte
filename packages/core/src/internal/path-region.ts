import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Native from "./native.ts"

export type Operation = "union" | "subtract" | "intersect"
export type Join = "round" | "bevel" | "miter"

type Region = (d: string, evenOdd: boolean) => string
type Combine = (left: string, right: string, operation: Operation) => string
type Offset = (d: string, distance: number, join: Join) => string

const decode = Schema.decodeUnknownEffect(
  Schema.Struct({
    pathRegion: Schema.declare((value): value is Region => Predicate.isFunction(value)),
    combinePathRegions: Schema.declare((value): value is Combine => Predicate.isFunction(value)),
    offsetPathRegion: Schema.declare((value): value is Offset => Predicate.isFunction(value)),
  }),
)

export const binding = Effect.runSync(Effect.cached(Native.open.pipe(Effect.flatMap(({ exports }) => decode(exports)))))

// This makes a drawable path node that paints no pixels, including strokes with round caps.
// Its presence inside a mask tells the compositor to apply the mask even when it has zero alpha.
export const empty = "M0 0"
