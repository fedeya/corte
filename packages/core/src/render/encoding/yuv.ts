import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Native from "../../internal/native.ts"

// Frames of straight RGBA as planar YUV 4:2:0, the way an MP4 stores them, converted by corte's
// native module on the libuv pool, several at once, so the encoder only encodes. BT.709's matrix in
// the limited range, each chroma sample the mean of its 2×2 block, alpha ignored. Where the module
// isn't installed, FFmpeg converts instead: the same colours within a code value, but chroma at a
// vertical edge differs, since FFmpeg's scaler filters it otherwise.

/**
 * Converts a frame `width` by `height`: the Y plane, then U, then V, in one buffer.
 *
 * @category models
 */
export type ToYuv420 = (rgba: Uint8Array, width: number, height: number) => Effect.Effect<Uint8Array>

/**
 * The bytes of a frame `width` by `height` in yuv420p.
 *
 * @category utils
 */
export const yuv420Bytes = (width: number, height: number): number =>
  width * height + 2 * Math.ceil(width / 2) * Math.ceil(height / 2)

// BT.709's weights for red and blue; green's is what's left.
const kr = 0.2126
const kb = 0.0722

/**
 * The conversion in TypeScript, for a machine without the native addon: the same planes within a
 * code value, some ten times slower.
 *
 * @category constructors
 */
export const convert: ToYuv420 = (rgba, width, height) =>
  Effect.sync(() => {
    const chromaWidth = Math.ceil(width / 2)
    const chromaHeight = Math.ceil(height / 2)
    const planes = new Uint8Array(yuv420Bytes(width, height))
    const luma = (at: number) => kr * (rgba[at] ?? 0) + (1 - kr - kb) * (rgba[at + 1] ?? 0) + kb * (rgba[at + 2] ?? 0)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        planes[y * width + x] = Math.round(16 + (219 * luma((y * width + x) * 4)) / 255)
      }
    }
    const u = width * height
    const v = u + chromaWidth * chromaHeight
    for (let row = 0; row < chromaHeight; row++) {
      for (let column = 0; column < chromaWidth; column++) {
        // The mean of the block's pixels; one cut by an odd edge repeats its last row or column.
        let blue = 0
        let red = 0
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const at = (Math.min(row * 2 + dy, height - 1) * width + Math.min(column * 2 + dx, width - 1)) * 4
            const y = luma(at)
            blue += (rgba[at + 2] ?? 0) - y
            red += (rgba[at] ?? 0) - y
          }
        }
        planes[u + row * chromaWidth + column] = Math.round(128 + (224 * blue) / 4 / 255 / (2 * (1 - kb)))
        planes[v + row * chromaWidth + column] = Math.round(128 + (224 * red) / 4 / 255 / (2 * (1 - kr)))
      }
    }
    return planes
  })

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeExports = Schema.decodeUnknownEffect(Schema.Struct({ rgbaToYuv420: NativeFunction }))
const decodeBytes = Schema.decodeUnknownEffect(Schema.Uint8Array)

/**
 * The native addon failed to convert a frame it was given whole.
 *
 * @category errors
 */
export class YuvConversionError extends Schema.TaggedError<YuvConversionError>()("YuvConversionError", {
  width: Schema.Int,
  height: Schema.Int,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The native addon couldn't convert a ${this.width}×${this.height} frame to YUV: ${String(this.cause)}`
  }
}

/**
 * The installed addon predates converting frames for the encoder.
 *
 * @category errors
 */
export class YuvOutdatedError extends Schema.TaggedError<YuvOutdatedError>()("YuvOutdatedError", {
  path: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The addon at ${this.path} predates converting frames for the encoder`
  }
}

const converter =
  (convert: typeof NativeFunction.Type): ToYuv420 =>
  (rgba, width, height) => {
    const failed = (cause: unknown) => new YuvConversionError({ width, height, cause })
    return Effect.tryPromise({
      try: (): Promise<unknown> => Promise.resolve(Reflect.apply(convert, undefined, [rgba, width, height])),
      catch: failed,
    }).pipe(
      Effect.flatMap((planes) => decodeBytes(planes).pipe(Effect.mapError(failed))),
      Effect.filterOrFail(
        (planes) => planes.byteLength === yuv420Bytes(width, height),
        (planes) => failed(`${planes.byteLength} bytes back`),
      ),
      // The frame was checked whole before it got here.
      Effect.orDie,
    )
  }

const find = Native.open.pipe(
  Effect.flatMap(({ exports, path }) =>
    decodeExports(exports).pipe(Effect.mapError((cause) => new YuvOutdatedError({ path, cause }))),
  ),
  Effect.map(({ rgbaToYuv420 }) => Option.some(converter(rgbaToYuv420))),
  Effect.catchTag("NativeNotInstalledError", () => Effect.succeedNone),
  Effect.catchTag(["NativeLoadError", "YuvOutdatedError"], (error) =>
    Effect.logWarning(
      `${error._tag === "NativeLoadError" ? `Could not load the native addon from ${error.path}` : error.message}: FFmpeg converts frames instead, slower. Reinstall corte.`,
    ).pipe(Effect.as(Option.none<ToYuv420>())),
  ),
)

// Looked for once a process, so a broken install warns once.
const found = Effect.runSync(Effect.cached(find))

/**
 * corte's converter, when the native addon is installed for this machine; none when it isn't, or when the
 * build installed lacks it, which also logs a warning.
 *
 * @category constructors
 */
export const toYuv420: Effect.Effect<Option.Option<ToYuv420>, never, Path.Path> = found
