import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Pixels from "../pixels.ts"
import { AssetId } from "../scene.ts"
import * as Metrics from "../text/metrics.ts"

export class FontError extends Schema.TaggedError<FontError>()("FontError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export class ImageError extends Schema.TaggedError<ImageError>()("ImageError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export class VideoError extends Schema.TaggedError<VideoError>()("VideoError", {
  message: Schema.String,
  asset: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

type Source = string | URL

/**
 * Everything a composition draws besides its shapes, read once before rendering:
 *
 * ```ts
 * assets: {
 *   fonts: {
 *     Inter: new URL("./Inter-SemiBold.otf", import.meta.url),
 *     Mono: new URL("./JetBrainsMono-Medium.ttf", import.meta.url),
 *   },
 *   defaultFont: "Inter",
 *   images: { orbit: new URL("./orbit.png", import.meta.url) },
 *   videos: { crowd: new URL("./crowd.mp4", import.meta.url) },
 * }
 * ```
 */
export interface Options<R = never> {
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
  readonly sources?: ReadonlyArray<Pixels.Source<never, R>>
}

/** A declared font file and the face renderers know it by. */
export interface FontFile {
  readonly key: string
  readonly face: Metrics.Face
  readonly path: string
  readonly bytes: Uint8Array
}

export type ImageType = "image/png" | "image/jpeg" | "image/webp" | "image/gif"

export interface Image {
  readonly id: AssetId
  readonly type: ImageType
  readonly bytes: Uint8Array
}

/** A declared video, decoded into JPEG frames at the composition's frame rate the first time a frame is drawn. */
export interface Clip {
  readonly id: AssetId
  readonly seconds: number
  readonly frames: number
  /** The JPEG for the frame showing `time` seconds in. */
  readonly frameAt: (time: number) => Effect.Effect<{ readonly index: number; readonly bytes: Uint8Array }, VideoError>
}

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

/** A composition's loaded assets. `Composition.prepare` loads them once and provides them to its `prepare`. */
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

const pathOf = (source: Source) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    return typeof source === "string" ? path.resolve(source) : yield* path.fromFileUrl(source)
  })

/**
 * Reads the declared fonts: their files, in fallback order (the default first), their faces, and
 * their metrics. Two keys can't hold the same face: renderers couldn't tell them apart.
 */
export const fonts = Effect.fn("Assets.fonts")(function* ({
  fonts: declared,
  defaultFont,
}: Pick<Options, "fonts" | "defaultFont">) {
  const fs = yield* FileSystem.FileSystem
  const keys = Object.keys(declared)
  const defaultFamily = defaultFont ?? (keys.length === 1 ? keys[0] : undefined)
  if (defaultFamily === undefined) {
    return yield* new FontError({
      message:
        keys.length === 0
          ? "Declare at least one font in assets.fonts"
          : `Name the defaultFont among ${keys.map((key) => `"${key}"`).join(", ")}`,
    })
  }
  if (!keys.includes(defaultFamily)) {
    return yield* new FontError({ message: `The defaultFont "${defaultFamily}" is not one of assets.fonts` })
  }
  const ordered = [defaultFamily, ...keys.filter((key) => key !== defaultFamily)]
  const files = yield* Effect.forEach(
    ordered,
    Effect.fnUntraced(function* (key) {
      const source = declared[key] ?? ""
      const unreadable = (cause: unknown) =>
        new FontError({ message: `Cannot read the font for "${key}": ${source}`, cause })
      const file = yield* pathOf(source).pipe(Effect.mapError(unreadable))
      const bytes = yield* fs.readFile(file).pipe(Effect.mapError(unreadable))
      const metrics = yield* Metrics.parse(bytes, key).pipe(
        Effect.mapError(
          (cause) => new FontError({ message: `"${key}" is not a font corte can read: ${source}`, cause }),
        ),
      )
      return { key, face: metrics.face, path: file, bytes, metrics }
    }),
  )
  const seen = new Map<string, string>()
  for (const { key, face } of files) {
    const id = `${face.family}/${face.weight}/${face.style}`
    const other = seen.get(id)
    if (other !== undefined) {
      return yield* new FontError({
        message: `"${other}" and "${key}" are the same face (${face.family} ${face.weight} ${face.style}); declare it once`,
      })
    }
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
  const failed = (message: string) => (cause: unknown) => new VideoError({ message, asset: id, cause })
  const probed = yield* spawner
    .string(ChildProcess.make("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", file]))
    .pipe(
      Effect.mapError(failed(`Cannot run ffprobe on video "${id}". Install FFmpeg and make it available on PATH.`)),
      Effect.flatMap((json) => decodeProbe(json)),
      Effect.mapError((cause) =>
        cause instanceof VideoError ? cause : failed(`Cannot read the length of video "${id}": ${file}`)(cause),
      ),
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
        Effect.mapError(failed(`Cannot decode video "${id}" with FFmpeg`)),
        Effect.flatMap((code) =>
          code === 0
            ? Effect.void
            : Effect.fail(
                new VideoError({
                  message: `FFmpeg exited with code ${code} decoding video "${id}": ${file}`,
                  asset: id,
                }),
              ),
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
    return yield* new VideoError({ message: `Video "${id}" has no frames: ${file}`, asset: id })
  })
  const loaded: Clip = { id, seconds, frames, frameAt }
  return loaded
})

/** The frame rate a composition draws its videos at, and its width, which they are decoded no wider than. */
export interface VideoFormat {
  readonly fps: number
  readonly width: number
}

/** Reads the fonts and images and probes the videos, for a composition drawn at `format`. */
export const load = Effect.fn("Assets.load")(function* <R = never>(options: Options<R>, format: VideoFormat) {
  const fs = yield* FileSystem.FileSystem
  const { fonts: measured, files } = yield* fonts(options)
  const images = new Map<AssetId, Image>()
  for (const [name, source] of Object.entries(options.images ?? {})) {
    const id = yield* decodeAssetId(name).pipe(
      Effect.mapError(
        (cause) => new ImageError({ message: `Image id "${name}" may only use letters, digits, "_" and "-"`, cause }),
      ),
    )
    const bytes = yield* pathOf(source).pipe(
      Effect.flatMap((file) => fs.readFile(file)),
      Effect.mapError((cause) => new ImageError({ message: `Cannot read image "${id}": ${source}`, cause })),
    )
    const type = imageType(bytes)
    if (type === undefined) {
      return yield* new ImageError({ message: `Image "${id}" must be a PNG, JPEG, WebP or GIF: ${source}` })
    }
    images.set(id, { id, type, bytes })
  }
  const videos = new Map<AssetId, Clip>()
  for (const [name, source] of Object.entries(options.videos ?? {})) {
    const id = yield* decodeAssetId(name).pipe(
      Effect.mapError(
        (cause) =>
          new VideoError({
            message: `Video id "${name}" may only use letters, digits, "_" and "-"`,
            asset: name,
            cause,
          }),
      ),
    )
    if (images.has(id)) return yield* new VideoError({ message: `"${id}" names both an image and a video`, asset: id })
    const file = yield* pathOf(source).pipe(
      Effect.mapError(
        (cause) => new VideoError({ message: `Invalid path for video "${id}": ${source}`, asset: id, cause }),
      ),
    )
    const info = yield* fs
      .stat(file)
      .pipe(
        Effect.mapError((cause) => new VideoError({ message: `Cannot open video "${id}": ${file}`, asset: id, cause })),
      )
    if (info.type !== "File") {
      return yield* new VideoError({ message: `Video "${id}" is not a regular file: ${file}`, asset: id })
    }
    videos.set(id, yield* clip(id, file, format))
  }
  // Each source gets ready once: a 3D source reads its models here.
  const sources = new Map<string, Pixels.Drawer>()
  for (const source of options.sources ?? []) {
    if (sources.has(source.name)) {
      return yield* new Pixels.SourceFailed({
        source: source.name,
        message: `Two sources of pixels are both named "${source.name}"`,
      })
    }
    sources.set(source.name, yield* source.prepare)
  }
  const loaded: Loaded = { fonts: measured, files, images, videos, sources }
  return loaded
})

/** Loads assets as the `Assets` service, for the life of the layer. */
export const layer = <R = never>(options: Options<R>, format: VideoFormat) =>
  Layer.effect(Assets, load(options, format))

export type LoadError = FontError | ImageError | VideoError | Pixels.SourceFailed
export type LoadRequirements = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
