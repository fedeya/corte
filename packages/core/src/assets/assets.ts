import * as Presentation from "./presentation.ts"
import * as Span from "@corte/runtime/Span"
import type * as Moment from "../moment.ts"
import { ModelsId, Receiving, isResource, type Models, type Receiver } from "../space/resources.ts"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import type * as Path from "effect/Path"
import type * as PlatformError from "effect/PlatformError"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import type * as HttpClient from "effect/http/HttpClient"
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { FfmpegUnavailableError } from "@corte/runtime/Ffmpeg"
import {
  type DecodedSound,
  NoFramesError,
  NoSoundError,
  NotAFileError,
  type Samples,
  SoundDecodeError,
  type SoundFile,
  SoundFileTypeId,
  LottieFeature,
  UnreadableLottieError,
  UnsupportedLottieError,
  VideoDecodeError,
  VideoFile,
  VideoFileTypeId,
  VideoInfo,
  VideoUnreadableError,
} from "@corte/assets/internal/media-files"
import * as Measure from "@corte/runtime/Measure"
import * as Rate from "../time/rate.ts"
import { Faces } from "./faces.ts"
import { AssetId, AssetKind, AssetUnreadableError, location, matches } from "@corte/assets/internal/files"
import {
  lottie as lottieReader,
  media,
  video as videoReader,
  provider,
  readFont,
  readImage as loadImage,
} from "@corte/assets/internal/loader"
import {
  CacheUnwritableError,
  Face,
  FaceNotFoundError,
  type Font,
  FontDownloadError,
  FontFile,
  NotAFontError,
  sameOrigin,
} from "@corte/assets/internal/fonts"
import * as Files from "./files.ts"
import { lottieSources } from "./lottie-sources.ts"
import { UndeclaredAssetError } from "./files.ts"
import {
  type Image,
  ImageFile,
  ImageFileTypeId,
  ImageInfo,
  ImageUseError,
  isLight,
  NoFontsError,
  NotAnImageError,
  Prepared,
  sameImageFonts,
  UnsupportedSvgError,
} from "@corte/assets/internal/images"
import * as Filters from "../pixels/filters.ts"
import * as SourceThreads from "../pixels/threads.ts"
import * as Sources from "../pixels/sources.ts"
import * as Pixels from "../pixels.ts"
import * as Metrics from "../text/metrics.ts"

// Why the assets can't load: each reason names the asset and what was wrong with it.

export { FfmpegUnavailableError }
export {
  type DecodedSound,
  NoFramesError,
  NoSoundError,
  NotAFileError,
  type Samples,
  SoundDecodeError,
  type SoundFile,
  LottieFeature,
  UnreadableLottieError,
  UnsupportedLottieError,
  VideoDecodeError,
  VideoFile,
  VideoInfo,
  VideoUnreadableError,
}
export { model, ModelFile } from "@corte/assets/internal/meshes"
export { isSoundFile, isVideoFile, sound, video } from "@corte/assets/internal/media-files"
export {
  type Font,
  type Image,
  ImageFile,
  ImageInfo,
  ImageUseError,
  NoFontsError,
  NotAnImageError,
  UnsupportedSvgError,
}
export {
  image,
  ImagePoint,
  type ImageType,
  isImageFile,
  isVectorImage,
  type LightImage,
  type LightType,
  type RasterImage,
  type RasterType,
  type VectorImage,
} from "@corte/assets/internal/images"
export {
  AssetKind,
  AssetUnreadableError,
  CacheUnwritableError,
  FaceNotFoundError,
  FontDownloadError,
  FontFile,
  NotAFontError,
  UndeclaredAssetError,
}
export { font, type FontOptions, isFontFile } from "@corte/assets/internal/fonts"

/**
 * Two fonts under different names are the same face, the same family, weight and style: declare it
 * once.
 *
 * @category errors
 */
export class SameFaceError extends Schema.TaggedError<SameFaceError>("corte/Assets/SameFaceError")("SameFaceError", {
  first: Schema.String,
  second: Schema.String,
  face: Face,
}) {
  override get message(): string {
    const { family, weight, style } = this.face
    return `"${this.first}" and "${this.second}" are the same face to corte (${family} ${weight} ${style}), which tells faces apart by family, weight and style alone, not by width or optical size: declare one of them`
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
 * Two declared assets have one name: two images, two videos or one of each, which a scene names
 * them by, or two sound files or two sources of pixels, which a film or a scene finds them by.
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
 * The rate a film's videos are drawn at isn't a frame rate: a whole number of frames a
 * second, or one slowed by 1.001 for NTSC, `30000 / 1001`.
 *
 * @category errors
 */
export class NotAFrameRateError extends Schema.TaggedError<NotAFrameRateError>("corte/Assets/NotAFrameRateError")(
  "NotAFrameRateError",
  /** The rate as it was written, as text: it may be any number, `NaN` included. */
  { fps: Schema.String },
) {
  override get message(): string {
    return `The videos can't be drawn at this rate: ${Rate.problem(Number(this.fps))}`
  }
}

const article = (kind: AssetKind) => (kind === "image" ? "an image" : `a ${kind}`)

/**
 * A declared font, image, video, sound or source of pixels that can't be loaded or drawn.
 *
 * @category errors
 */
export class AssetError extends Schema.TaggedError<AssetError>("corte/Assets/AssetError")("AssetError", {
  reason: Schema.Union([
    NoFontsError,
    FontDownloadError,
    SameFaceError,
    AssetUnreadableError,
    NotAFontError,
    FaceNotFoundError,
    CacheUnwritableError,
    NotAnImageError,
    ImageUseError,
    UnsupportedSvgError,
    NotAFileError,
    InvalidAssetNameError,
    AssetNameTakenError,
    FfmpegUnavailableError,
    VideoUnreadableError,
    VideoDecodeError,
    NoFramesError,
    UnreadableLottieError,
    UnsupportedLottieError,
    NoSoundError,
    SoundDecodeError,
    NotAFrameRateError,
  ]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

/**
 * Files and pixel sources that `Assets.load` prepares for a raw scene. Films get files directly
 * from views and the timeline. Choose `defaultFont` and `fallbackFonts` in `Film.make`.
 *
 * ```ts
 * import { Assets, GoogleFonts } from "corte-video"
 *
 * // A raw scene references its assets by name.
 * export const Crowd = Assets.sound("Crowd", new URL("./crowd.wav", import.meta.url))
 * export const Orbit = Assets.image("Orbit", new URL("./orbit.png", import.meta.url))
 * export const Footage = Assets.video("Footage", new URL("./crowd.mp4", import.meta.url))
 * export const Body = GoogleFonts.Inter()
 * export const Mono = Assets.font("Mono", new URL("./JetBrainsMono-Medium.ttf", import.meta.url))
 *
 * export const assets: Assets.Options = {
 *   fonts: [Body, Mono],
 *   images: [Orbit],
 *   videos: [Footage],
 *   sounds: [Crowd],
 * }
 * ```
 *
 * @category models
 */
export interface Options<Sources extends Pixels.Any = never> {
  /** @internal A raw scene names its faces in the ordered fonts list. */
  readonly defaultFont?: { readonly "For Assets.load put the default face first in fonts": never }
  /** @internal A raw scene names its faces in the ordered fonts list. */
  readonly fallbackFonts?: { readonly "For Assets.load put fallbacks after the default in fonts": never }
  /**
   * The faces text is set in, made with `Assets.font` or `GoogleFonts`: `.style({ font: Bold })`
   * sets text in one. Text that names none is set in the first, and a face that lacks a character
   * falls back to the next. Omit the list to use the default face from the font provider.
   * A film without text still renders when that face is unavailable.
   */
  readonly fonts?: ReadonlyArray<FontFile> | undefined
  /** Image files a raw scene names, made with `Assets.image`. */
  readonly images?: ReadonlyArray<ImageFile> | undefined
  /** Video files a raw scene names, made with `Assets.video`: decoded with FFmpeg, or a Lottie read with velato. */
  readonly videos?: ReadonlyArray<VideoFile> | undefined
  /** Sound files a film's timeline plays, made with `Assets.sound`, decoded with FFmpeg. */
  readonly sounds?: ReadonlyArray<SoundFile> | undefined
  /**
   * For rendering raw Scene data with `Assets.load`. A film's views supply these automatically. A
   * `pixels` node names a `Pixels.source` and a layer's `filters` a `Pixels.filter`. What any of them
   * needs to get ready, such as a service of your own, loading needs,
   * `Pixels.Services<Sources>`, `Sources` being the union of the list's sources, inferred: a
   * plain `Assets.Options` describes files alone. The same one declared twice
   * gets ready once. corte's own filters need no declaring, and their names, `corte/Dither` and the
   * others, are taken.
   */
  readonly sources?: ReadonlyArray<Sources> | undefined
}

/**
 * A zero-based picture number in a video's presentation order. A film frame can
 * show several sources, each with its own numbering. Use `Film.FrameIndex` for
 * the film itself and `VideoFrame.start` to trim a source at a picture.
 *
 * @category models
 */
export const PictureIndex = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("PictureIndex"))
export type PictureIndex = typeof PictureIndex.Type

/**
 * A decoded frame of a video: its zero-based index in file presentation order and its decoded straight
 * RGBA pixels. `width` and `height` are the decoded pixel dimensions (scaled to the film's
 * requested width, which may be smaller than `DecodedVideo.width` and `DecodedVideo.height`).
 *
 * @category models
 */
export interface VideoFrame {
  readonly index: PictureIndex
  /**
   * When this picture starts showing, measured from the start of the file, including
   * any delay before its first picture. Reuse it in `frameAt` or as `Footage.play`'s
   * `from` to start on this picture, even at a variable rate.
   */
  readonly start: Duration.Duration
  readonly width: number
  readonly height: number
  /** Straight RGBA pixels (`width * height * 4`). Shared with the decoder cache: treat as read-only. */
  readonly rgba: Uint8Array
}

/**
 * A declared video: frames of pixels FFmpeg decodes, `RasterVideo`, or a Lottie animation drawn as
 * vectors, `VectorVideo`, as `kind` says.
 *
 * @category models
 */
export type DecodedVideo = RasterVideo | VectorVideo

/**
 * A declared video decoded at its original presentation times, with straight RGBA pixels for drawing.
 *
 * @category models
 */
export interface RasterVideo {
  readonly kind: "raster"
  readonly id: AssetId
  /** The file it was read from, as declared: its path or URL. */
  readonly from: string
  /** Its size in pixels as it's drawn: its first video stream's, turned and stretched as it's shown. */
  readonly width: number
  readonly height: number
  readonly seconds: number
  /** Number of pictures in the first video stream, independent of film rate and audio duration. */
  readonly frames: number
  /** Whether the source video carries an alpha channel. */
  readonly alpha: boolean
  /**
   * Its first sound, decoded the first time it's asked for, as `Footage.play` asks once the film is
   * laid out, lined up with its picture; `undefined` for a file without sound.
   */
  readonly sound: Effect.Effect<Samples, AssetError> | undefined
  /**
   * Decoded straight-RGBA pixels for the frame showing `at` into the video. Each picture holds from its
   * presentation timestamp up to, but excluding, the next, even at a variable rate.
   * Before a delayed first picture, this returns the first picture with its actual
   * positive `start`. After the last starts, this keeps returning it through any audio tail.
   * Takes a `Duration` or span in words (`"2.5 seconds"`, `Duration.seconds(2.5)`); a
   * bare number does not compile because Effect reads numbers as milliseconds. Values outside
   * `[0, seconds)` clamp to the first or last frame. Backed by a decoder bound to the `Scope` that
   * loaded the assets; do not mutate the returned `rgba` buffer.
   */
  readonly frameAt: (at: Moment.Span) => Effect.Effect<VideoFrame, AssetError>
}

/**
 * A declared Lottie animation, read once with velato and drawn as vectors, sharp at any size, at any
 * time: between two of its own frames, its keyframes are worked out for that moment.
 *
 * @category models
 */
export interface VectorVideo {
  readonly kind: "vector"
  readonly id: AssetId
  /** The file it was read from, as declared: its path or URL. */
  readonly from: string
  /** Its composition's size. */
  readonly width: number
  readonly height: number
  /** From its in point to its out point. */
  readonly seconds: number
  /** Its own frames a second, which its keyframes are placed on. */
  readonly fps: number
  /** A Lottie has no sound. */
  readonly sound: undefined
  /**
   * The names of the layers it shows `seconds` into it, front first; a precomposition's are
   * named after it, `Badge › Star`. Before 0, its first frame's; past its end, its last's.
   */
  readonly layersAt: (seconds: number) => ReadonlyArray<string>
}

/**
 * The assets loaded so far. Drawing another frame can add fonts, images, videos, sources or filters.
 * Read `fonts` after building the frame to get the faces it needs.
 *
 * @category models
 */
export interface Loaded {
  /** @internal Resolve calls made by views against this preparation. */
  readonly [Sources.UseId]: Sources.Use
  /** @internal Inspect the models already opened by this film. */
  readonly [ModelsId]?: Models
  /** The metrics of every loaded face. Views see only the fixed fallback list in `Video.Fonts.families`. */
  readonly fonts: Metrics.Fonts
  /** The default face followed by its fallbacks. An SVG inherits these unless given its own fonts. */
  readonly fontStack: ReadonlyArray<Font>
  /** The fallback stack in order, followed by faces used directly. */
  readonly files: ReadonlyArray<Font>
  readonly images: ReadonlyMap<AssetId, Image>
  readonly videos: ReadonlyMap<AssetId, DecodedVideo>
  /** The decoded sound files by name. */
  readonly sounds: ReadonlyMap<string, DecodedSound>
  /** The sources prepared so far, by name. */
  readonly sources: ReadonlyMap<string, Pixels.Drawer>
  /**
   * Filters prepared so far, by name. Views prepare a filter on first use. Include it in
   * `sources` to prepare it up front. Raw scenes can use built-in names without declaring them.
   */
  readonly filters: ReadonlyMap<string, Pixels.FilterDrawer>
}

/**
 * A film's loaded assets. `Film.prepare` provides them to the timeline.
 *
 * @category services
 */
export class Assets extends Context.Service<Assets, Loaded>()("corte-video/Assets") {}

const decodeAssetId = Schema.decodeUnknownEffect(AssetId)

const assetError = (reason: AssetError["reason"]) => new AssetError({ reason })
const fail = (reason: AssetError["reason"]) => Effect.fail(assetError(reason))

/**
 * Reads the declared fonts, their files and their metrics in fallback order, default first.
 * The same font declared twice loads once. A different face under its name fails, as do two
 * names for the same face. When the provider's default is unavailable, a film that declares
 * no font still loads. Only text that needs a font fails, where it's drawn.
 *
 * @category loading
 */
export const fonts = Effect.fn("Assets.fonts")(function* (options: Pick<Options, "fonts">) {
  const { fonts, files } = yield* readFonts(options)
  return { fonts, files: files.map(({ name, face, path, bytes }): Font => ({ name, face, path, bytes })) }
})

type MeasuredFace = Font & { readonly metrics: Metrics.Metrics }
// Only explicit faces own names. A default needs a display key for the
// paragraph engine, and yields it to any file an author gives that name.
const defaultKey = (family: string, explicit: ReadonlyArray<{ readonly name: string }>) => {
  const names = new Set(explicit.map(({ name }) => name.toLowerCase()))
  let name = `${family} (default)`
  for (let i = 2; names.has(name.toLowerCase()); i++) name = `${family} (default ${i})`
  return name
}
const readFonts = Effect.fnUntraced(function* (
  options: Pick<Options, "fonts"> & { readonly [Files.FilmDefaults]?: boolean },
  openFace: typeof readFace = readFace,
) {
  const given = options.fonts ?? []
  const implicit = options[Files.FilmDefaults] ?? given.length === 0
  let defaultName: string | undefined
  let unavailable: string | undefined
  let first: MeasuredFace | undefined
  if (implicit) {
    const { defaultFace, unavailable: explain } = yield* provider
    // Only a failed download can leave a film without its default. A corrupt font still fails.
    const name = options[Files.FilmDefaults] ? defaultKey(defaultFace.name, given) : defaultFace.name
    const opened = yield* openFace({ ...defaultFace, name }).pipe(Effect.result)
    if (Result.isSuccess(opened)) {
      defaultName = defaultFace.name
      first = opened.success
    } else {
      if (opened.failure.reason._tag !== "FontDownloadError") return yield* opened.failure
      unavailable = explain(opened.failure.reason)
    }
  }
  const files = yield* readFaces(given, openFace)
  if (first !== undefined) files.unshift(first)
  const measured =
    files.length === 0
      ? Metrics.empty(unavailable)
      : yield* measureFaces(files, files.length, undefined, defaultName !== undefined)
  const origins = new Map(given.map((font) => [font.name, font.origin]))
  return { fonts: measured, files, origins, defaultName }
})

// SVGs own a separate family namespace. They need the files and names, without
// creating a second paragraph engine or registering faces with other views.
const readFaces = Effect.fnUntraced(function* (declared: ReadonlyArray<FontFile>, openFace: typeof readFace) {
  const byName = new Map<string, FontFile>()
  for (const font of declared) {
    const other = byName.get(font.name)
    if (other === undefined) byName.set(font.name, font)
    else if (!sameOrigin(other.origin, font.origin)) {
      return yield* fail(new AssetNameTakenError({ key: font.name, first: "font", second: "font" }))
    }
  }
  return yield* Effect.forEach([...byName.values()], openFace)
})

const readFace = Effect.fnUntraced(function* (font: FontFile) {
  const { name, origin } = font
  const { source, path, bytes } = yield* readFont(font, Metrics.namesOf).pipe(Effect.mapError(assetError))
  const metrics = yield* Metrics.parse(bytes, origin).pipe(
    Effect.mapError(
      (cause) =>
        new AssetError({
          reason:
            cause._tag === "FontMetricsError"
              ? new NotAFontError({ asset: name, path: source, problem: cause.problem })
              : new AssetUnreadableError({ kind: "font", asset: name, path: source, cause }),
        }),
    ),
  )
  return { name, face: metrics.face, path, bytes, metrics }
})

const measureFaces = Effect.fnUntraced(function* (
  files: ReadonlyArray<MeasuredFace>,
  fallbackCount: number,
  unavailable?: string,
  implicit = false,
) {
  const seen = new Map<string, string>()
  for (const { name, face } of implicit ? files.slice(1) : files) {
    const id = `${face.family}/${face.weight}/${face.style}`
    const other = seen.get(id)
    if (other !== undefined) return yield* fail(new SameFaceError({ first: other, second: name, face }))
    seen.set(id, name)
  }
  const first = files[0]
  const measured =
    first === undefined
      ? Metrics.empty()
      : yield* Metrics.prepare(files, fallbackCount, unavailable).pipe(
          Effect.mapError(
            (cause) =>
              new AssetError({
                reason: new AssetUnreadableError({ kind: "font", asset: first.name, path: first.path, cause }),
              }),
          ),
        )
  return measured
})

/**
 * The film format used to plan video decoding. Raster pictures keep their original timestamps.
 *
 * @category models
 */
export interface VideoFormat {
  /** Film frames per second, such as 30 or 30000 / 1001. Used to predict which pictures to read ahead. */
  readonly fps: number
  /** Maximum width of a decoded picture in pixels. */
  readonly width: number
}

/**
 * Reads the fonts and images, indexes video presentation times and decodes sounds for a film
 * drawn at `format`. Raster pictures are read on demand. Changing the film rate changes read-ahead
 * predictions and leaves the source frame count and indices intact.
 *
 * @category loading
 */
export function load<Sources extends Pixels.Any = never>(
  options: Options<Sources>,
  format: VideoFormat,
): Effect.Effect<
  Loaded,
  LoadError | PlatformError.PlatformError | Pixels.Error<Sources>,
  LoadRequirements | Pixels.Services<Sources>
>
// What a list of sources needs is the union of what each one does, which the signature above reads
// from their union; here they're read as one Source, as TypeScript can't read a type parameter's R.
// tests/source-requirements.test.ts checks the signature above against what loading does.
export function load<R, E>(
  options: Options<Sources.Any<E, R>>,
  format: VideoFormat,
): Effect.Effect<Loaded, LoadError | PlatformError.PlatformError | E, LoadRequirements | R> {
  return loadAll(options, format)
}

const loadAll = Effect.fn("Assets.load")(function* <R, E>(options: Options<Sources.Any<E, R>>, format: VideoFormat) {
  const openFace = Sources.memoize(readFace)
  const { fonts: measured, files, origins, defaultName } = yield* readFonts(options, openFace)
  const implicit = defaultName !== undefined
  const faces = [...files]
  let current = measured
  const writing = yield* Semaphore.make(1)
  const addFace = Effect.fnUntraced(function* (font: FontFile) {
    const held = origins.get(font.name)
    if (held !== undefined) {
      if (sameOrigin(held, font.origin)) return
      return yield* fail(new AssetNameTakenError({ key: font.name, first: "font", second: "font" }))
    }
    const face = yield* openFace(font)
    const updated = [...faces, face]
    const first = faces[0]
    if (implicit && first !== undefined && first.name === font.name) {
      updated[0] = { ...first, name: defaultKey(defaultName, updated.slice(1)) }
    }
    const next = yield* measureFaces(updated, files.length, measured.unavailable, implicit)
    origins.set(font.name, font.origin)
    if (first !== undefined && updated[0] !== undefined) faces[0] = updated[0]
    faces.push(face)
    current = next
  })
  const images = new Map<AssetId, Image>()
  const videos = new Map<AssetId, DecodedVideo>()
  const readImage = Effect.fnUntraced(function* (handle: ImageFile) {
    const id = yield* decodeAssetId(handle.name).pipe(
      Effect.mapError(() => new AssetError({ reason: new InvalidAssetNameError({ kind: "image", key: handle.name }) })),
    )
    if (videos.has(id)) return yield* fail(new AssetNameTakenError({ key: id, first: "video", second: "image" }))
    const declared = images.get(id)
    // A name is one file: the same file declared twice, even as two values, is loaded once, and
    // another under its name takes it.
    if (declared !== undefined && matches(declared, handle.file) && sameImageFonts(declared, handle)) {
      return
    }
    if (declared !== undefined) {
      return yield* fail(new AssetNameTakenError({ key: id, first: "image", second: "image" }))
    }
    const image = yield* loadImage(id, handle, files, (fonts) => readFaces(fonts, openFace)).pipe(
      Effect.mapError((reason) => (reason instanceof AssetError ? reason : new AssetError({ reason }))),
    )
    images.set(id, image)
  })
  const readVideo = Effect.fnUntraced(function* (handle: VideoFile) {
    const id = yield* decodeAssetId(handle.name).pipe(
      Effect.mapError(() => new AssetError({ reason: new InvalidAssetNameError({ kind: "video", key: handle.name }) })),
    )
    const declared = videos.get(id)
    if (declared !== undefined && matches(declared, handle.file)) return
    if (declared !== undefined) {
      return yield* fail(new AssetNameTakenError({ key: id, first: "video", second: "video" }))
    }
    if (images.has(id)) return yield* fail(new AssetNameTakenError({ key: id, first: "image", second: "video" }))
    const reading = yield* media
    const file = yield* reading.regularFile("video", handle).pipe(Effect.mapError(assetError))
    if (yield* reading.lottieAt(id, file).pipe(Effect.mapError(assetError))) {
      const bytes = yield* (yield* FileSystem.FileSystem)
        .readFile(file)
        .pipe(
          Effect.mapError((cause) =>
            assetError(new AssetUnreadableError({ kind: "video", asset: id, path: file, cause })),
          ),
        )
      const {
        handle: prepared,
        source,
        ...lottie
      } = yield* (yield* lottieReader)
        .read(id, file, bytes)
        .pipe(
          Effect.mapError(assetError),
          Effect.withSpan(Measure.preparing.video, { attributes: { [Measure.name]: id } }),
        )
      const vector: VectorVideo = { kind: "vector", id, ...location(handle.file), ...lottie, sound: undefined }
      lottieSources.set(vector, source)
      videos.set(id, Object.assign(vector, { [Prepared]: prepared }))
      return
    }
    const fps = Rate.snap(format.fps)
    if (fps === undefined) return yield* fail(new NotAFrameRateError({ fps: String(format.fps) }))
    const { frame, sound, indexAt, plan, ...info } = yield* (yield* videoReader)
      .readVideo(handle, id, file, { fps, width: format.width })
      .pipe(
        Effect.mapError(assetError),
        Effect.withSpan(Measure.preparing.video, { attributes: { [Measure.name]: id } }),
      )
    const raster: RasterVideo = {
      kind: "raster",
      ...info,
      sound: sound?.pipe(Effect.mapError(assetError)),
      frameAt: (at) =>
        Effect.suspend(() => {
          const duration = Span.durationOf(at, "frameAt")
          const time = Duration.isFinite(duration) ? Duration.toSeconds(duration) : info.seconds
          return frame(time).pipe(
            Effect.map(({ index, start, ...pixels }) => ({
              index: PictureIndex.make(index),
              start: Duration.seconds(start),
              ...pixels,
            })),
            Effect.mapError(assetError),
          )
        }),
    }
    videos.set(id, Object.assign(raster, { [Presentation.Key]: { indexAt, plan } }))
  })
  for (const handle of options.images ?? []) yield* readImage(handle)
  for (const handle of options.videos ?? []) yield* readVideo(handle)
  const sounds = new Map<string, DecodedSound>()
  const readSound = Effect.fnUntraced(function* (sound: SoundFile) {
    const declared = sounds.get(sound.name)
    // The same file declared twice is one file; another under its name takes it.
    if (declared?.file === sound) return
    if (declared !== undefined) {
      return yield* fail(new AssetNameTakenError({ key: sound.name, first: "sound", second: "sound" }))
    }
    sounds.set(
      sound.name,
      yield* (yield* media)
        .readSound(sound)
        .pipe(
          Effect.mapError(assetError),
          Effect.withSpan(Measure.preparing.sound, { attributes: { [Measure.name]: sound.name } }),
        ),
    )
  })
  for (const sound of options.sounds ?? []) yield* readSound(sound)
  // Each source and filter gets ready once: a 3D source reads its models here. The same value
  // declared twice is one; another under its name takes it, and corte's own filters take theirs.
  const spatial: Receiver = {}
  const sources = new Map<string, Pixels.Drawer>()
  const filters = new Map<string, Pixels.FilterDrawer>()
  const declared = new Map<string, Pixels.Any>()
  const kindOf = (made: Pixels.Any) => (Pixels.isFilter(made) ? "filter" : "source")
  // A render's threads, when it has them: each of the film's own sources goes there once it's slow,
  // and the thread prepares it from the film by its name. corte's own filters, declared by
  // no film, stay here.
  const threads = yield* SourceThreads.Threads
  const install = Effect.fnUntraced(function* <Extra, Failure>(made: Sources.Any<Failure, Extra>) {
    const native = Filters.byName.get(made.name)
    if (native !== undefined && native.filter !== made) {
      return yield* fail(new AssetNameTakenError({ key: made.name, first: "filter", second: kindOf(made) }))
    }
    const first = declared.get(made.name)
    if (first === made) return
    if (first !== undefined) {
      return yield* fail(new AssetNameTakenError({ key: made.name, first: kindOf(first), second: kindOf(made) }))
    }
    declared.set(made.name, made)
    const preparing = Effect.withSpan(Measure.preparing.source, { attributes: { [Measure.name]: made.name } })
    const moving = native === undefined ? threads : undefined
    if (Pixels.isFilter(made)) {
      const drawer = yield* made[Sources.PrepareId].pipe(preparing)
      filters.set(made.name, moving === undefined ? drawer : SourceThreads.spreadFilter(moving, made.name, drawer))
    } else {
      const drawer = yield* made[Sources.PrepareId].pipe(
        Effect.provideService(Faces, faces),
        Effect.provideService(Receiving, spatial),
        preparing,
      )
      sources.set(made.name, moving === undefined ? drawer : SourceThreads.spreadSource(moving, made.name, drawer))
    }
  })
  for (const made of options.sources ?? []) yield* install(made)
  const context = yield* Effect.context<LoadRequirements>()
  // Two frames may ask for distinct values naming the same file at once. Reserve
  // the name before the first read, then share that read for the life of this film.
  const opening = new Map<string, Effect.Effect<void, AssetError>>()
  // An image goes where its format can: light to a sky, pixels to a surface or the frame, and
  // vectors to the frame.
  type ImageUse = ImageUseError["use"]
  const open = Effect.fnUntraced(function* (file: ImageFile | VideoFile, use: ImageUse = "image") {
    const kind = ImageFileTypeId in file ? "image" : "video"
    const other = kind === "image" ? "video" : "image"
    let ready = opening.get(file.name)
    if (ready === undefined) {
      const read: Effect.Effect<void, AssetError, LoadRequirements> =
        ImageFileTypeId in file ? readImage(file) : readVideo(file)
      const shared = yield* Effect.cached(read.pipe(Effect.provide(context)))
      ready = opening.get(file.name) ?? shared
      opening.set(file.name, ready)
    }
    yield* ready
    const held: ReadonlyMap<string, Image | DecodedVideo> = ImageFileTypeId in file ? images : videos
    if (!held.has(file.name)) {
      return yield* fail(new AssetNameTakenError({ key: file.name, first: other, second: kind }))
    }
    const found = yield* heldIn({ images, videos }, file)
    if ("seconds" in found) return
    const { type } = found
    const fits = isLight(type) ? use === "panorama" : type !== "image/svg+xml" || use === "image"
    if (!fits && (isLight(type) || type === "image/svg+xml")) {
      return yield* fail(new ImageUseError({ asset: file.name, type, use }))
    }
  })
  const use: Sources.Use = Sources.memoize((made: Sources.Bound): ReturnType<Sources.Use> => {
    if (isResource(made)) {
      if (spatial.accept === undefined) {
        return Effect.fail(
          new Pixels.SourceError({
            source: "corte/Space",
            reason: new Pixels.InvalidParamsError({ issue: "A spatial resource needs a world" }),
          }),
        )
      }
      // A picture read from a file is the film's image of that name, as one drawn flat is.
      const accepted = spatial.accept(made).pipe(Effect.provide(context))
      const { data } = made
      return (data.kind === "texture" || data.kind === "normalMap" || data.kind === "panorama") &&
        ImageFileTypeId in data.value
        ? Effect.andThen(open(data.value, data.kind), accepted)
        : accepted
    }
    if (ImageFileTypeId in made || VideoFileTypeId in made) return open(made)
    if (SoundFileTypeId in made) return readSound(made).pipe(Effect.provide(context))
    if ("origin" in made) return addFace(made).pipe(writing.withPermits(1), Effect.provide(context))
    return install<never, never>(made).pipe(Effect.provide(context))
  })
  const loaded: Loaded = {
    get fonts() {
      return current
    },
    fontStack: files,
    files: faces,
    images,
    videos,
    sounds,
    sources,
    filters,
    [Sources.UseId]: use,
    [ModelsId]: (name) => spatial.model?.(name),
  }
  return loaded
})

/** The image or video `file` names, as `loaded` holds it. */
const heldIn = (
  loaded: Pick<Loaded, "images" | "videos">,
  file: ImageFile | VideoFile,
): Effect.Effect<Image | DecodedVideo, UndeclaredAssetError> =>
  ImageFileTypeId in file ? Files.declared("image", loaded.images, file) : Files.declared("video", loaded.videos, file)

/**
 * What an image or video contains, read on first use: an image's size, a video's size as it's drawn
 * and its length. A film's timeline reads it to lay out what draws the file, and gives it to a view
 * as props, `ImageInfo` and `VideoInfo` being Schemas: `const { width, height } = yield*
 * Assets.info(Logo)`. In a film, preparation reads the file between timeline runs. With
 * `Assets.load` alone, include the file in its options. A missing entry there or a different
 * file or SVG font list under the same name fails with `UndeclaredAssetError`.
 *
 * @category loading
 */
export function info(file: ImageFile): Effect.Effect<ImageInfo, UndeclaredAssetError, Assets>
export function info(file: VideoFile): Effect.Effect<VideoInfo, UndeclaredAssetError, Assets>
export function info(file: ImageFile | VideoFile): Effect.Effect<ImageInfo | VideoInfo, UndeclaredAssetError, Assets>
export function info(file: ImageFile | VideoFile): Effect.Effect<ImageInfo | VideoInfo, UndeclaredAssetError, Assets> {
  return Effect.flatMap(Assets, (loaded) => heldIn(loaded, file)).pipe(
    Effect.map((found): ImageInfo | VideoInfo =>
      "seconds" in found
        ? {
            width: found.width,
            height: found.height,
            length: Duration.seconds(found.seconds),
            sound: found.sound !== undefined,
          }
        : { width: found.width, height: found.height },
    ),
    Effect.withSpan("Assets.info"),
  )
}

/**
 * Loads assets as the `Assets` service, for the life of the layer.
 *
 * @category layers
 */
export const layer = <Sources extends Pixels.Any = never>(
  options: Options<Sources>,
  format: VideoFormat,
): Layer.Layer<
  Assets,
  LoadError | PlatformError.PlatformError | Pixels.Error<Sources>,
  Exclude<LoadRequirements, Scope.Scope> | Pixels.Services<Sources>
> => Layer.effect(Assets, load(options, format))

/**
 * Why assets don't load. A source's own `prepare` may fail with its errors besides.
 *
 * @category errors
 */
export type LoadError = AssetError | Pixels.SourceError
/**
 * What loading assets needs: the file system and paths, processes for FFmpeg, HTTP for remote
 * faces not yet in corte's cache, and a scope that what it loads lasts for. The `corte`
 * command provides them all; a program of its own provides `FetchHttpClient.layer` besides its
 * platform's services.
 *
 * @category loading
 */
export type LoadRequirements =
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | HttpClient.HttpClient
  | Scope.Scope
