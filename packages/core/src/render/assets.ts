import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { FfmpegUnavailableError } from "../internal/ffmpeg.ts"
import type * as Pixels from "../pixels.ts"
import { AssetId } from "../scene.ts"
import * as Metrics from "../text/metrics.ts"

// Why the assets can't load: each reason names the asset and what was wrong with it.

export { FfmpegUnavailableError }

/**
 * What kind of file an asset is.
 *
 * @category models
 */
export const AssetKind = Schema.Literals(["font", "image", "video", "source"])
export type AssetKind = typeof AssetKind.Type

/**
 * `assets.fonts` is empty: a composition needs a font to draw text with.
 *
 * @category errors
 */
export class NoFontsError extends Schema.TaggedError<NoFontsError>("corte/Assets/NoFontsError")("NoFontsError", {}) {
  override get message(): string {
    return "Declare at least one font in assets.fonts"
  }
}

/**
 * There's more than one font, and no `defaultFont` to say which one text that names none uses.
 * `fonts` lists the keys to choose from.
 *
 * @category errors
 */
export class NoDefaultFontError extends Schema.TaggedError<NoDefaultFontError>("corte/Assets/NoDefaultFontError")(
  "NoDefaultFontError",
  { fonts: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `Name the defaultFont among ${this.fonts.map((key) => `"${key}"`).join(", ")}`
  }
}

/**
 * `defaultFont` names a key that isn't one of `assets.fonts`.
 *
 * @category errors
 */
export class UnknownDefaultFontError extends Schema.TaggedError<UnknownDefaultFontError>(
  "corte/Assets/UnknownDefaultFontError",
)("UnknownDefaultFontError", { font: Schema.String, fonts: Schema.Array(Schema.String) }) {
  override get message(): string {
    return `The defaultFont "${this.font}" is not one of assets.fonts: ${this.fonts.map((key) => `"${key}"`).join(", ")}`
  }
}

/**
 * Two font keys are files of the same face, the same family, weight and style: declare it once.
 *
 * @category errors
 */
export class SameFaceError extends Schema.TaggedError<SameFaceError>("corte/Assets/SameFaceError")("SameFaceError", {
  first: Schema.String,
  second: Schema.String,
  face: Metrics.Face,
}) {
  override get message(): string {
    const { family, weight, style } = this.face
    return `"${this.first}" and "${this.second}" are the same face (${family} ${weight} ${style}); declare it once`
  }
}

/**
 * A declared font or image couldn't be read from its path.
 *
 * @category errors
 */
export class AssetUnreadableError extends Schema.TaggedError<AssetUnreadableError>("corte/Assets/AssetUnreadableError")(
  "AssetUnreadableError",
  { kind: AssetKind, asset: Schema.String, path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Cannot read the ${this.kind} "${this.asset}": ${this.path}`
  }
}

/**
 * A declared font file isn't a font corte can read: `problem` says what's wrong with it.
 *
 * @category errors
 */
export class NotAFontError extends Schema.TaggedError<NotAFontError>("corte/Assets/NotAFontError")("NotAFontError", {
  asset: Schema.String,
  path: Schema.String,
  problem: Metrics.Problem,
}) {
  override get message(): string {
    return `"${this.asset}" is not a font corte can read (${Metrics.describeProblem(this.problem)}): ${this.path}`
  }
}

/**
 * A declared image isn't a PNG, JPEG, WebP or GIF.
 *
 * @category errors
 */
export class NotAnImageError extends Schema.TaggedError<NotAnImageError>("corte/Assets/NotAnImageError")(
  "NotAnImageError",
  { asset: Schema.String, path: Schema.String },
) {
  override get message(): string {
    return `Image "${this.asset}" must be a PNG, JPEG, WebP or GIF: ${this.path}`
  }
}

/**
 * A video's path names a directory or something else that isn't a file.
 *
 * @category errors
 */
export class NotAFileError extends Schema.TaggedError<NotAFileError>("corte/Assets/NotAFileError")("NotAFileError", {
  asset: Schema.String,
  path: Schema.String,
}) {
  override get message(): string {
    return `The video "${this.asset}" is not a regular file: ${this.path}`
  }
}

/**
 * An image's or a video's key, which a scene names it by, has characters an id can't hold.
 *
 * @category errors
 */
export class InvalidAssetNameError extends Schema.TaggedError<InvalidAssetNameError>(
  "corte/Assets/InvalidAssetNameError",
)("InvalidAssetNameError", { kind: Schema.Literals(["image", "video"]), key: Schema.String }) {
  override get message(): string {
    return `The ${this.kind} name "${this.key}" may only use letters, digits, "_" and "-"`
  }
}

/**
 * Two declared assets have the same key, which a scene names them by: two images, two videos, or
 * one of each.
 *
 * @category errors
 */
export class AssetNameTakenError extends Schema.TaggedError<AssetNameTakenError>("corte/Assets/AssetNameTakenError")(
  "AssetNameTakenError",
  { key: Schema.String, first: AssetKind, second: AssetKind },
) {
  override get message(): string {
    return this.first === this.second
      ? `Two ${this.first}s are both named "${this.key}"`
      : `"${this.key}" names both ${article(this.first)} and ${article(this.second)}`
  }
}

/**
 * A declared video's length couldn't be read: it's missing, or not a video FFmpeg knows.
 *
 * @category errors
 */
export class VideoUnreadableError extends Schema.TaggedError<VideoUnreadableError>("corte/Assets/VideoUnreadableError")(
  "VideoUnreadableError",
  { asset: Schema.String, path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Cannot read the length of video "${this.asset}": ${this.path}`
  }
}

/**
 * FFmpeg failed, with `exitCode`, decoding a declared video into frames.
 *
 * @category errors
 */
export class VideoDecodeError extends Schema.TaggedError<VideoDecodeError>("corte/Assets/VideoDecodeError")(
  "VideoDecodeError",
  { asset: Schema.String, path: Schema.String, exitCode: Schema.Int },
) {
  override get message(): string {
    return `FFmpeg exited with code ${this.exitCode} decoding video "${this.asset}": ${this.path}`
  }
}

/**
 * A declared video decoded to no frames.
 *
 * @category errors
 */
export class NoFramesError extends Schema.TaggedError<NoFramesError>("corte/Assets/NoFramesError")("NoFramesError", {
  asset: Schema.String,
  path: Schema.String,
}) {
  override get message(): string {
    return `Video "${this.asset}" has no frames: ${this.path}`
  }
}

const article = (kind: AssetKind) => (kind === "image" ? "an image" : `a ${kind}`)

/**
 * A declared font, image, video or source of pixels that can't be loaded or drawn.
 *
 * @category errors
 */
export class AssetError extends Schema.TaggedError<AssetError>("corte/Assets/AssetError")("AssetError", {
  reason: Schema.Union([
    NoFontsError,
    NoDefaultFontError,
    UnknownDefaultFontError,
    SameFaceError,
    AssetUnreadableError,
    NotAFontError,
    NotAnImageError,
    NotAFileError,
    InvalidAssetNameError,
    AssetNameTakenError,
    FfmpegUnavailableError,
    VideoUnreadableError,
    VideoDecodeError,
    NoFramesError,
  ]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

type Source = string | URL

/**
 * Everything a composition draws besides its shapes, read once before rendering:
 *
 * ```ts
 * import type { Assets } from "corte"
 *
 * const assets: Assets.Options = {
 *   fonts: {
 *     Inter: new URL("./Inter-SemiBold.otf", import.meta.url),
 *     Mono: new URL("./JetBrainsMono-Medium.ttf", import.meta.url),
 *   },
 *   defaultFont: "Inter",
 *   images: { orbit: new URL("./orbit.png", import.meta.url) },
 *   videos: { crowd: new URL("./crowd.mp4", import.meta.url) },
 * }
 * ```
 *
 * @category models
 */
export interface Options<R = never, E = never> {
  /**
   * Font files by key. Text names a key in `family`; text that names none uses `defaultFont`.
   * Each file is one face, so weights are keys of their own: `{ Inter, "Inter Bold": bold }`.
   */
  readonly fonts: Readonly<Record<string, Source>>
  /** The key for text that names none. Only needed when there is more than one font. */
  readonly defaultFont?: string
  /** PNG, JPEG, WebP or GIF files by id. An image node paints one with `asset: "orbit"`. */
  readonly images?: Readonly<Record<string, Source>>
  /** Video files by id, decoded with FFmpeg. A video node shows one with `asset` and a `time`. */
  readonly videos?: Readonly<Record<string, Source>>
  /**
   * Sources of pixels drawn by code, each under its own name: a `pixels` node names one in `source`.
   * `R` is what they need beyond the platform to get ready, such as `Pixels.Gpu`.
   */
  readonly sources?: ReadonlyArray<Pixels.Source<never, R, E>>
}

/**
 * A declared font file and the face renderers know it by.
 *
 * @category models
 */
export interface FontFile {
  readonly key: string
  readonly face: Metrics.Face
  readonly path: string
  readonly bytes: Uint8Array
}

/**
 * The formats a declared image may have, by MIME type.
 *
 * @category models
 */
export type ImageType = "image/png" | "image/jpeg" | "image/webp" | "image/gif"

/**
 * A declared image, read: its id, its format and its bytes.
 *
 * @category models
 */
export interface Image {
  readonly id: AssetId
  readonly type: ImageType
  readonly bytes: Uint8Array
}

/**
 * A declared video, decoded into JPEG frames at the composition's frame rate the first time a frame
 * is drawn.
 *
 * @category models
 */
export interface Clip {
  readonly id: AssetId
  readonly seconds: number
  readonly frames: number
  /** The JPEG for the frame showing `time` seconds in. */
  readonly frameAt: (time: number) => Effect.Effect<{ readonly index: number; readonly bytes: Uint8Array }, AssetError>
}

/**
 * A composition's assets, loaded: the fonts' metrics and files, the images, the videos and the
 * sources of pixels, ready. `Assets.load` reads them, and the `Assets` service holds them.
 *
 * @category models
 */
export interface Loaded {
  /** The metrics of every declared font, by key: what a sequence hands its shots as `at.fonts`. */
  readonly fonts: Metrics.Fonts
  /** The font files, the default first. */
  readonly files: ReadonlyArray<FontFile>
  readonly images: ReadonlyMap<AssetId, Image>
  readonly videos: ReadonlyMap<AssetId, Clip>
  /** The declared sources of pixels, prepared, by name. */
  readonly sources: ReadonlyMap<string, Pixels.Drawer>
}

/**
 * A composition's loaded assets. `Composition.prepare` loads them once and provides them to its
 * `prepare`.
 *
 * @category services
 */
export class Assets extends Context.Service<Assets, Loaded>()("corte/Assets") {}

const decodeAssetId = Schema.decodeUnknownEffect(AssetId)

const imageType = (bytes: Uint8Array): ImageType | undefined => {
  const starts = (...signature: ReadonlyArray<number>) => signature.every((byte, index) => bytes[index] === byte)
  const ascii = (at: number, text: string) =>
    new TextEncoder().encode(text).every((byte, index) => bytes[at + index] === byte)
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png"
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg"
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif"
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp"
  return undefined
}

const fail = (reason: AssetError["reason"]) => Effect.fail(new AssetError({ reason }))

const pathOf = (source: Source) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    return typeof source === "string" ? path.resolve(source) : yield* path.fromFileUrl(source)
  })

/**
 * Reads the declared fonts: their files, in fallback order (the default first), their faces, and
 * their metrics. Two keys can't hold the same face: renderers couldn't tell them apart.
 *
 * @category loading
 */
export const fonts = Effect.fn("Assets.fonts")(function* ({
  fonts: declared,
  defaultFont,
}: Pick<Options, "fonts" | "defaultFont">) {
  const fs = yield* FileSystem.FileSystem
  const keys = Object.keys(declared)
  const defaultFamily = defaultFont ?? (keys.length === 1 ? keys[0] : undefined)
  if (defaultFamily === undefined) {
    return yield* fail(keys.length === 0 ? new NoFontsError() : new NoDefaultFontError({ fonts: keys }))
  }
  if (!keys.includes(defaultFamily)) {
    return yield* fail(new UnknownDefaultFontError({ font: defaultFamily, fonts: keys }))
  }
  const ordered = [defaultFamily, ...keys.filter((key) => key !== defaultFamily)]
  const files = yield* Effect.forEach(
    ordered,
    Effect.fnUntraced(function* (key) {
      const source = declared[key] ?? ""
      const unreadable = (path: string) => (cause: unknown) =>
        new AssetError({ reason: new AssetUnreadableError({ kind: "font", asset: key, path, cause }) })
      const file = yield* pathOf(source).pipe(Effect.mapError(unreadable(String(source))))
      const bytes = yield* fs.readFile(file).pipe(Effect.mapError(unreadable(file)))
      const metrics = yield* Metrics.parse(bytes, key).pipe(
        Effect.mapError(
          ({ problem }) => new AssetError({ reason: new NotAFontError({ asset: key, path: file, problem }) }),
        ),
      )
      return { key, face: metrics.face, path: file, bytes, metrics }
    }),
  )
  const seen = new Map<string, string>()
  for (const { key, face } of files) {
    const id = `${face.family}/${face.weight}/${face.style}`
    const other = seen.get(id)
    if (other !== undefined) return yield* fail(new SameFaceError({ first: other, second: key, face }))
    seen.set(id, key)
  }
  const measured: Metrics.Fonts = {
    defaultFamily,
    families: Object.fromEntries(files.map(({ key, metrics }) => [key, metrics])),
  }
  return { fonts: measured, files: files.map(({ key, face, path, bytes }): FontFile => ({ key, face, path, bytes })) }
})

const Probe = Schema.Struct({ format: Schema.Struct({ duration: Schema.FiniteFromString }) })
const decodeProbe = Schema.decodeUnknownEffect(Schema.fromJsonString(Probe))

const clip = Effect.fnUntraced(function* (id: AssetId, file: string, { fps, width: maxWidth }: VideoFormat) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const unavailable = (tool: FfmpegUnavailableError["tool"]) => (cause: unknown) =>
    new AssetError({ reason: new FfmpegUnavailableError({ tool, cause }) })
  const json = yield* spawner
    .string(ChildProcess.make("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", file]))
    .pipe(Effect.mapError(unavailable("ffprobe")))
  const probed = yield* decodeProbe(json).pipe(
    Effect.mapError((cause) => new AssetError({ reason: new VideoUnreadableError({ asset: id, path: file, cause }) })),
  )
  const seconds = probed.format.duration
  const frames = Math.max(1, Math.round(seconds * fps))
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: `corte-video-${id}-` })
  // Decoded once, on first use, into the scope's directory; frames outside a render's range are free.
  const extract = yield* Effect.cached(
    spawner
      .exitCode(
        ChildProcess.make("ffmpeg", [
          "-v",
          "error",
          "-nostdin",
          "-y",
          "-i",
          file,
          "-vf",
          `fps=${fps},scale='min(${maxWidth},iw)':-2`,
          "-q:v",
          "3",
          "-start_number",
          "0",
          path.join(directory, "%06d.jpg"),
        ]),
      )
      .pipe(
        Effect.mapError(unavailable("ffmpeg")),
        Effect.flatMap((exitCode) =>
          exitCode === 0 ? Effect.void : fail(new VideoDecodeError({ asset: id, path: file, exitCode })),
        ),
      ),
  )
  const read = (index: number) => fs.readFile(path.join(directory, `${String(index).padStart(6, "0")}.jpg`))
  const frameAt = Effect.fnUntraced(function* (time: number) {
    yield* extract
    // FFmpeg may give a frame or two fewer than the length suggests: hold the last one it wrote.
    for (let index = Math.min(frames - 1, Math.floor(time * fps + 1e-6)); index >= 0; index--) {
      const bytes = yield* read(index).pipe(Effect.option)
      if (bytes._tag === "Some") return { index, bytes: bytes.value }
    }
    return yield* fail(new NoFramesError({ asset: id, path: file }))
  })
  const loaded: Clip = { id, seconds, frames, frameAt }
  return loaded
})

/**
 * The frame rate a composition draws its videos at, and its width, which they are decoded no wider
 * than.
 *
 * @category models
 */
export interface VideoFormat {
  readonly fps: number
  readonly width: number
}

/**
 * Reads the fonts and images and probes the videos, for a composition drawn at `format`.
 *
 * @category loading
 */
export const load = Effect.fn("Assets.load")(function* <R = never, E = never>(
  options: Options<R, E>,
  format: VideoFormat,
) {
  const fs = yield* FileSystem.FileSystem
  const { fonts: measured, files } = yield* fonts(options)
  const images = new Map<AssetId, Image>()
  for (const [name, source] of Object.entries(options.images ?? {})) {
    const id = yield* decodeAssetId(name).pipe(
      Effect.mapError(() => new AssetError({ reason: new InvalidAssetNameError({ kind: "image", key: name }) })),
    )
    const unreadable = (path: string) => (cause: unknown) =>
      new AssetError({ reason: new AssetUnreadableError({ kind: "image", asset: id, path, cause }) })
    const file = yield* pathOf(source).pipe(Effect.mapError(unreadable(String(source))))
    const bytes = yield* fs.readFile(file).pipe(Effect.mapError(unreadable(file)))
    const type = imageType(bytes)
    if (type === undefined) return yield* fail(new NotAnImageError({ asset: id, path: file }))
    images.set(id, { id, type, bytes })
  }
  const videos = new Map<AssetId, Clip>()
  for (const [name, source] of Object.entries(options.videos ?? {})) {
    const id = yield* decodeAssetId(name).pipe(
      Effect.mapError(() => new AssetError({ reason: new InvalidAssetNameError({ kind: "video", key: name }) })),
    )
    if (images.has(id)) return yield* fail(new AssetNameTakenError({ key: id, first: "image", second: "video" }))
    const unreadable = (path: string) => (cause: unknown) =>
      new AssetError({ reason: new AssetUnreadableError({ kind: "video", asset: id, path, cause }) })
    const file = yield* pathOf(source).pipe(Effect.mapError(unreadable(String(source))))
    const info = yield* fs.stat(file).pipe(Effect.mapError(unreadable(file)))
    if (info.type !== "File") return yield* fail(new NotAFileError({ asset: id, path: file }))
    videos.set(id, yield* clip(id, file, format))
  }
  // Each source gets ready once: a 3D source reads its models here.
  const sources = new Map<string, Pixels.Drawer>()
  for (const source of options.sources ?? []) {
    if (sources.has(source.name)) {
      return yield* fail(new AssetNameTakenError({ key: source.name, first: "source", second: "source" }))
    }
    sources.set(source.name, yield* source.prepare)
  }
  const loaded: Loaded = { fonts: measured, files, images, videos, sources }
  return loaded
})

/**
 * Loads assets as the `Assets` service, for the life of the layer.
 *
 * @category layers
 */
export const layer = <R = never, E = never>(options: Options<R, E>, format: VideoFormat) =>
  Layer.effect(Assets, load(options, format))

/**
 * Why assets don't load. A source's own `prepare` may fail with its errors besides.
 *
 * @category errors
 */
export type LoadError = AssetError | Pixels.SourceError
/**
 * What loading assets needs: the file system and paths, processes for FFmpeg, and a scope that what
 * it loads lasts for.
 *
 * @category loading
 */
export type LoadRequirements = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
