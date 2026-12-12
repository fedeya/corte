import * as BunPath from "@effect/platform-bun/BunPath"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Native from "./native.ts"
import * as SvgPath from "./path-data.ts"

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

// This makes a drawable path node that paints no pixels, including strokes with round caps.
// Its presence inside a mask tells the compositor to apply the mask even when it has zero alpha.
export const empty = "M0 0"

/** Work near the artwork's origin before Skia narrows coordinates to floats. */
export const inLocalSpace = (d: string, compute: (first: string, local: (d: string) => string) => string): string => {
  const move = SvgPath.read(d)?.segments[0]
  const x = move?.[0] === "M" || move?.[0] === "m" ? move[1] : 0
  const y = move?.[0] === "M" || move?.[0] === "m" ? move[2] : 0
  const translate = (data: string, moveX: number, moveY: number) =>
    SvgPath.mapped(data, { scaleX: 1, scaleY: 1, moveX, moveY })
  const local = (data: string) => translate(data, -x, -y)
  const first = local(d)
  const result = compute(first, local)
  if (result === empty) return empty
  // A sub-resolution offset leaves the region alone. Undoing a translation can lose low bits.
  return result === first ? d : translate(result, x, y)
}
