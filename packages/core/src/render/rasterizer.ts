import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Scene from "../scene.ts"
import type { SourceError } from "../pixels.ts"
import type { AssetError, Loaded } from "./assets.ts"
import type { FrameLayoutError } from "./layout.ts"
import type { MissingAsset, TextWithoutFontError } from "./svg.ts"

// What drawing a frame fails with before Skia sees it, as SVG is laid out: the errors a canvas's
// methods name, so a program can match them.
export { FrameLayoutError } from "./layout.ts"
export { MissingAsset, TextWithoutFontError } from "./svg.ts"

// Why Skia couldn't draw: its addon isn't installed, or it failed at one of its steps.

/**
 * What Skia was doing when it failed.
 *
 * @category errors
 */
export const RasterOperation = Schema.Literals(["readPixels", "createSurface", "registerImage", "draw"])
export type RasterOperation = typeof RasterOperation.Type

const operations: Record<RasterOperation, string> = {
  readPixels: "Could not read the drawn pixels",
  createSurface: "Could not make a surface to draw on",
  registerImage: "Could not register an image",
  draw: "Could not draw the frame",
}

const textOf = (cause: unknown) =>
  Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message) ? cause.message : String(cause)

/**
 * A step of Skia's drawing failed.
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
 * Skia's addon has no build for this machine, or was installed without it.
 *
 * @category errors
 */
export class SkiaNotInstalledError extends Schema.TaggedError<SkiaNotInstalledError>(
  "corte/Rasterizer/SkiaNotInstalledError",
)("SkiaNotInstalledError", { platform: Schema.String, cause: Schema.Defect() }) {
  /** Installing corte again, with its optional dependencies, fixes it where corte has a build. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `no build for ${this.platform}: corte draws on macOS, Linux (glibc) and Windows, on x64 and ARM64`
  }
}

/**
 * Skia's addon is installed and couldn't be opened, or isn't the one corte expects.
 *
 * @category errors
 */
export class SkiaLoadError extends Schema.TaggedError<SkiaLoadError>("corte/Rasterizer/SkiaLoadError")(
  "SkiaLoadError",
  { platform: Schema.String, path: Schema.String, cause: Schema.Defect() },
) {
  /** Installing corte again fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `could not load its addon (${this.path}): reinstall corte`
  }
}

/**
 * Skia couldn't draw, and `reason` says why.
 *
 * @category errors
 */
export class RasterError extends Schema.TaggedError<RasterError>("corte/Rasterizer/RasterError")("RasterError", {
  reason: Schema.Union([RasterFailedError, SkiaNotInstalledError, SkiaLoadError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return `Skia: ${this.reason.message}`
  }
}

/**
 * Why a frame couldn't be drawn: Skia failed, the frame names an asset that isn't there, a source of
 * pixels couldn't draw, or a node in it can't be laid out.
 *
 * @category errors
 */
export type DrawError = RasterError | MissingAsset | TextWithoutFontError | FrameLayoutError | AssetError | SourceError

/**
 * A rasterizer ready for the frames of one composition, with its assets loaded.
 *
 * @category models
 */
export interface Canvas {
  /**
   * The frame's RGBA pixels, over `background`, any color `Scene.Color` reads, when given, and
   * transparent otherwise. Straight, as a PNG's are: a colour isn't multiplied by its alpha. A
   * background that isn't a color fails with a `RasterError`.
   */
  readonly rgba: (
    frame: Scene.Frame,
    options?: { readonly background?: string },
  ) => Effect.Effect<Uint8Array, DrawError>
  /** The frame as a PNG, transparent where nothing is drawn. */
  readonly png: (frame: Scene.Frame) => Effect.Effect<Uint8Array, DrawError>
  /**
   * The SVG of the frame, to read what it draws, its layers and its pixels from sources drawn first
   * to get it. It names its pictures by `corte:image:<name>`, a video's frame by
   * `corte:video:<name>@<seconds>` and a layer's or source's pixels by `corte:layer:<n>`, numbered
   * in the frame: the same frame gives the same SVG.
   */
  readonly svg: (frame: Scene.Frame) => Effect.Effect<string, DrawError>
}

/**
 * Draws scene frames. `Skia.layer` provides it; the export, `frame`, `strip` and `preview` all draw
 * through it.
 *
 * @category services
 */
export class Rasterizer extends Context.Service<
  Rasterizer,
  {
    /** A canvas for frames that use these assets, for the life of the scope. */
    readonly prepare: (assets: Loaded) => Effect.Effect<Canvas, RasterError, Scope.Scope>
  }
>()("corte-video/Rasterizer") {}
