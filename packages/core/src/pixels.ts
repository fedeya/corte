import { Effect, Schema } from "effect"
import type * as Scene from "./scene.ts"

// Pixels from code: a source is a pure function from its params to pixels, which a frame names
// and gives params as data. Rasterizers call it while they draw the frame's layers, at the
// resolution the frame shows it, so a layer's filters work on it like on anything else.

/** The pixels a source fills: straight RGBA, `width` by `height` of them row by row, clear to start with. */
export interface Canvas {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

/** A source drew nothing: its params didn't decode, or its drawing threw. */
export class SourceFailed extends Schema.TaggedError<SourceFailed>()("SourceFailed", {
  source: Schema.String,
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** Where a source's pixels go in the frame, and how they're scaled there: a `pixels` paint without its source. */
export type Placement = Omit<Scene.PixelsPaint, "source" | "params">

/**
 * A source of pixels. Declare it in the composition's `assets.sources`, and show it with
 * `h.pixels.paint(source.paint(params, { x, y, width, height }))`.
 */
export interface Source<P> {
  readonly name: string
  /** The paint of a `pixels` node that shows this source drawing `params`, as data. */
  readonly paint: (params: P, placement: Placement) => Scene.PixelsPaint
  /** Decodes params as a frame holds them and fills the canvas with them. Rasterizers call it. */
  readonly fill: (canvas: Canvas, params: unknown) => Effect.Effect<void, SourceFailed>
}

const describe = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)
const toJson = Schema.decodeUnknownSync(Schema.Json)

/**
 * A source named `name`, whose params `params` decodes, drawn by `draw` into a canvas as many
 * pixels across as the frame shows it. `draw` must be a pure function of the canvas size and the
 * params: the same frame draws the same on every render. Give it the frame number as a param for
 * pixels that move.
 *
 * ```ts
 * const Rings = Pixels.source("rings", {
 *   params: Schema.Struct({ phase: Schema.Finite }),
 *   draw: ({ width, height, rgba }, { phase }) => { ... },
 * })
 * ```
 */
export const source = <P, I>(name: string, { params, draw }: {
  readonly params: Schema.Codec<P, I>
  readonly draw: (canvas: Canvas, params: P) => void
}): Source<P> => {
  const encode = Schema.encodeSync(params)
  const decode = Schema.decodeUnknownEffect(params)
  return {
    name,
    paint: (value, placement) => ({ ...placement, source: name, params: toJson(encode(value)) }),
    fill: (canvas, input) => decode(input).pipe(
      Effect.mapError((cause) => new SourceFailed({ source: name, message: `Its params don't fit: ${cause.message}`, cause })),
      Effect.flatMap((value) => Effect.try({
        try: () => draw(canvas, value),
        catch: (cause) => new SourceFailed({ source: name, message: describe(cause), cause }),
      })),
    ),
  }
}
