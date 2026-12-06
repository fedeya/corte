import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Native from "./native.ts"

// Frames of straight RGBA as planar YUV 4:2:0, the way an MP4 stores them, converted by corte-skia's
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

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeExports = Schema.decodeUnknownEffect(Schema.Struct({ rgbaToYuv420: NativeFunction }))
const decodeBytes = Schema.decodeUnknownEffect(Schema.Uint8Array)

/**
 * corte-skia failed to convert a frame it was given whole: corte's fault, not the film's.
 *
 * @category errors
 */
export class YuvConversionError extends Schema.TaggedError<YuvConversionError>()("YuvConversionError", {
  width: Schema.Int,
  height: Schema.Int,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `corte-skia couldn't convert a ${this.width}×${this.height} frame to YUV: ${String(this.cause)}`
  }
}

/**
 * The corte-skia installed predates converting frames for the encoder.
 *
 * @category errors
 */
export class YuvOutdatedError extends Schema.TaggedError<YuvOutdatedError>()("YuvOutdatedError", {
  path: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `corte-skia at ${this.path} predates converting frames for the encoder`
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

const find = Native.open("corte-skia").pipe(
  Effect.flatMap(({ exports, path }) =>
    decodeExports(exports).pipe(Effect.mapError((cause) => new YuvOutdatedError({ path, cause }))),
  ),
  Effect.map(({ rgbaToYuv420 }) => Option.some(converter(rgbaToYuv420))),
  Effect.catchTag("NativeNotInstalledError", () => Effect.succeedNone),
  Effect.catchTag(["NativeLoadError", "YuvOutdatedError"], (error) =>
    Effect.logWarning(
      `${error._tag === "NativeLoadError" ? `Could not load corte-skia from ${error.path}` : error.message}: FFmpeg converts frames instead, slower. Reinstall corte.`,
    ).pipe(Effect.as(Option.none<ToYuv420>())),
  ),
)

// Looked for once a process, so a broken install warns once.
const found = Effect.runSync(Effect.cached(find))

/**
 * corte's converter, when corte-skia is installed for this machine; none when it isn't, or when the
 * build installed lacks it, which also logs a warning.
 *
 * @category constructors
 */
export const toYuv420: Effect.Effect<Option.Option<ToYuv420>, never, Path.Path> = found
