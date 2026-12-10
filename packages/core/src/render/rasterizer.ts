import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import { FrameIndex } from "../internal/frame.ts"
import type * as Scene from "../scene.ts"
import type { SourceError } from "../pixels.ts"
import type { AssetError, Loaded } from "./assets.ts"
import type { FrameLayoutError } from "./layout.ts"

// Layout and resource errors that the canvas reports before a native draw.
export { FrameLayoutError } from "./layout.ts"

const assetKinds = {
  font: "Font",
  image: "Image",
  video: "Video",
  source: "Source of pixels",
  filter: "Filter",
} as const

/**
 * A frame names a font, image, video, source of pixels or filter its composition never declared.
 *
 * @category errors
 */
export class MissingAsset extends Schema.TaggedError<MissingAsset>()("MissingAsset", {
  kind: Schema.Literals(["font", "image", "video", "source", "filter"]),
  /** The key it was asked for by, which the composition's assets don't declare. */
  key: Schema.String,
}) {
  override get message(): string {
    const declared = `${assetKinds[this.kind]} "${this.key}" is not declared in the composition assets`
    // A film's own filter is declared beside its sources; corte's own are always there.
    return this.kind === "filter" ? `${declared}: declare it in assets.sources` : declared
  }
}

/**
 * Text that names no font, in a film that declares none and couldn't download Google's Inter, which
 * it would be set in by default: `assets.fonts` needs a font to set it in, or Inter needs to download.
 * Drawing a frame fails with it, and a render, a strip or `corte frame` adds the frame.
 *
 * @category errors
 */
export class TextWithoutFontError extends Schema.TaggedError<TextWithoutFontError>("corte/Svg/TextWithoutFontError")(
  "TextWithoutFontError",
  {
    /** Where the text is in the frame, as `corte inspect` prints the frame. */
    node: Schema.String,
    /** What it says. */
    text: Schema.String,
    /** The frame it happened in, once a render, a strip or `corte frame` knows it. */
    frame: Schema.optionalKey(FrameIndex),
    /** Why Google's Inter, which a film that declares no font is set in, isn't there. */
    unavailable: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    const said = JSON.stringify(this.text.length > 40 ? `${this.text.slice(0, 39)}…` : this.text)
    const where = this.frame === undefined ? "" : ` in frame ${this.frame}`
    const why =
      this.unavailable === undefined
        ? ""
        : `, and Google's Inter, which it would be set in, didn't download (${this.unavailable})`
    return `Text ${said} at ${this.node}${where} has no font: assets.fonts declares none${why}. Connect once to download Inter, or declare a font`
  }

  /** The same error, naming the frame it happened in. */
  inFrame(frame: FrameIndex): TextWithoutFontError {
    const { node, text, unavailable } = this
    return new TextWithoutFontError({ node, text, frame, ...(unavailable === undefined ? {} : { unavailable }) })
  }
}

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
 * Skia was asked to draw on the GPU, and the machine has none it can draw on: `cause` says why.
 * Drawing on the CPU instead works anywhere.
 *
 * @category errors
 */
export class GpuUnavailableError extends Schema.TaggedError<GpuUnavailableError>(
  "corte/Rasterizer/GpuUnavailableError",
)("GpuUnavailableError", { cause: Schema.Defect() }) {
  override get message(): string {
    return `no GPU to draw on: ${textOf(this.cause)}. Choose the CPU or let Skia select a device.`
  }
}

/**
 * Skia couldn't draw, and `reason` says why.
 *
 * @category errors
 */
export class RasterError extends Schema.TaggedError<RasterError>("corte/Rasterizer/RasterError")("RasterError", {
  reason: Schema.Union([RasterFailedError, SkiaNotInstalledError, SkiaLoadError, GpuUnavailableError]),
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
 * Where a rasterizer draws frames. The GPU variant gives its `name`, `api`, and whether the GPU
 * API uses `software` emulation. The CPU variant gives a
 * `reason`: the CPU backend was `selected`, the machine has no GPU it can draw on (`missing`),
 * or its only GPU device is emulated in software (`emulated`). `detail` describes the reason.
 *
 * The backends can produce different pixels along edges and in effects. Reference snapshots
 * use the CPU to keep the backend consistent.
 *
 * @category models
 */
export const DeviceInfo = Schema.TaggedUnion({
  Gpu: { name: Schema.NonEmptyString, api: Schema.Literals(["Metal", "Vulkan"]), software: Schema.Boolean },
  Cpu: { reason: Schema.Literals(["selected", "missing", "emulated"]), detail: Schema.String },
})
export type DeviceInfo = typeof DeviceInfo.Type

/**
 * The device selected by Skia's layer. The cache key distinguishes backends and GPU drivers
 * that can draw different pixels.
 *
 * @category services
 */
export class Device extends Context.Service<Device, { readonly info: DeviceInfo; readonly cacheKey: string }>()(
  "corte-video/Rasterizer/Device",
) {}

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
