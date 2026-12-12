import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Option from "effect/Option"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { FrameIndex } from "../internal/frame.ts"
import * as PixelCanvas from "../internal/pixel-canvas.ts"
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
 * A frame names a font, image, video, source of pixels or filter its film never declared.
 *
 * @category errors
 */
export class MissingAsset extends Schema.TaggedError<MissingAsset>("corte/Rasterizer/MissingAsset")("MissingAsset", {
  kind: Schema.Literals(["font", "image", "video", "source", "filter"]),
  /** The key it was asked for by, which the film's assets don't declare. */
  key: Schema.String,
}) {
  override get message(): string {
    const declared = `${assetKinds[this.kind]} "${this.key}" is not declared in the film's assets`
    return this.kind === "filter" || this.kind === "source"
      ? `${assetKinds[this.kind]} "${this.key}" is missing: pass its definition in the sources list of Assets.load for a raw scene`
      : declared
  }
}

/**
 * Text that names no font, in a film that declares none and couldn't download Google's Inter, which
 * it would be set in by default: the film needs a default face, or Inter needs to download.
 * Drawing a frame fails with it, and a render, a strip or `corte frame` adds the frame.
 *
 * @category errors
 */
export class TextWithoutFontError extends Schema.TaggedError<TextWithoutFontError>(
  "corte/Rasterizer/TextWithoutFontError",
)("TextWithoutFontError", {
  /** Where the text is in the frame, as `corte inspect` prints the frame. */
  node: Schema.String,
  /** What it says. */
  text: Schema.String,
  /** The frame it happened in, once a render, a strip or `corte frame` knows it. */
  frame: Schema.optionalKey(FrameIndex),
  /** Why Google's Inter, which a film that declares no font is set in, isn't there. */
  unavailable: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    const said = JSON.stringify(this.text.length > 40 ? `${this.text.slice(0, 39)}…` : this.text)
    const where = this.frame === undefined ? "" : ` in frame ${this.frame}`
    const why =
      this.unavailable === undefined
        ? ""
        : `, and Google's Inter, which it would be set in, didn't download (${this.unavailable})`
    return `Text ${said} at ${this.node}${where} has no font: the film has no default font${why}. Connect once to download Inter, or pass a font to .style({ font })`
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
 * A rasterizer ready for the frames of one film, with its assets loaded. A rasterizer of
 * functions that draw pixels is made with `Rasterizer.make`, whose canvas records through them.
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
    options?: { readonly background?: string | undefined },
  ) => Effect.Effect<Uint8Array, DrawError>
  /** The frame as a PNG, transparent where nothing is drawn. */
  readonly png: (frame: Scene.Frame) => Effect.Effect<Uint8Array, DrawError>
  /**
   * Records frames into the processes that encode them, without their pixels passing through the
   * program. It calls `frame` for each one once it has room for it, the parts' frames in turns so
   * every process is fed, and `frame` hands over what the frame is recorded from with `record`,
   * which describes it there, in `frame`'s own context and spans, and returns once the frame is
   * on its way to be drawn. The stream says each frame as it's drawn, `Recorded`, in no order,
   * and each part once its process has encoded it, `Encoded`, and ends when every part is. It
   * fails when a frame can't be drawn, when `frame` fails, or with a `PartError` when a part's
   * process doesn't encode its part, whose other processes it stops; what it said before failing
   * is still said. It dies when `frame` ends without having recorded its frame. The canvas starts
   * the processes, and may do it without the program's `ChildProcessSpawner`, as Skia does, which
   * feeds them from its own threads.
   */
  readonly record: <E, R>(
    options: RecordOptions,
    frame: (
      frame: FrameIndex,
      record: (recordable: Recordable) => Effect.Effect<void, DrawError>,
    ) => Effect.Effect<void, E, R>,
  ) => Stream.Stream<Recorded | Encoded, E | DrawError | PartError, R>
}

/**
 * A run of consecutive frames and the command that encodes it: a program and its arguments, which
 * reads the frames on its standard input, one after the other, in `RecordOptions`' `pixels`.
 *
 * @category models
 */
export interface Part {
  readonly startFrame: FrameIndex
  readonly durationInFrames: number
  readonly command: readonly [string, ...ReadonlyArray<string>]
}

/**
 * What `Canvas.record` records: frames of `width` by `height`, into `parts`, `encoding` of them
 * at once, on `concurrency` cores, the processes' included: the canvas draws as many frames at
 * once as suits where it draws. The parts are in the film's order and share no frame, and needn't
 * follow each other: a render that kept some of its pieces records the rest, and a recording
 * whose parts aren't so fails with a `RasterError`. Each process is fed `pixels`:
 * `yuv420p`, planar YUV 4:2:0 with BT.709's matrix in the limited range, which has no
 * transparency, so its frames require an opaque `background`; or `rgba`, straight RGBA as
 * `Canvas.rgba` gives it, over `background` or transparent without one.
 *
 * @category models
 */
export type RecordOptions = (
  | { readonly pixels: "yuv420p"; readonly background: string }
  | { readonly pixels: "rgba"; readonly background?: string | undefined }
) & {
  readonly width: number
  readonly height: number
  readonly parts: readonly [Part, ...ReadonlyArray<Part>]
  readonly encoding: number
  readonly concurrency: number
}

/**
 * What a frame is recorded from: its `scene`, to draw, and `keep` to have its pixels back in
 * `Recorded`; or its pixels, already drawn, `width × height × 4` bytes of straight RGBA.
 *
 * @category models
 */
export type Recordable =
  | { readonly _tag: "Scene"; readonly scene: Scene.Frame; readonly keep?: boolean | undefined }
  | { readonly _tag: "Pixels"; readonly rgba: Uint8Array }

/**
 * A small picture of a frame, straight RGBA, for a progress view.
 *
 * @category models
 */
export interface Thumbnail {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

/**
 * A frame recorded: drawn, and on its way to its process. How long drawing it took, its average
 * colour over black, a small picture of it now and then, and its pixels when what it was recorded
 * from asked to keep them.
 *
 * @category models
 */
export interface Recorded {
  readonly _tag: "Recorded"
  readonly frame: FrameIndex
  readonly rasterMs: number
  /** As `#RRGGBB`, which `Scene.Color` reads. */
  readonly color: string
  readonly thumbnail: Option.Option<Thumbnail>
  readonly rgba: Option.Option<Uint8Array>
}

/**
 * A part encoded: its process was written every frame of the part and exited with 0. `stderr` is
 * the end of what it wrote to its standard error, and `part` the part's place among them.
 *
 * @category models
 */
export interface Encoded {
  readonly _tag: "Encoded"
  readonly part: number
  readonly stderr: string
}

/**
 * A part's process couldn't be started: its program isn't installed, most often. `cause` says why.
 *
 * @category errors
 */
export class ProcessNotStartedError extends Schema.TaggedError<ProcessNotStartedError>(
  "corte/Rasterizer/ProcessNotStartedError",
)("ProcessNotStartedError", { cause: Schema.Defect() }) {
  override get message(): string {
    return `its process couldn't be started: ${textOf(this.cause)}`
  }
}

/**
 * A part's process exited with an error, whatever it had taken of its frames: its exit `code`, and
 * the end of what it wrote to its standard error.
 *
 * @category errors
 */
export class ProcessFailedError extends Schema.TaggedError<ProcessFailedError>("corte/Rasterizer/ProcessFailedError")(
  "ProcessFailedError",
  { code: Schema.Int, stderr: Schema.String },
) {
  override get message(): string {
    return `its process exited with code ${this.code}`
  }
}

/**
 * A part's process was ended by a signal that wasn't the recording's, `SIGKILL` when the system
 * ran out of memory for it: the `signal`, and the end of what it wrote to its standard error.
 *
 * @category errors
 */
export class ProcessKilledError extends Schema.TaggedError<ProcessKilledError>("corte/Rasterizer/ProcessKilledError")(
  "ProcessKilledError",
  { signal: Schema.String, stderr: Schema.String },
) {
  override get message(): string {
    return `its process was ended by ${this.signal}`
  }
}

/**
 * A part's process exited with 0 before it was written every frame of its part: what it encoded
 * is short. `stderr` is the end of what it wrote to its standard error. A canvas tells by the
 * write that fails: a process that leaves frames unread which all fit in what its input holds in
 * wait was written them, and its part is told `Encoded`.
 *
 * @category errors
 */
export class ProcessLeftEarlyError extends Schema.TaggedError<ProcessLeftEarlyError>(
  "corte/Rasterizer/ProcessLeftEarlyError",
)("ProcessLeftEarlyError", { stderr: Schema.String }) {
  override get message(): string {
    return "its process exited before taking every frame"
  }
}

/**
 * A part wasn't encoded, and `reason` says how its process ended. `part` is the part's place
 * among them. A recording fails with the first of its parts that isn't.
 *
 * @category errors
 */
export class PartError extends Schema.TaggedError<PartError>("corte/Rasterizer/PartError")("PartError", {
  part: Schema.Int,
  reason: Schema.Union([ProcessNotStartedError, ProcessFailedError, ProcessKilledError, ProcessLeftEarlyError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return `part ${this.part + 1} wasn't encoded: ${this.reason.message}`
  }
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

/**
 * A `Rasterizer` from what draws a frame to pixels: `prepare` gives, for a film's assets,
 * what draws its frames, and the canvas made of it records through those pixels, each part's
 * frames drawn with `rgba`, in order and a few ahead of the part's process, and written to it, as
 * YUV when that's what the process takes. For a rasterizer of your own, or a test's; Skia's canvas
 * records without the pixels passing through the program.
 *
 * ```ts
 * import { Effect, Layer } from "effect"
 * import { Rasterizer } from "corte-video"
 *
 * // A rasterizer that draws every frame black.
 * export const black = Layer.effect(
 *   Rasterizer.Rasterizer,
 *   Rasterizer.make(() =>
 *     Effect.succeed({
 *       rgba: ({ width, height }) => Effect.succeed(new Uint8Array(width * height * 4)),
 *       png: () => Effect.succeed(new Uint8Array()),
 *     }),
 *   ),
 * )
 * ```
 *
 * @category constructors
 */
export const make = (
  prepare: (assets: Loaded) => Effect.Effect<Pick<Canvas, "rgba" | "png">, RasterError, Scope.Scope>,
): Effect.Effect<Rasterizer["Service"], never, ChildProcessSpawner.ChildProcessSpawner | Path.Path> =>
  Effect.map(Effect.context<ChildProcessSpawner.ChildProcessSpawner | Path.Path>(), (context) => ({
    prepare: (assets) =>
      Effect.flatMap(prepare(assets), (pixels) => Effect.provideContext(PixelCanvas.make(pixels), context)),
  }))
