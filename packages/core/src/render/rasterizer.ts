import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Option from "effect/Option"
import type * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import type { FrameIndex } from "../time/frame-index.ts"
import * as PixelCanvas from "./pixel-canvas.ts"
import type * as Scene from "../scene.ts"
import type { SourceError } from "../pixels.ts"
import type { AssetError, Loaded } from "../assets/assets.ts"
import type { FrameLayoutError } from "../layout/layout.ts"
import type { MissingAsset, TextWithoutFontError } from "../assets/errors.ts"
import type { PartError, RasterError } from "./raster-errors.ts"

// Layout and resource errors that the canvas reports before a native draw.
export { FrameLayoutError } from "../layout/layout.ts"

export * from "../assets/errors.ts"
export * from "./raster-errors.ts"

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
