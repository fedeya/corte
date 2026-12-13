import { Receiving, isResource, type Receiver } from "../internal/space-resources.ts"
import * as Arr from "effect/Array"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import type * as PlatformError from "effect/PlatformError"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Exit from "effect/Exit"
import * as Stream from "effect/Stream"
import * as Pull from "effect/Pull"
import * as Semaphore from "effect/Semaphore"
import type * as Types from "effect/Types"
import * as ChildProcess from "effect/process/ChildProcess"
import type * as HttpClient from "effect/http/HttpClient"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { imageSize } from "image-size"
import { FfmpegUnavailableError } from "../internal/ffmpeg.ts"
import { FrameIndex } from "../internal/frame.ts"
import * as Measure from "../internal/measure.ts"
import * as Rate from "../internal/rate.ts"
import * as Fonts from "../internal/fonts.ts"
import { FontDownloadError, isFontFile, FontFile } from "../internal/fonts.ts"
import * as Files from "../internal/files.ts"
import { ImageFileTypeId, UndeclaredAssetError } from "../internal/files.ts"
import * as Vector from "../internal/vector.ts"
import * as FontFiles from "../internal/font-files.ts"
import type * as Timeline from "../internal/timeline.ts"
import * as Filters from "../internal/filters.ts"
import * as SourceThreads from "../internal/source-threads.ts"
import * as Sources from "../internal/sources.ts"
import * as Pixels from "../pixels.ts"
import type * as Sound from "../sound.ts"
import { AssetId } from "../scene.ts"
import * as Metrics from "../text/metrics.ts"

// Why the assets can't load: each reason names the asset and what was wrong with it.

export { FfmpegUnavailableError }
export { FontDownloadError, FontFile, isFontFile, UndeclaredAssetError }

/**
 * What kind of file an asset is.
 *
 * @category models
 */
export const AssetKind = Schema.Literals(["font", "image", "video", "sound", "source", "filter"])
export type AssetKind = typeof AssetKind.Type

/**
 * An SVG image draws text, and there is no font to set it in: the film declares none, and Google's
 * Inter, which it would be set in, didn't download. Connect once, declare a font, or export the
 * SVG's text as paths. `asset` is the image, `path` its file.
 *
 * @category errors
 */
export class NoFontsError extends Schema.TaggedError<NoFontsError>("corte/Assets/NoFontsError")("NoFontsError", {
  asset: Schema.String,
  path: Schema.String,
}) {
  override get message(): string {
    return `The SVG "${this.asset}" (${this.path}) draws text, and there is no font to set it in: connect once to download Google's Inter, give Assets.image a fonts list, or export its text as paths`
  }
}

/**
 * Two fonts under different names are the same face, the same family, weight and style: declare it
 * once.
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
    return `"${this.first}" and "${this.second}" are the same face to corte (${family} ${weight} ${style}), which tells faces apart by family, weight and style alone, not by width or optical size: declare one of them`
  }
}

/**
 * A declared font, image, video or sound couldn't be read from its path.
 *
 * @category errors
 */
export class AssetUnreadableError extends Schema.TaggedError<AssetUnreadableError>("corte/Assets/AssetUnreadableError")(
  "AssetUnreadableError",
  { kind: AssetKind, asset: Schema.String, path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    const file = `Cannot read the ${this.kind} "${this.asset}": ${this.path}`
    if (this.kind === "font" && Predicate.isTagged(this.cause, "NativeNotInstalledError")) {
      return `${file}. The Skia native addon is missing. Reinstall corte with its optional dependencies.`
    }
    if (this.kind === "font" && Predicate.isTagged(this.cause, "NativeLoadError")) {
      return `${file}. The Skia native addon could not open or is out of date. Run corte doctor to check the installation.`
    }
    return file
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
 * corte couldn't write the font it made from a declared one (a WOFF or WOFF2 unwrapped, a
 * collection's face cut out) into its cache: `$CORTE_CACHE`, else `$XDG_CACHE_HOME/corte`, else
 * `~/.cache/corte`. The font itself is fine.
 *
 * @category errors
 */
export class CacheUnwritableError extends Schema.TaggedError<CacheUnwritableError>("corte/Assets/CacheUnwritableError")(
  "CacheUnwritableError",
  { asset: Schema.String, path: Schema.optionalKey(Schema.String), cause: Schema.Defect() },
) {
  override get message(): string {
    const where = this.path === undefined ? "" : ` (${this.path})`
    return `corte couldn't write the font "${this.asset}" into its cache${where}: set CORTE_CACHE to a folder it can write to`
  }
}

/**
 * A declared font file doesn't hold the face asked for: a collection of faces (TTC, OTC) declared
 * without `face`, which says which of them to use, or a `face` the file holds no face by. `faces`
 * lists the faces it holds, by their full and PostScript names.
 *
 * @category errors
 */
export class FaceNotFoundError extends Schema.TaggedError<FaceNotFoundError>("corte/Assets/FaceNotFoundError")(
  "FaceNotFoundError",
  {
    asset: Schema.String,
    path: Schema.String,
    face: Schema.optionalKey(Schema.String),
    faces: Schema.Array(Schema.Struct({ full: Schema.String, postscript: Schema.optionalKey(Schema.String) })),
  },
) {
  override get message(): string {
    const faces = this.faces
      .map(({ full, postscript }) => (postscript === undefined ? `"${full}"` : `"${full}" (${postscript})`))
      .join(", ")
    const first = this.faces[0]?.full ?? "…"
    return this.face === undefined
      ? `"${this.asset}" is a collection of ${this.faces.length} faces, ${this.path}: say which with Assets.font("${this.asset}", file, { face: "${first}" }), by its full or PostScript name. Its faces: ${faces}`
      : `"${this.asset}" asks for the face "${this.face}", which ${this.path} doesn't hold. Its faces, by full and PostScript name: ${faces}`
  }
}

/**
 * A declared image isn't a PNG, JPEG, WebP, GIF or SVG, nor an HDR or EXR panorama.
 *
 * @category errors
 */
export class NotAnImageError extends Schema.TaggedError<NotAnImageError>("corte/Assets/NotAnImageError")(
  "NotAnImageError",
  { asset: Schema.String, path: Schema.String },
) {
  override get message(): string {
    return `Image "${this.asset}" must be a PNG, JPEG, WebP, GIF or SVG, or an HDR or EXR panorama for a 3D sky: ${this.path}`
  }
}

/**
 * A declared image was used where its format can't go. `use` is where: drawn flat by `h.image`
 * (`image`), laid on a 3D surface (`texture`, `normalMap`), or all round a 3D world (`panorama`).
 * An HDR or an EXR holds light brighter than white, which only a sky's panorama keeps. An SVG has
 * no pixels of its own for a surface or a sky.
 *
 * @category errors
 */
export class ImageUseError extends Schema.TaggedError<ImageUseError>("corte/Assets/ImageUseError")("ImageUseError", {
  asset: Schema.String,
  type: Schema.Literals(["image/svg+xml", "image/vnd.radiance", "image/x-exr"]),
  use: Schema.Literals(["image", "texture", "normalMap", "panorama"]),
}) {
  override get message(): string {
    if (this.type === "image/svg+xml") {
      return `Image "${this.asset}" is an SVG, which has no pixels of its own for a 3D ${this.use === "panorama" ? "sky" : "surface"}: draw it with h.image inside Video.texture({ width, height }, …) and paint the surface with that, or export it as a PNG`
    }
    const format = this.type === "image/x-exr" ? "EXR" : "HDR"
    return this.use === "image"
      ? `Image "${this.asset}" is an ${format}, light for a 3D sky that h.image can't draw: give it to a world's sky as its panorama, or export it as a PNG`
      : `Image "${this.asset}" is an ${format}, which holds light brighter than white and would clip as a ${this.use === "normalMap" ? "normal map" : "texture"}: give it to a world's sky as its panorama, or export it as a PNG`
  }
}

/**
 * A declared SVG a film can't draw. `kind` says what kind of problem: usvg can't read it or a
 * picture in it (`unreadable`), it links to a picture outside it, which a film doesn't fetch
 * (`linked`), it has what a film doesn't draw, such as a `<foreignObject>` (`unsupported`), usvg
 * would draw nothing of what it has (`dropped`), or it has no size (`sizeless`). `detail` says what
 * it is and what to change.
 *
 * @category errors
 */
export class UnsupportedSvgError extends Schema.TaggedError<UnsupportedSvgError>("corte/Assets/UnsupportedSvgError")(
  "UnsupportedSvgError",
  {
    asset: Schema.String,
    path: Schema.String,
    kind: Schema.Literals(["unreadable", "linked", "unsupported", "dropped", "sizeless"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `The SVG "${this.asset}" can't be drawn: ${this.detail}: ${this.path}`
  }
}

/**
 * A video's or a sound's path names a directory or something else that isn't a file.
 *
 * @category errors
 */
export class NotAFileError extends Schema.TaggedError<NotAFileError>("corte/Assets/NotAFileError")("NotAFileError", {
  kind: Schema.Literals(["video", "sound"]),
  asset: Schema.String,
  path: Schema.String,
}) {
  override get message(): string {
    return `The ${this.kind} "${this.asset}" is not a regular file: ${this.path}`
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

/**
 * A declared sound file has no sound FFmpeg can read in it: it's a picture, a font or text, or a
 * video without sound.
 *
 * @category errors
 */
export class NoSoundError extends Schema.TaggedError<NoSoundError>("corte/Assets/NoSoundError")("NoSoundError", {
  asset: Schema.String,
  path: Schema.String,
}) {
  override get message(): string {
    return `The sound "${this.asset}" has no sound FFmpeg can read in it: ${this.path}`
  }
}

/**
 * FFmpeg failed, with `exitCode`, decoding a declared sound file into samples.
 *
 * @category errors
 */
export class SoundDecodeError extends Schema.TaggedError<SoundDecodeError>("corte/Assets/SoundDecodeError")(
  "SoundDecodeError",
  { asset: Schema.String, path: Schema.String, exitCode: Schema.Int },
) {
  override get message(): string {
    return `FFmpeg exited with code ${this.exitCode} decoding sound "${this.asset}": ${this.path}`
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

type Source = string | URL

/**
 * A font file, TTF, OTF, WOFF or WOFF2, for a film to set text in: one face, under a name.
 * Pass it directly to `.style({ font: Brand })` or `Text.layout`. If an SVG names the face in
 * `font-family`, pass it to `Assets.image` in `{ fonts: [Brand] }` under that name. For example, a face named
 * `Arial` sets the SVG’s `font-family="Arial"` text, whatever the file holds.
 * Google Fonts' faces come from `GoogleFonts`. A web page's own font, WOFF or WOFF2, is unwrapped
 * into corte's cache when the assets load.
 *
 * A collection of faces (TTC, OTC), as Noto's CJK fonts are, needs `face`: which of them, by its
 * full or PostScript name ("Noto Sans CJK JP Bold", "NotoSansCJKjp-Bold"), as CSS's `local()`
 * names one. Without it, or with a name the file holds no face by, loading fails with
 * `FaceNotFoundError`, which lists the faces. On a file of one face, `face` checks it's the one.
 *
 * ```ts
 * import { Assets, Video } from "corte-video"
 *
 * export const Brand = Assets.font("Brand", new URL("./Brand-Bold.otf", import.meta.url))
 * export const Kanji = Assets.font("Kanji", new URL("./NotoSansCJK.ttc", import.meta.url), {
 *   face: "Noto Sans CJK JP Bold",
 * })
 *
 * export const Title = Video.view({
 *   name: "Title",
 *   view: (h) => h.label.style({ font: Brand, fontSize: 72 }).children("corte"),
 * })
 * ```
 *
 * @category constructors
 */
export const font = (name: string, file: Source, options?: FontOptions): FontFile =>
  Fonts.make(name, { _tag: "File", file, ...(options?.face === undefined ? {} : { face: options.face }) })

/**
 * How `Assets.font` reads its file.
 *
 * @category models
 */
export interface FontOptions {
  /**
   * Which face of the file, by its full or PostScript name ("Helvetica Bold", "Helvetica-Bold"):
   * needed for a collection of faces (TTC, OTC); on a file of one face, checked against it.
   */
  readonly face?: string | undefined
}

/**
 * An image file a film draws. Its name identifies the file and, for an SVG, the ordered
 * list of fonts supplied with it. It's loaded on first use by a view or the timeline. Use this Schema for a view’s props and
 * draw the file with `h.image.source(Logo)`.
 *
 * @category models
 */
export const ImageFile = Schema.Struct({
  [ImageFileTypeId]: Schema.Literal(ImageFileTypeId),
  name: Schema.String,
  file: Files.FileSource,
  /** When present, the SVG resolves text exclusively from these faces, default first. */
  fonts: Schema.optionalKey(Schema.NonEmptyArray(FontFile)),
})
export type ImageFile = typeof ImageFile.Type

/**
 * Whether a value is an `Assets.ImageFile`.
 *
 * @category guards
 */
export const isImageFile = Schema.is(ImageFile)

/**
 * An image file, a PNG, JPEG, WebP, GIF or SVG, for a film to draw. An SVG, a logo or an
 * icon, is drawn as vectors, sharp at any size. For SVG text, pass `{ fonts: [Brand, Body] }`
 * to give that image its own families, default first. Omit or leave empty to inherit the film's
 * default and fallback faces. Raster images ignore this option. An SVG linking to a picture
 * outside it fails to load with `UnsupportedSvgError`. Make it once, as a value,
 * and draw it with `h.image.source(Logo)`. To read its size in the timeline use
 * `yield* Assets.info(Logo)`. The film opens the file on first use, even when the first frame
 * you draw is halfway through a shot. Its name uses letters, digits, `_` and `-`. Within a film,
 * one name identifies one file and one SVG font list. Give two versions of the same logo
 * different names. A conflict fails with `UndeclaredAssetError`.
 *
 * The same value paints a 3D surface, as a material's `texture` or `normalMap`, and an HDR or
 * an EXR, light brighter than white, is a 3D sky's panorama. A format where it can't go fails
 * with `ImageUseError`, which says where it goes: an SVG on a surface, an HDR drawn flat.
 *
 * ```ts
 * import { Assets, Film, Video } from "corte-video"
 * import { Effect } from "effect"
 *
 * const Logo = Assets.image("Logo", new URL("./logo.png", import.meta.url))
 *
 * const Card = Video.view({
 *   name: "Card",
 *   view: (h) =>
 *     h.image
 *       .source(Logo)
 *       .geometry({ align: "center", width: 600, height: 600 })
 *       .style({ fit: "contain" }),
 * })
 *
 * export default Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   timeline: () => Film.shot(Card, Effect.sleep("2 seconds")),
 * }).pipe(Film.entry)
 * ```
 *
 * @category constructors
 */
export const image = (
  name: string,
  file: Source,
  options?: { readonly fonts?: ReadonlyArray<FontFile> | undefined },
): ImageFile => ({
  [ImageFileTypeId]: ImageFileTypeId,
  name,
  file,
  ...(options?.fonts !== undefined && Arr.isReadonlyArrayNonEmpty(options.fonts) ? { fonts: options.fonts } : {}),
})

const VideoFileTypeId = "~corte/Assets/VideoFile"

/**
 * A video file a film draws frames of: its name, which its frames name it by, and its file.
 * The film probes it on first use by a view or the timeline. Use this Schema for a view’s props
 * and draw the file with
 * `h.video.source(Demo).time(seconds)`.
 *
 * @category models
 */
export const VideoFile = Schema.Struct({
  [VideoFileTypeId]: Schema.Literal(VideoFileTypeId),
  name: Schema.String,
  file: Files.FileSource,
})
export type VideoFile = typeof VideoFile.Type

/**
 * Whether a value is an `Assets.VideoFile`.
 *
 * @category guards
 */
export const isVideoFile = Schema.is(VideoFile)

/**
 * A video file, anything FFmpeg reads, for a film to draw frames of. Make it once, as a
 * value, and draw a frame of it,
 * `h.video.source(Demo).time(seconds)`. Read its size and length in the timeline with
 * `yield* Assets.info(Demo)`. A clip of it, its picture and its sound together, is
 * `Footage.play`'s, which a view draws with `h.video.clip`.
 *
 * @category constructors
 */
export const video = (name: string, file: Source): VideoFile => ({ [VideoFileTypeId]: VideoFileTypeId, name, file })

const SoundFileTypeId = "~corte/Assets/SoundFile"

/**
 * A sound file a film's timeline plays: its name, its file, its role in the mix, and points by name
 * inside it that a placement lines up, as a track's `drop`. The film decodes it
 * on the first call to `Sound.play` or `Sound.loop`.
 *
 * `Point` is the points it names, as `Sound.Sound`'s: `Assets.SoundFile` alone is any sound file.
 *
 * @category models
 */
export interface SoundFile<in Point extends string = never> {
  readonly [SoundFileTypeId]: { readonly _Point: Types.Contravariant<Point> }
  readonly name: string
  readonly file: Source
  readonly role: Timeline.Role
  readonly points: ReadonlyMap<string, Duration.Duration>
}

/**
 * Whether a value is an `Assets.SoundFile`.
 *
 * @category guards
 */
export const isSoundFile = (u: unknown): u is SoundFile => Predicate.hasProperty(u, SoundFileTypeId)

/** Points by name, from a sound's start: never `start` or `end`, which every sound has. */
type Points = Readonly<Record<string, Duration.Input>> & { readonly start?: never; readonly end?: never }
interface SoundOptions {
  readonly role?: Timeline.Role | undefined
  readonly points?: Points | undefined
}

/**
 * A sound file, for a film's timeline to play: a track, a recording, an effect from a library,
 * anything FFmpeg reads. Effects unless `role` says. Play it with `Sound.play(Track, { sync: "drop" })`
 * or `Sound.loop(Track)`. A recording plays as a sound, not as a line: only what a voice says is
 * captioned.
 *
 * ```ts
 * import { Assets, Film, Sound, Video } from "corte-video"
 * import { Effect } from "effect"
 *
 * // A track whose drop, 12.4 seconds in, lands on the title.
 * const Track = Assets.sound("Track", new URL("./track.mp3", import.meta.url), {
 *   role: "music",
 *   points: { drop: "12.4 seconds" },
 * })
 *
 * const Dark = Video.view({ name: "Dark", view: (h) => h.group() })
 * const Title = Video.view({
 *   name: "Title",
 *   view: (h) =>
 *     h.label
 *       .geometry({ align: "center" })
 *       .style({ fontSize: 120, textAlign: "center" })
 *       .children("Drop"),
 * })
 *
 * export default Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       const track = yield* Sound.play(Track)
 *       yield* Film.shot(Dark, Film.until(track.at("drop")))
 *       yield* Film.shot(Title, Effect.sleep("3 seconds"))
 *     }),
 * }).pipe(Film.entry)
 * ```
 *
 * A film finds each sound by its name, so a file and a sound made in code don't share one.
 *
 * @category constructors
 */
export const sound = <const O extends SoundOptions = Record<never, never>>(
  name: string,
  file: Source,
  options?: O & Types.NoExcessProperties<SoundOptions, O>,
): SoundFile<[O] extends [{ readonly points: infer P }] ? Extract<keyof P, string> : never> => ({
  [SoundFileTypeId]: { _Point: identity },
  name,
  file,
  role: options?.role ?? "effects",
  points: new Map(Object.entries(options?.points ?? {}).map(([point, at]) => [point, Duration.fromInputUnsafe(at)])),
})

const identity = <A>(a: A) => a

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
   * falls back to the next. Left out, text is set in Google's Inter, which the first film to load
   * on a machine downloads into corte's cache: a film without text needs no font, so when the
   * download fails it renders all the same.
   */
  readonly fonts?: ReadonlyArray<FontFile> | undefined
  /** Image files a raw scene names, made with `Assets.image`. */
  readonly images?: ReadonlyArray<ImageFile> | undefined
  /** Video files a raw scene names, made with `Assets.video`, decoded with FFmpeg. */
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
 * A declared font, loaded: its name, the face renderers know it by, and its file, which for a WOFF,
 * a WOFF2 or a collection is the file of one face made from it in corte's cache.
 *
 * @category models
 */
export interface Font {
  readonly name: string
  readonly face: Metrics.Face
  readonly path: string
  readonly bytes: Uint8Array
}

/**
 * The formats a declared image may have, by MIME type.
 *
 * @category models
 */
export type ImageType = RasterType | "image/svg+xml" | LightType

/**
 * The formats of a picture of light, brighter than white where the place was: a Radiance HDR or
 * an OpenEXR, by MIME type.
 *
 * @category models
 */
export type LightType = "image/vnd.radiance" | "image/x-exr"

/**
 * The formats of an image made of pixels, by MIME type.
 *
 * @category models
 */
export type RasterType = "image/png" | "image/jpeg" | "image/webp" | "image/gif"

/**
 * A declared image, read: its id, the file it was read from, its format, its size and its bytes. A
 * raster's size is in pixels. An SVG's is its root's `width` and `height`, or its viewBox's, in its
 * own units: a 24 by 24 icon is drawn as big as the box it's given.
 *
 * @category models
 */
export type Image = RasterImage | VectorImage | LightImage

interface ImageFields {
  readonly id: AssetId
  /** The file it was read from, as declared: its path or URL. None for a picture made in memory. */
  readonly from?: string
  readonly width: number
  readonly height: number
  readonly bytes: Uint8Array
}

/**
 * An image made of pixels: a PNG, JPEG, WebP or GIF.
 *
 * @category models
 */
export interface RasterImage extends ImageFields {
  readonly type: RasterType
}

/**
 * A picture of light: an HDR or an EXR, as HDRI sites give panoramas. A 3D world's sky reads its
 * file. It holds no bytes here, as no flat element draws it.
 *
 * @category models
 */
export interface LightImage extends Omit<ImageFields, "bytes"> {
  readonly type: LightType
}

const VectorImageTypeId = Symbol.for("corte-video/Assets/VectorImage")

/**
 * Whether `u` is a loaded `VectorImage` prepared by `Assets.load`.
 *
 * @category guards
 */
export const isVectorImage = (u: unknown): u is VectorImage => Predicate.hasProperty(u, VectorImageTypeId)

/**
 * An SVG image, parsed once by `Assets.load` and prepared as reusable vector artwork.
 *
 * @category models
 */
export interface VectorImage extends Omit<ImageFields, "from"> {
  readonly [VectorImageTypeId]: typeof VectorImageTypeId
  /** The file it was read from, as declared: its path or URL. */
  readonly from: string
  readonly type: "image/svg+xml"
  /** The faces available to this SVG, in order, including the aliases it uses. */
  readonly fonts: ReadonlyArray<Font>
  /** @internal Compare the requested faces even when the image was passed through shot props. */
  readonly [Files.SvgFonts]: ReadonlyArray<FontFile>
  /**
   * The font families its text asks for that are neither the name of one of the SVG's fonts
   * nor a face of one, which it draws in the default font instead: `corte check` names them. A
   * family a font is named by is drawn in that font: `GoogleFonts.Arimo({ name: "Arial" })` draws a
   * logo's Arial in Arimo, which has its metrics.
   */
  readonly missingFonts: ReadonlyArray<string>
}

/**
 * A decoded frame of a video: its index at the film's frame rate and its decoded straight
 * RGBA pixels. `width` and `height` are the decoded pixel dimensions (scaled to the film's
 * requested width, which may be smaller than `DecodedVideo.width` and `DecodedVideo.height`).
 *
 * @category models
 */
export interface VideoFrame {
  readonly index: FrameIndex
  readonly width: number
  readonly height: number
  /** Straight RGBA pixels (`width * height * 4`). Shared with the decoder cache: treat as read-only. */
  readonly rgba: Uint8Array
}

/**
 * A declared video decoded at the film's frame rate, with straight RGBA pixels for drawing.
 *
 * @category models
 */
export interface DecodedVideo {
  readonly id: AssetId
  /** The file it was read from, as declared: its path or URL. */
  readonly from: string
  /** Its size in pixels as it's drawn: its first video stream's, turned and stretched as it's shown. */
  readonly width: number
  readonly height: number
  readonly seconds: number
  readonly frames: number
  /** Whether the source video carries an alpha channel. */
  readonly alpha: boolean
  /**
   * Its first sound, decoded the first time it's asked for, as `Footage.play` asks once the film is
   * laid out, lined up with its picture; `undefined` for a file without sound.
   */
  readonly sound: Effect.Effect<Samples, AssetError> | undefined
  /**
   * Decoded straight-RGBA pixels for the frame showing `at` into the video, at the film's
   * frame rate. Takes a `Duration` or span in words (`"2.5 seconds"`, `Duration.seconds(2.5)`); a
   * bare number does not compile because Effect reads numbers as milliseconds. Values outside
   * `[0, seconds)` clamp to the first or last frame. Backed by a decoder bound to the `Scope` that
   * loaded the assets; do not mutate the returned `rgba` buffer.
   */
  readonly frameAt: (at: Exclude<Duration.Input, number | bigint>) => Effect.Effect<VideoFrame, AssetError>
}

/**
 * Sound decoded: its samples, a channel each, at its own rate.
 *
 * @category models
 */
export interface Samples {
  readonly sampleRate: number
  readonly channels: Sound.Channels
}

/**
 * A declared sound file, decoded: its samples, a channel each, at the file's own rate.
 *
 * @category models
 */
export interface DecodedSound extends Samples {
  readonly file: SoundFile
  readonly path: string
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

const imageType = (bytes: Uint8Array): RasterType | LightType | undefined => {
  const starts = (...signature: ReadonlyArray<number>) => signature.every((byte, index) => bytes[index] === byte)
  const ascii = (at: number, text: string) =>
    new TextEncoder().encode(text).every((byte, index) => bytes[at + index] === byte)
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png"
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg"
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif"
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp"
  if (ascii(0, "#?RADIANCE") || ascii(0, "#?RGBE")) return "image/vnd.radiance"
  if (starts(0x76, 0x2f, 0x31, 0x01)) return "image/x-exr"
  return undefined
}

// A Radiance picture's size is the line after its header's blank one, its rows first as
// FFmpeg reads them: "-Y 1024 +X 2048".
const radianceSize = (bytes: Uint8Array) => {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096))
  const found = /\n\n[-+]Y (\d+) [-+]X (\d+)\n/.exec(head)
  return found === null ? undefined : { width: Number(found[2]), height: Number(found[1]) }
}
// An OpenEXR's header is a list of attributes, each a name, a type and a size before its value.
// Its `dataWindow` holds the corners of the pixels it has, both included.
const exrSize = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const text = (at: number) => {
    const end = bytes.indexOf(0, at)
    return end < 0 ? undefined : { value: new TextDecoder("latin1").decode(bytes.subarray(at, end)), next: end + 1 }
  }
  let at = 8
  while (at < bytes.length) {
    const name = text(at)
    if (name === undefined || name.value === "") return undefined
    const type = text(name.next)
    if (type === undefined || type.next + 4 > bytes.length) return undefined
    const size = view.getInt32(type.next, true)
    const value = type.next + 4
    if (name.value === "dataWindow" && type.value === "box2i" && value + 16 <= bytes.length) {
      const [left, top, right, bottom] = [0, 4, 8, 12].map((offset) => view.getInt32(value + offset, true))
      if (left === undefined || top === undefined || right === undefined || bottom === undefined) return undefined
      return { width: right - left + 1, height: bottom - top + 1 }
    }
    at = value + size
  }
  return undefined
}
const lightSize = (bytes: Uint8Array, type: LightType) => {
  const size = type === "image/x-exr" ? exrSize(bytes) : radianceSize(bytes)
  return size !== undefined && size.width > 0 && size.height > 0 ? size : undefined
}
const isLight = (type: ImageType): type is LightType => type === "image/vnd.radiance" || type === "image/x-exr"

const fail = (reason: AssetError["reason"]) => Effect.fail(new AssetError({ reason }))

const pathOf = (source: Source) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    return typeof source === "string" ? path.resolve(source) : yield* path.fromFileUrl(source)
  })

// Whether a failure is one of a font file's, unwrapped or cut out, rather than an AssetError.
const isUnwrapFailure = (failure: unknown): failure is FontFiles.UnwrapFailure =>
  Predicate.isTagged(failure, "Malformed") || Predicate.isTagged(failure, "Unwritable")

// Which of the faces a file holds, by their names, `face` names, by its full or PostScript name,
// case aside: the only one of a file of one face when `face` is left out.
const faceOf = Effect.fnUntraced(function* (
  asset: string,
  path: string,
  face: string | undefined,
  names: ReadonlyArray<Metrics.FontNames | undefined>,
) {
  const wanted = face?.toLowerCase()
  const found =
    wanted === undefined
      ? names.length === 1
        ? 0
        : -1
      : names.findIndex((named) => named?.full?.toLowerCase() === wanted || named?.postscript?.toLowerCase() === wanted)
  if (found !== -1) return found
  return yield* new AssetError({
    reason: new FaceNotFoundError({
      asset,
      path,
      ...(face === undefined ? {} : { face }),
      // Every face, one without a full name by its PostScript name or its place.
      faces: names.map((named, index) => ({
        full: named?.full ?? named?.postscript ?? `face ${index + 1}`,
        ...(named?.full === undefined || named.postscript === undefined ? {} : { postscript: named.postscript }),
      })),
    }),
  })
})

/**
 * Reads the declared fonts, in fallback order (the default first): their files, downloading Google
 * faces into corte's cache, their faces and their metrics. One name is one face: the same font
 * declared twice loads once, and another under its name fails. Two names can't hold the same face:
 * renderers couldn't tell them apart. A film that declares none gets Google's Inter; when it can't
 * be downloaded, the film loads without a font, and only text fails, where it's drawn.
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
const defaultKey = (explicit: ReadonlyArray<{ readonly name: string }>) => {
  const names = new Set(explicit.map(({ name }) => name.toLowerCase()))
  let name = "Inter (default)"
  for (let i = 2; names.has(name.toLowerCase()); i++) name = `Inter (default ${i})`
  return name
}
const readFonts = Effect.fnUntraced(function* (
  options: Pick<Options, "fonts"> & { readonly [Files.FilmDefaults]?: boolean },
  openFace: typeof readFace = readFace,
) {
  const given = options.fonts ?? []
  const implicit = options[Files.FilmDefaults] ?? given.length === 0
  let declared = given
  let unavailable: string | undefined
  if (implicit) {
    // A local face called Inter must not collide with the implicit Google face.
    const name = options[Files.FilmDefaults] ? defaultKey(given) : Fonts.googleName(Fonts.defaultFace)
    const fetched = yield* Fonts.google(Fonts.googleName(Fonts.defaultFace), Fonts.defaultFace).pipe(Effect.result)
    if (Result.isSuccess(fetched)) {
      declared = [Fonts.make(name, { _tag: "Google", ...Fonts.defaultFace }), ...given]
    } else {
      // A configured fallback still sets unstyled text when Inter is offline.
      unavailable = String(fetched.failure.cause)
    }
  }
  const files = yield* readFaces(declared, openFace)
  const hasImplicit = implicit && unavailable === undefined
  const measured =
    files.length === 0 ? Metrics.empty(unavailable) : yield* measureFaces(files, files.length, undefined, hasImplicit)
  const origins = new Map(given.map((font) => [font.name, font.origin]))
  return { fonts: measured, files, origins, implicit: hasImplicit }
})

// SVGs own a separate family namespace. They need the files and names, without
// creating a second paragraph engine or registering faces with other views.
const readFaces = Effect.fnUntraced(function* (declared: ReadonlyArray<FontFile>, openFace: typeof readFace) {
  const byName = new Map<string, FontFile>()
  for (const font of declared) {
    const other = byName.get(font.name)
    if (other === undefined) byName.set(font.name, font)
    else if (!Files.sameOrigin(other.origin, font.origin)) {
      return yield* fail(new AssetNameTakenError({ key: font.name, first: "font", second: "font" }))
    }
  }
  return yield* Effect.forEach([...byName.values()], openFace)
})

const readFace = Effect.fnUntraced(function* ({ name, origin }: FontFile) {
  const fs = yield* FileSystem.FileSystem
  const unreadable = (path: string) => (cause: unknown) =>
    new AssetError({ reason: new AssetUnreadableError({ kind: "font", asset: name, path, cause }) })
  const file =
    origin._tag === "File"
      ? yield* pathOf(origin.file).pipe(Effect.mapError(unreadable(String(origin.file))))
      : yield* Fonts.google(name, origin).pipe(Effect.mapError((reason) => new AssetError({ reason })))
  const read = yield* fs.readFile(file).pipe(Effect.mapError(unreadable(file)))
  const notAFont = (problem: Metrics.Problem) =>
    new AssetError({ reason: new NotAFontError({ asset: name, path: file, problem }) })
  const failed = (failure: FontFiles.UnwrapFailure) =>
    failure._tag === "Malformed"
      ? notAFont("Malformed")
      : new AssetError({
          reason: new CacheUnwritableError({
            asset: name,
            ...(failure.path === undefined ? {} : { path: failure.path }),
            cause: failure.cause,
          }),
        })
  // A web font unwrapped, and a collection's face cut out, into a file of one face in corte's
  // cache: renderers read that.
  const face = origin._tag === "File" ? origin.face : undefined
  const { path, bytes } = yield* Effect.gen(function* () {
    const kind = FontFiles.container(read)
    const unwrapped =
      kind === "woff" || kind === "woff2"
        ? yield* FontFiles.kept(
            kind,
            yield* FontFiles.hashOf(read),
            kind === "woff" ? FontFiles.unwrapWoff(read) : FontFiles.unwrapWoff2(read),
          )
        : { path: file, bytes: read }
    // A WOFF2 may hold a collection too.
    if (FontFiles.container(unwrapped.bytes) !== "collection") {
      if (face !== undefined) {
        const named = yield* Metrics.namesOf(unwrapped.bytes, 0).pipe(Effect.mapError(unreadable(file)))
        yield* faceOf(name, file, face, [named])
      }
      return unwrapped
    }
    // Only the face chosen is copied out. Skrifa reads the names in place in the collection.
    const directories = yield* FontFiles.directories(unwrapped.bytes)
    const names = yield* Effect.forEach(directories, (_, index) =>
      Metrics.namesOf(unwrapped.bytes, index).pipe(Effect.mapError(unreadable(file))),
    )
    const index = yield* faceOf(name, file, face, names)
    const hash = yield* FontFiles.hashOf(unwrapped.bytes)
    return yield* FontFiles.kept(
      "collection",
      `${hash}-${index}`,
      FontFiles.faceAt(unwrapped.bytes, directories[index] ?? 0),
    )
  }).pipe(Effect.catchIf(isUnwrapFailure, (failure) => Effect.fail(failed(failure))))
  const metrics = yield* Metrics.parse(bytes, origin).pipe(
    Effect.mapError((cause) => (cause._tag === "FontMetricsError" ? notAFont(cause.problem) : unreadable(file)(cause))),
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

const Probe = Schema.Struct({
  format: Schema.Struct({ duration: Schema.FiniteFromString, start_time: Schema.optionalKey(Schema.String) }),
  streams: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        width: Schema.Int,
        height: Schema.Int,
        start_time: Schema.optionalKey(Schema.String),
        pix_fmt: Schema.optionalKey(Schema.String),
        codec_name: Schema.optionalKey(Schema.String),
        tags: Schema.optionalKey(Schema.Struct({ alpha_mode: Schema.optionalKey(Schema.String) })),
        sample_aspect_ratio: Schema.optionalKey(Schema.String),
        side_data_list: Schema.optionalKey(
          Schema.Array(Schema.Struct({ rotation: Schema.optionalKey(Schema.Finite) })),
        ),
      }),
    ),
  ),
})

// A video stream's size as FFmpeg decodes it: stretched by its pixels' aspect ratio, and turned a
// quarter or three when it's tagged to be shown so, as a phone's portrait clips are.
const shown = (stream: NonNullable<(typeof Probe.Type)["streams"]>[number]) => {
  const [across = 1, down = 1] = (stream.sample_aspect_ratio ?? "1:1").split(":").map(Number)
  const stretch = across > 0 && down > 0 ? across / down : 1
  const width = Math.round(stream.width * stretch)
  const rotation = stream.side_data_list?.find((side) => side.rotation !== undefined)?.rotation ?? 0
  const turned = Math.abs(Math.round(rotation / 90)) % 2 === 1
  return turned ? { width: stream.height, height: width } : { width, height: stream.height }
}
const decodeProbe = Schema.decodeUnknownEffect(Schema.fromJsonString(Probe))

// A pixel format with an alpha channel, as FFmpeg names them.
const alphaFormat = /^(yuva|rgba|bgra|argb|abgr|ya[0-9]|gbrap|rgba64|bgra64)/
// VP8 and VP9 in WebM keep alpha in a side stream only libvpx decodes, which FFmpeg's own decoders
// drop: the libvpx decoder for the stream's codec, when it has alpha.
const alphaDecoder = (stream: NonNullable<(typeof Probe.Type)["streams"]>[number]) =>
  stream.tags?.alpha_mode !== "1"
    ? undefined
    : stream.codec_name === "vp9"
      ? "libvpx-vp9"
      : stream.codec_name === "vp8"
        ? "libvpx"
        : undefined

// Nearby requests share an FFmpeg cursor. A seek starts on a reproducible two-second boundary.
const windowSeconds = 2
const videoCacheBytes = 32 * 1024 * 1024

const decodeVideo = Effect.fnUntraced(function* (
  handle: VideoFile,
  id: AssetId,
  file: string,
  { fps: written, width: maxWidth }: VideoFormat,
) {
  // Its frames are picked at the film's rate, exactly: decoded as a film's video is.
  const fps = Rate.snap(written)
  if (fps === undefined) return yield* fail(new NotAFrameRateError({ fps: String(written) }))
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const unavailable = (tool: FfmpegUnavailableError["tool"]) => (cause: unknown) =>
    new AssetError({ reason: new FfmpegUnavailableError({ tool, cause }) })
  const json = yield* spawner
    .string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "format=duration,start_time:stream=codec_name,width,height,start_time,pix_fmt,sample_aspect_ratio:stream_tags=alpha_mode:stream_side_data=rotation",
        "-of",
        "json",
        file,
      ]),
    )
    .pipe(Effect.mapError(unavailable("ffprobe")))
  const probed = yield* decodeProbe(json).pipe(
    Effect.mapError((cause) => new AssetError({ reason: new VideoUnreadableError({ asset: id, path: file, cause }) })),
  )
  // A file with sound and no picture has no frames to draw.
  const stream = probed.streams?.[0]
  if (stream === undefined) return yield* fail(new NoFramesError({ asset: id, path: file }))
  const seconds = probed.format.duration
  const frames = Math.max(1, Math.round(seconds * fps))
  const libvpx = alphaDecoder(stream)
  const alpha = libvpx !== undefined || alphaFormat.test(stream.pix_fmt ?? "")
  const display = shown(stream)
  const width = Math.max(1, Math.min(display.width, maxWidth))
  const height = Math.max(1, Math.round((display.height * width) / display.width))
  const stride = width * height * 4
  const keep = Math.max(1, Math.min(120, Math.floor(videoCacheBytes / stride)))
  const window = Math.max(1, Math.round(windowSeconds * fps))
  const scope = yield* Effect.scope
  const lock = yield* Semaphore.make(1)
  const cache = new Map<number, Uint8Array>()
  const start = Effect.fnUntraced(function* (first: number, owner: Scope.Closeable) {
    const handle = yield* spawner
      .spawn(
        ChildProcess.make(
          "ffmpeg",
          [
            "-v",
            "error",
            "-nostdin",
            ...(libvpx === undefined ? [] : ["-c:v", libvpx]),
            "-noaccurate_seek",
            "-ss",
            (first / fps).toFixed(6),
            "-i",
            file,
            "-map",
            "0:v:0",
            "-vf",
            `fps=${Rate.ratio(fps)}:start_time=0,scale=${width}:${height}`,
            "-pix_fmt",
            "rgba",
            "-f",
            "rawvideo",
            "pipe:1",
          ],
          { killSignal: "SIGKILL" },
        ),
      )
      .pipe(Scope.provide(owner), Effect.mapError(unavailable("ffmpeg")))
    const pull = yield* Stream.toPull(handle.stdout).pipe(Scope.provide(owner))
    // Stop a decoder blocked on a full output pipe before releasing its stream reader.
    yield* Scope.addFinalizer(owner, handle.kill({ killSignal: "SIGKILL" }).pipe(Effect.ignore))
    let chunks: ReadonlyArray<Uint8Array> = []
    let chunk = 0,
      offset = 0
    const read = Effect.fnUntraced(function* () {
      const rgba = new Uint8Array(stride)
      let filled = 0
      while (filled < stride) {
        if (chunk >= chunks.length) {
          const next = yield* pull.pipe(
            Pull.catchDone(() => Effect.undefined),
            Effect.mapError(unavailable("ffmpeg")),
          )
          if (next === undefined) {
            const code = yield* handle.exitCode.pipe(Effect.mapError(unavailable("ffmpeg")))
            if (code !== 0 || filled !== 0) {
              return yield* fail(new VideoDecodeError({ asset: id, path: file, exitCode: code }))
            }
            return undefined
          }
          chunks = next
          chunk = 0
          offset = 0
        }
        const bytes = chunks[chunk]
        if (bytes === undefined) continue
        const n = Math.min(bytes.byteLength - offset, stride - filled)
        rgba.set(bytes.subarray(offset, offset + n), filled)
        filled += n
        offset += n
        if (offset === bytes.byteLength) {
          chunk++
          offset = 0
        }
      }
      return rgba
    })
    return { next: first, read, owner }
  })
  let cursor: Effect.Success<ReturnType<typeof start>> | undefined
  const stop = Effect.suspend(() => {
    const old = cursor
    cursor = undefined
    return old === undefined ? Effect.void : Scope.close(old.owner, Exit.void)
  })
  const frameAt = (at: Exclude<Duration.Input, number | bigint>) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const duration = Duration.fromInputUnsafe(at)
        const time = Duration.isFinite(duration) ? Duration.toSeconds(duration) : seconds
        let index = Math.min(frames - 1, Math.max(0, Math.floor(time * fps + 1e-6)))
        while (index >= 0) {
          const saved = cache.get(index)
          if (saved !== undefined) return { index: FrameIndex.make(index), width, height, rgba: saved }
          if (cursor === undefined || cursor.next > index || index - cursor.next >= window) {
            yield* stop
            const owner = yield* Scope.fork(scope)
            cursor = yield* start(Math.floor(index / window) * window, owner).pipe(
              Effect.onError(() => Scope.close(owner, Exit.void)),
            )
          }
          while (cursor.next <= index) {
            const bytes = yield* cursor.read()
            if (bytes === undefined) {
              index = cursor.next - 1
              yield* stop
              break
            }
            const n = cursor.next++
            cache.set(n, bytes)
            if (cache.size > keep) {
              const oldest = cache.keys().next().value
              if (oldest !== undefined) cache.delete(oldest)
            }
            if (n === index) return { index: FrameIndex.make(n), width, height, rgba: bytes }
          }
        }
        return yield* fail(new NoFramesError({ asset: id, path: file }))
      }).pipe(Effect.onError(() => stop)),
    )
  // Its sound, when it has one, starts where its stream does in the file: its frames are counted
  // from the file's start, as seeking counts them, and its picture's stream may start later.
  // Decoded once, when it's asked for, with what loading had: its files last only as long as reading them.
  const audio = yield* probeSound(file, unavailable)
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner>()
  const sound =
    audio === undefined
      ? undefined
      : yield* Effect.cached(
          decodeSamples(id, file, audio, {
            kind: "video",
            lead: startOf(audio.start_time) - startOf(probed.format.start_time),
          }).pipe(Effect.scoped, Effect.provideContext(services)),
        )
  const loaded: DecodedVideo = {
    id,
    ...Files.location(handle.file),
    ...shown(stream),
    seconds,
    frames,
    alpha,
    sound,
    frameAt,
  }
  return loaded
})

// Where a stream starts, in seconds, as ffprobe prints it: "N/A" when the container doesn't say, at 0.
const startOf = (startTime: string | undefined) => {
  const seconds = Number(startTime)
  return Number.isFinite(seconds) ? seconds : 0
}

// ffprobe prints no streams for a file it can't read, as a font or text.
const SoundProbe = Schema.Struct({
  streams: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        sample_rate: Schema.FiniteFromString,
        channels: Schema.Int,
        start_time: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
})
const decodeSoundProbe = Schema.decodeUnknownEffect(Schema.fromJsonString(SoundProbe))
type SoundStream = NonNullable<(typeof SoundProbe.Type)["streams"]>[number]

// A file's first sound stream, as ffprobe reads it: none for a file without one, or one it can't read.
const probeSound = Effect.fnUntraced(function* (
  file: string,
  unavailable: (tool: FfmpegUnavailableError["tool"]) => (cause: unknown) => AssetError,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const json = yield* spawner
    .string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=sample_rate,channels,start_time",
        "-of",
        "json",
        file,
      ]),
    )
    .pipe(Effect.mapError(unavailable("ffprobe")))
  const probed = yield* Effect.option(decodeSoundProbe(json))
  return Option.isSome(probed) ? probed.value.streams?.[0] : undefined
})

// A file's first sound, decoded with FFmpeg into 32-bit floats at its own rate: mono stays mono, and
// more than two channels are mixed down to two. `lead` is how many seconds it starts after the
// file's picture: its samples are moved by as much, so they line up with it.
const decodeSamples = Effect.fnUntraced(function* (
  asset: string,
  file: string,
  stream: SoundStream,
  { kind, lead }: { readonly kind: "video" | "sound"; readonly lead: number },
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const unavailable = (tool: FfmpegUnavailableError["tool"]) => (cause: unknown) =>
    new AssetError({ reason: new FfmpegUnavailableError({ tool, cause }) })
  const sampleRate = Math.round(stream.sample_rate)
  const count = stream.channels === 1 ? 1 : 2
  const directory = yield* fs
    .makeTempDirectoryScoped({ prefix: "corte-sound-" })
    .pipe(
      Effect.mapError(
        (cause) => new AssetError({ reason: new AssetUnreadableError({ kind, asset, path: file, cause }) }),
      ),
    )
  const output = path.join(directory, "samples.f32")
  const exitCode = yield* spawner
    .exitCode(
      ChildProcess.make("ffmpeg", [
        "-v",
        "error",
        "-nostdin",
        "-y",
        "-i",
        file,
        "-map",
        "0:a:0",
        "-ac",
        String(count),
        "-f",
        "f32le",
        "-c:a",
        "pcm_f32le",
        output,
      ]),
    )
    .pipe(Effect.mapError(unavailable("ffmpeg")))
  if (exitCode !== 0) {
    return yield* new AssetError({ reason: new SoundDecodeError({ asset, path: file, exitCode }) })
  }
  const bytes = yield* fs
    .readFile(output)
    .pipe(
      Effect.mapError(
        (cause) => new AssetError({ reason: new AssetUnreadableError({ kind, asset, path: output, cause }) }),
      ),
    )
  // Interleaved little-endian floats, a frame of `count` samples at a time, moved by its lead: a
  // sound that starts after the picture waits in silence, one that starts before it loses as much.
  const shift = Math.round(lead * sampleRate)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoded = Math.floor(bytes.byteLength / (4 * count))
  const frames = Math.max(0, decoded + shift)
  const left = new Float32Array(frames)
  const right = new Float32Array(count === 2 ? frames : 0)
  for (let frame = Math.max(0, -shift); frame < decoded; frame++) {
    left[frame + shift] = view.getFloat32(frame * 4 * count, true)
    if (count === 2) right[frame + shift] = view.getFloat32(frame * 8 + 4, true)
  }
  const samples: Samples = { sampleRate, channels: count === 2 ? [left, right] : [left] }
  return samples
})

// A sound file's first sound, decoded: a file without one is no sound file.
const decodeSound = Effect.fnUntraced(function* (sound: SoundFile, file: string) {
  const unavailable = (tool: FfmpegUnavailableError["tool"]) => (cause: unknown) =>
    new AssetError({ reason: new FfmpegUnavailableError({ tool, cause }) })
  const stream = yield* probeSound(file, unavailable)
  if (stream === undefined) {
    return yield* new AssetError({ reason: new NoSoundError({ asset: sound.name, path: file }) })
  }
  const samples = yield* decodeSamples(sound.name, file, stream, { kind: "sound", lead: 0 })
  const decoded: DecodedSound = { file: sound, path: file, ...samples }
  return decoded
})

/**
 * The frame rate a film draws its videos at, and its width, which they are decoded no wider
 * than. The rate is a number as a film's video writes it, `30` or `30000 / 1001`, decoded as
 * `Moment.FrameRate` decodes it.
 *
 * @category models
 */
export interface VideoFormat {
  readonly fps: number
  readonly width: number
}

/**
 * Reads the fonts and images, probes the videos and decodes the sounds, for a film drawn at
 * `format`.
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
  const fs = yield* FileSystem.FileSystem
  const openFace = Sources.memoize(readFace)
  const { fonts: measured, files, origins, implicit } = yield* readFonts(options, openFace)
  const faces = [...files]
  let current = measured
  const writing = yield* Semaphore.make(1)
  const addFace = Effect.fnUntraced(function* (font: FontFile) {
    const held = origins.get(font.name)
    if (held !== undefined) {
      if (Files.sameOrigin(held, font.origin)) return
      return yield* fail(new AssetNameTakenError({ key: font.name, first: "font", second: "font" }))
    }
    const face = yield* openFace(font)
    const updated = [...faces, face]
    const first = faces[0]
    if (implicit && first !== undefined && first.name === font.name) {
      updated[0] = { ...first, name: defaultKey(updated.slice(1)) }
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
    if (declared !== undefined && Files.matches(declared, handle.file) && Files.sameImageFonts(declared, handle)) {
      return
    }
    if (declared !== undefined) {
      return yield* fail(new AssetNameTakenError({ key: id, first: "image", second: "image" }))
    }
    const unreadable = (path: string) => (cause: unknown) =>
      new AssetError({ reason: new AssetUnreadableError({ kind: "image", asset: id, path, cause }) })
    const file = yield* pathOf(handle.file).pipe(Effect.mapError(unreadable(String(handle.file))))
    const bytes = yield* fs.readFile(file).pipe(Effect.mapError(unreadable(file)))
    const type = imageType(bytes)
    const notAnImage = new AssetError({ reason: new NotAnImageError({ asset: id, path: file }) })
    if (type === undefined) {
      const text = Vector.svgText(bytes)
      if (text === undefined) return yield* notAnImage
      const own = handle.fonts ?? []
      const svgFonts = own.length === 0 ? files : yield* readFaces(own, openFace)
      const {
        width,
        height,
        missingFonts,
        handle: prepared,
      } = yield* Vector.read(text, svgFonts).pipe(
        Effect.mapError(
          ({ kind, detail }) =>
            new AssetError({
              reason:
                kind === "fontless"
                  ? new NoFontsError({ asset: id, path: file })
                  : new UnsupportedSvgError({ asset: id, path: file, kind, detail }),
            }),
        ),
      )
      const image: VectorImage = Vector.attachPrepared(
        {
          [VectorImageTypeId]: VectorImageTypeId,
          [Files.SvgFonts]: own,
          fonts: svgFonts,
          id,
          ...Files.location(handle.file),
          type: "image/svg+xml",
          width,
          height,
          bytes,
          missingFonts,
        },
        prepared,
      )
      images.set(id, image)
      return
    }
    if (isLight(type)) {
      const size = lightSize(bytes, type)
      if (size === undefined) return yield* notAnImage
      images.set(id, { id, ...Files.location(handle.file), type, ...size })
      return
    }
    const { width, height } = yield* Effect.try({ try: () => imageSize(bytes), catch: () => notAnImage })
    images.set(id, { id, ...Files.location(handle.file), type, width, height, bytes })
  })
  const readVideo = Effect.fnUntraced(function* (handle: VideoFile) {
    const id = yield* decodeAssetId(handle.name).pipe(
      Effect.mapError(() => new AssetError({ reason: new InvalidAssetNameError({ kind: "video", key: handle.name }) })),
    )
    const declared = videos.get(id)
    if (declared !== undefined && Files.matches(declared, handle.file)) return
    if (declared !== undefined) {
      return yield* fail(new AssetNameTakenError({ key: id, first: "video", second: "video" }))
    }
    if (images.has(id)) return yield* fail(new AssetNameTakenError({ key: id, first: "image", second: "video" }))
    const unreadable = (path: string) => (cause: unknown) =>
      new AssetError({ reason: new AssetUnreadableError({ kind: "video", asset: id, path, cause }) })
    const file = yield* pathOf(handle.file).pipe(Effect.mapError(unreadable(String(handle.file))))
    const info = yield* fs.stat(file).pipe(Effect.mapError(unreadable(file)))
    if (info.type !== "File") return yield* fail(new NotAFileError({ kind: "video", asset: id, path: file }))
    videos.set(
      id,
      yield* decodeVideo(handle, id, file, format).pipe(
        Effect.withSpan(Measure.preparing.video, { attributes: { [Measure.name]: id } }),
      ),
    )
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
    const unreadable = (path: string) => (cause: unknown) =>
      new AssetError({ reason: new AssetUnreadableError({ kind: "sound", asset: sound.name, path, cause }) })
    const file = yield* pathOf(sound.file).pipe(Effect.mapError(unreadable(String(sound.file))))
    const info = yield* fs.stat(file).pipe(Effect.mapError(unreadable(file)))
    if (info.type !== "File") return yield* fail(new NotAFileError({ kind: "sound", asset: sound.name, path: file }))
    sounds.set(
      sound.name,
      yield* decodeSound(sound, file).pipe(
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
        Effect.provideService(Fonts.Faces, faces),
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
      return data.kind !== "field" && data.kind !== "mesh" && ImageFileTypeId in data.value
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
  }
  return loaded
})

/**
 * What loading an image file read: its size in pixels. A Schema, for the props of a view drawn by it.
 *
 * @category models
 */
export const ImageInfo = Schema.Struct({ width: Schema.Int, height: Schema.Int })
export type ImageInfo = typeof ImageInfo.Type

/**
 * What probing a video file read: its size in pixels as it's drawn, turned and stretched as a player
 * shows it, its length, and whether it has sound. A Schema, for the props of a view drawn by it.
 *
 * @category models
 */
export const VideoInfo = Schema.Struct({
  width: Schema.Int,
  height: Schema.Int,
  length: Schema.Duration,
  /** Whether it has sound: a clip of one without plays silent. */
  sound: Schema.Boolean,
})
export type VideoInfo = typeof VideoInfo.Type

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
 * What loading assets needs: the file system and paths, processes for FFmpeg, HTTP for Google
 * Fonts' faces not yet in corte's cache, and a scope that what it loads lasts for. The `corte`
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
