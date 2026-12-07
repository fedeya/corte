import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Scene from "../scene.ts"
import type { SourceError } from "../pixels.ts"
import type { AssetError, Loaded } from "./assets.ts"
import type { FrameLayoutError } from "./layout.ts"
import type { MissingAsset, OutOfReachError, TextWithoutFontError } from "./svg.ts"

// What drawing a frame fails with before a backend sees it, as SVG is laid out: the errors a
// canvas's methods name, so a program can match them.
export { FrameLayoutError } from "./layout.ts"
export { MissingAsset, OutOfReachError, TextWithoutFontError } from "./svg.ts"

/**
 * The rasterizers there are: resvg, and Skia on the CPU.
 *
 * @category models
 */
export const Backend = Schema.Literals(["resvg", "skia-cpu"])
export type Backend = typeof Backend.Type

// Why a backend couldn't draw: it isn't installed, or it failed at one of its steps.

/**
 * What a backend was doing when it failed.
 *
 * @category errors
 */
export const RasterOperation = Schema.Literals([
  "rasterize",
  "readPixels",
  "encodePng",
  "createSurface",
  "registerImage",
  "draw",
])
export type RasterOperation = typeof RasterOperation.Type

const operations: Record<RasterOperation, string> = {
  rasterize: "Could not rasterize the SVG frame",
  readPixels: "Could not read the rasterized pixels",
  encodePng: "Could not encode the frame as PNG",
  createSurface: "Could not make a surface to draw on",
  registerImage: "Could not register an image",
  draw: "Could not draw the frame",
}

const textOf = (cause: unknown) =>
  Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message) ? cause.message : String(cause)

/**
 * A step of the backend failed.
 *
 * @category errors
 */
export class RasterFailedError extends Schema.TaggedError<RasterFailedError>("corte/Rasterizer/RasterFailedError")(
  "RasterFailedError",
  { operation: RasterOperation, cause: Schema.Defect() },
) {
  override get message(): string {
    return `${operations[this.operation]}: ${textOf(this.cause)}`
  }
}

/**
 * A native backend has no build for this machine, or was installed without it.
 *
 * @category errors
 */
export class BackendNotInstalledError extends Schema.TaggedError<BackendNotInstalledError>(
  "corte/Rasterizer/BackendNotInstalledError",
)("BackendNotInstalledError", { platform: Schema.String, cause: Schema.Defect() }) {
  /** Installing corte again, with its optional dependencies, fixes it, or another backend avoids it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `This backend has no build for ${this.platform}`
  }
}

/**
 * A native backend is installed and couldn't be opened, or isn't the one corte expects.
 *
 * @category errors
 */
export class BackendLoadError extends Schema.TaggedError<BackendLoadError>("corte/Rasterizer/BackendLoadError")(
  "BackendLoadError",
  { platform: Schema.String, path: Schema.String, cause: Schema.Defect() },
) {
  /** Installing corte again fixes it, or another backend avoids it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `Could not load the backend's addon (${this.path}): reinstall corte`
  }
}

/**
 * A backend couldn't draw. `backend` names it, and `reason` says why.
 *
 * @category errors
 */
export class RasterError extends Schema.TaggedError<RasterError>("corte/Rasterizer/RasterError")("RasterError", {
  backend: Backend,
  reason: Schema.Union([RasterFailedError, BackendNotInstalledError, BackendLoadError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return `${this.backend}: ${this.reason.message}`
  }
}

/**
 * Why a frame couldn't be drawn: the backend failed, the frame names an asset that isn't there,
 * a source of pixels couldn't draw, resvg couldn't reach a group in it, or a node in it can't be
 * laid out.
 *
 * @category errors
 */
export type DrawError =
  | RasterError
  | MissingAsset
  | OutOfReachError
  | TextWithoutFontError
  | FrameLayoutError
  | AssetError
  | SourceError

/**
 * A rasterizer ready for the frames of one composition, with its assets loaded.
 *
 * @category models
 */
export interface Canvas {
  /**
   * The frame's RGBA pixels, over `background` when given and transparent otherwise. Straight, as
   * a PNG's are: a colour isn't multiplied by its alpha.
   */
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
 *
 * @category services
 */
export class Rasterizer extends Context.Service<
  Rasterizer,
  {
    readonly backend: Backend
    /** A canvas for frames that use these assets, for the life of the scope. */
    readonly prepare: (assets: Loaded) => Effect.Effect<Canvas, RasterError, Scope.Scope>
  }
>()("corte-video/Rasterizer") {}
