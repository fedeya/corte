import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Scene from "../scene.ts"
import type { SourceFailed } from "../pixels.ts"
import type { Loaded, VideoError } from "./assets.ts"
import type { MissingAsset } from "./svg.ts"

export const Backend = Schema.Literals(["resvg", "skia-cpu"])
export type Backend = typeof Backend.Type

export class RasterError extends Schema.TaggedError<RasterError>()("RasterError", {
  backend: Backend,
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/**
 * Why a frame couldn't be drawn: the backend failed, the frame names an asset that isn't there,
 * or a source of pixels couldn't draw.
 */
export type DrawError = RasterError | MissingAsset | VideoError | SourceFailed

/** A rasterizer ready for the frames of one composition, with its assets loaded. */
export interface Canvas {
  /** The frame's RGBA pixels, over `background` when given and transparent otherwise. */
  readonly rgba: (
    frame: Scene.Frame,
    options?: { readonly background?: string },
  ) => Effect.Effect<Uint8Array, DrawError>
  /** The frame as a PNG, transparent where nothing is drawn. */
  readonly png: (frame: Scene.Frame) => Effect.Effect<Uint8Array, DrawError>
}

/**
 * Draws scene frames. `Resvg.layer` and `Skia.layer` provide it; the export, `frame`, `strip`
 * and `preview` all draw through it, so a backend is one layer away.
 */
export class Rasterizer extends Context.Service<
  Rasterizer,
  {
    readonly backend: Backend
    /** A canvas for frames that use these assets, for the life of the scope. */
    readonly prepare: (assets: Loaded) => Effect.Effect<Canvas, RasterError, Scope.Scope>
  }
>()("corte/Rasterizer") {}
