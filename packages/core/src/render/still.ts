import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Png from "../internal/png.ts"
import type * as Scene from "../scene.ts"
import type { Canvas, DrawError } from "./rasterizer.ts"

// A frame as a picture file, in the format its name asks for: PNG, as the rasterizer writes it; JPEG
// and WebP from the frame's pixels, by mozjpeg and libwebp compiled to WebAssembly, so every machine
// corte runs on writes them alike, whatever its FFmpeg was built with.

/**
 * A still's format: PNG and WebP keep transparency, a JPEG can't.
 *
 * @category models
 */
export const Format = Schema.Literals(["png", "jpeg", "webp"])
export type Format = typeof Format.Type

const extensions = new Map<string, Format>([
  ["png", "png"],
  ["jpg", "jpeg"],
  ["jpeg", "jpeg"],
  ["webp", "webp"],
])

/** The format a file's extension names, if it names one a still can be written in. */
export const formatOf = (file: string): Format | undefined =>
  extensions.get(/\.([^./\\]+)$/.exec(file)?.[1]?.toLowerCase() ?? "")

/** The extensions a still's file can end in, as a flag's description lists them. */
export const pattern = /\.(png|jpe?g|webp)$/i

/** What a lossy still is encoded at when nobody says, out of 100: hard to tell from the frame. */
export const defaultQuality = 85

/**
 * The encoder couldn't write the frame in its format.
 *
 * @category errors
 */
export class StillError extends Schema.TaggedError<StillError>("corte/StillError")("StillError", {
  format: Format,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Could not encode the frame as ${this.format === "jpeg" ? "a JPEG" : "a WebP"}`
  }
}

/** A frame written as a still: its bytes, a PNG of what they show, and how much of it a JPEG made opaque. */
export interface Drawn {
  readonly bytes: Uint8Array
  /**
   * What the file shows, as a PNG, for a terminal to draw: the file itself when it's a PNG, else
   * its bytes decoded, so a low quality shows as it was written.
   */
  readonly preview: Effect.Effect<Uint8Array, StillError>
  /** The share of the frame's pixels a JPEG showed over black, having no transparency: 0 in a PNG or a WebP. */
  readonly flattened: number
}

// Straight RGBA over black, as an MP4 shows a frame: each colour scaled by its alpha, every alpha 255.
// How many pixels weren't opaque, out of all of them.
const overBlack = (rgba: Uint8Array) => {
  const flat = new Uint8Array(rgba.length)
  let seeThrough = 0
  for (let at = 0; at < rgba.length; at += 4) {
    const alpha = rgba[at + 3] ?? 255
    if (alpha < 255) seeThrough++
    flat[at] = Math.round(((rgba[at] ?? 0) * alpha) / 255)
    flat[at + 1] = Math.round(((rgba[at + 1] ?? 0) * alpha) / 255)
    flat[at + 2] = Math.round(((rgba[at + 2] ?? 0) * alpha) / 255)
    flat[at + 3] = 255
  }
  return { flat, share: seeThrough / (rgba.length / 4) }
}

const encode = (format: "jpeg" | "webp", width: number, height: number, rgba: Uint8Array, quality: number) =>
  Effect.tryPromise({
    // Loaded only when a still asks for it: each codec is WebAssembly, half a megabyte or more.
    try: async () => {
      const { default: encoder } =
        format === "jpeg" ? await import("@jsquash/jpeg/encode.js") : await import("@jsquash/webp/encode.js")
      const data = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength)
      return new Uint8Array(await encoder({ data, width, height, colorSpace: "srgb" }, { quality }))
    },
    catch: (cause) => new StillError({ format, cause }),
  })

// What a decoder hands back: the pixels, straight RGBA, and their size.
const isDecoded = Schema.is(
  Schema.Struct({ width: Schema.Int, height: Schema.Int, data: Schema.instanceOf(Uint8ClampedArray) }),
)

/** A still's pixels: straight RGBA, 8 bits a channel, and their size. */
export interface Pixels {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

/** A still's bytes decoded, in the format they're in: what the file shows, pixel for pixel. */
export const decode = (format: Format, bytes: Uint8Array): Effect.Effect<Pixels, StillError> =>
  Effect.tryPromise({
    try: async () => {
      const { default: decoder } =
        format === "png"
          ? await import("@jsquash/png/decode.js")
          : format === "jpeg"
            ? await import("@jsquash/jpeg/decode.js")
            : await import("@jsquash/webp/decode.js")
      const image: unknown = await decoder(bytes.slice().buffer)
      if (!isDecoded(image)) throw new Error("The decoder handed back no pixels")
      const { width, height, data } = image
      return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }
    },
    catch: (cause) => new StillError({ format, cause }),
  })

/** Pixels as a PNG, which keeps every one as it is. */
export const toPng = (pixels: Pixels): Uint8Array => Png.encode(pixels)

/** A lossy still's bytes decoded, as a PNG of what they show. */
const previewOf = (format: "jpeg" | "webp", bytes: Uint8Array) => Effect.map(decode(format, bytes), Png.encode)

/**
 * Draws a frame as a still in a format: PNG as the rasterizer writes it, transparent where nothing
 * is drawn; WebP keeping that transparency; a JPEG over black, as an MP4 shows the frame. `quality`,
 * from 1 to 100, is the lossy formats'.
 */
export const draw = Effect.fnUntraced(function* (
  canvas: Pick<Canvas, "rgba" | "png">,
  frame: Scene.Frame,
  format: Format,
  quality: number = defaultQuality,
): Effect.fn.Return<Drawn, DrawError | StillError> {
  if (format === "png") {
    const bytes = yield* canvas.png(frame)
    return { bytes, preview: Effect.succeed(bytes), flattened: 0 }
  }
  const { width, height } = frame
  const rgba = yield* canvas.rgba(frame)
  if (format === "webp") {
    const bytes = yield* encode("webp", width, height, rgba, quality)
    return { bytes, preview: previewOf("webp", bytes), flattened: 0 }
  }
  const { flat, share } = overBlack(rgba)
  const bytes = yield* encode("jpeg", width, height, flat, quality)
  return { bytes, preview: previewOf("jpeg", bytes), flattened: share }
})
