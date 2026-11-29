import { Effect, type FileSystem, type Path, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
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

/** What a frame gives a source to draw with besides its params: its inputs, drawn to pixels, by name. */
export type Inputs = ReadonlyMap<string, Canvas>

/** A source, ready to draw: decodes params as a frame holds them and fills a canvas with them. */
export interface Drawer {
  readonly fill: (canvas: Canvas, params: unknown, inputs?: Inputs) => Effect.Effect<void, SourceFailed>
}

/**
 * A source of pixels. Declare it in the composition's `assets.sources`, and show it with
 * `h.pixels.paint(source.paint(params, { x, y, width, height }))`.
 */
export interface Source<P> {
  readonly name: string
  /** The paint of a `pixels` node that shows this source drawing `params`, as data. */
  readonly paint: (params: P, placement: Placement) => Scene.PixelsPaint
  /** Gets the source ready, once a composition, when its assets load: reads what it needs. */
  readonly prepare: Effect.Effect<Drawer, SourceFailed, Platform>
}

/** What a source may use to get ready: the file system and paths, and processes such as FFmpeg. */
export type Platform = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner

/** How a source draws a frame: a pure function of the canvas, its params and its inputs. */
export type Draw<P> = (canvas: Canvas, params: P, inputs: Inputs) => void

const describe = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)
const toJson = Schema.decodeUnknownSync(Schema.Json)

/**
 * A source named `name`, whose params `params` decodes, drawn into a canvas as many pixels across
 * as the frame shows it. Drawing must be a pure function of the canvas and the params, so the same
 * frame draws the same on every render: give it the frame number as a param for pixels that move.
 * A source that needs files, such as models, reads them in `prepare`, once, and returns its `draw`;
 * it may run processes, as FFmpeg decodes images.
 *
 * ```ts
 * const Rings = Pixels.source("rings", {
 *   params: Schema.Struct({ phase: Schema.Finite }),
 *   draw: ({ width, height, rgba }, { phase }) => { ... },
 * })
 * ```
 */
export const source = <P, I>(name: string, options: { readonly params: Schema.Codec<P, I> } & (
  | { readonly draw: Draw<P> }
  | { readonly prepare: Effect.Effect<Draw<P>, SourceFailed, Platform> }
)): Source<P> => {
  const encode = Schema.encodeSync(options.params)
  const decode = Schema.decodeUnknownEffect(options.params)
  const ready = "draw" in options ? Effect.succeed(options.draw) : options.prepare
  return {
    name,
    paint: (value, placement) => ({ ...placement, source: name, params: toJson(encode(value)) }),
    prepare: ready.pipe(Effect.map((draw): Drawer => ({
      fill: (canvas, input, inputs = new Map()) => decode(input).pipe(
        Effect.mapError((cause) => new SourceFailed({ source: name, message: `Its params don't fit: ${cause.message}`, cause })),
        Effect.flatMap((value) => Effect.try({
          try: () => draw(canvas, value, inputs),
          catch: (cause) => new SourceFailed({ source: name, message: describe(cause), cause }),
        })),
      ),
    }))),
  }
}
