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
import * as Native from "../internal/native.ts"
import * as Semaphore from "effect/Semaphore"
import type * as Types from "effect/Types"
import * as ChildProcess from "effect/process/ChildProcess"
import type * as HttpClient from "effect/http/HttpClient"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { imageSize } from "image-size"
import { FfmpegUnavailableError } from "../internal/ffmpeg.ts"
import * as Measure from "../internal/measure.ts"
import * as Rate from "../internal/rate.ts"
import * as Fonts from "../internal/fonts.ts"
import { FontDownloadError, isFontFile, type FontFile } from "../internal/fonts.ts"
import * as Vector from "../internal/vector.ts"
import * as FontFiles from "../internal/font-files.ts"
import type * as Timeline from "../internal/timeline.ts"
import * as Filters from "../internal/filters.ts"
import * as Pixels from "../pixels.ts"
import type * as Sound from "../sound.ts"
import { AssetId } from "../scene.ts"
import * as Metrics from "../text/metrics.ts"

// Why the assets can't load: each reason names the asset and what was wrong with it.

export { FfmpegUnavailableError }
export { FontDownloadError, isFontFile }
export type { FontFile }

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
    return `The SVG "${this.asset}" (${this.path}) draws text, and there is no font to set it in: connect once to download Google's Inter, declare a font, or export its text as paths`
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
 * A declared image isn't a PNG, JPEG, WebP, GIF or SVG.
 *
 * @category errors
 */
export class NotAnImageError extends Schema.TaggedError<NotAnImageError>("corte/Assets/NotAnImageError")(
  "NotAnImageError",
  { asset: Schema.String, path: Schema.String },
) {
  override get message(): string {
    return `Image "${this.asset}" must be a PNG, JPEG, WebP, GIF or SVG: ${this.path}`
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
 * The rate a composition's videos are drawn at isn't a frame rate: a whole number of frames a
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
 * A font file, TTF, OTF, WOFF or WOFF2, for a composition to set text in: one face, under a name.
 * Make it once, as a value, declare it in the composition's `assets.fonts`, and set text in it with
 * `.style({ font: Brand })`. The name is yours: it's what an imported SVG's text names it by, so an
 * SVG asking for `font-family="Arial"` is set in the face named `Arial`, whatever the file holds.
 * Google Fonts' faces come from `GoogleFonts`. A web page's own font, WOFF or WOFF2, is unwrapped
 * into corte's cache when the assets load.
 *
 * A collection of faces (TTC, OTC), as Noto's CJK fonts are, needs `face`: which of them, by its
 * full or PostScript name ("Noto Sans CJK JP Bold", "NotoSansCJKjp-Bold"), as CSS's `local()`
 * names one. Without it, or with a name the file holds no face by, loading fails with
 * `FaceNotFoundError`, which lists the faces. On a file of one face, `face` checks it's the one.
 *
 * ```ts
 * import { Assets, GoogleFonts } from "corte-video"
 *
 * export const Brand = Assets.font("Brand", new URL("./Brand-Bold.otf", import.meta.url))
 * export const Body = GoogleFonts.Inter()
 * export const Kanji = Assets.font("Kanji", new URL("./NotoSansCJK.ttc", import.meta.url), {
 *   face: "Noto Sans CJK JP Bold",
 * })
 *
 * // Text that names no font is set in the first.
 * export const assets: Assets.Options = { fonts: [Body, Brand] }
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

const ImageFileTypeId = "~corte/Assets/ImageFile"

/**
 * An image file a composition draws: its name, which its frames name it by, and its file. It's
 * declared in `assets.images`, read when the assets load, and drawn with `h.image.source(Logo)`.
 *
 * @category models
 */
export interface ImageFile {
  readonly [ImageFileTypeId]: typeof ImageFileTypeId
  readonly name: string
  readonly file: Source
}

/**
 * Whether a value is an `Assets.ImageFile`.
 *
 * @category guards
 */
export const isImageFile = (u: unknown): u is ImageFile => Predicate.hasProperty(u, ImageFileTypeId)

/**
 * An image file, a PNG, JPEG, WebP, GIF or SVG, for a composition to draw. An SVG, a logo or an
 * icon, is drawn as vectors, sharp at any size, its text with the composition's fonts; one that
 * links to a picture outside it fails to load with `UnsupportedSvgError`. Make it once, as a value,
 * declare it in the composition's `assets.images`, and draw it, `h.image.source(Logo)`: a view names
 * it by its value, so a misspelled name doesn't compile. Its size is read when the assets load,
 * `yield* Assets.info(Logo)`. Its name is letters, digits, `_` and `-`, its binding's, as a sound's
 * is, and its own among the composition's images and videos: a name is one file, so two values made
 * of one name and one file are the same file, and another file under a declared name fails to load.
 * A view keeps only the name, so drawing a file the assets don't declare fails at the frame that
 * draws it, with `MissingAsset`.
 *
 * ```ts
 * import { Assets, Composition, Film, Video } from "corte-video"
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
 * export default Film.composition({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   assets: { images: [Logo] },
 *   timeline: () => Film.shot(Card, Effect.sleep("2 seconds")),
 * }).pipe(Composition.entry)
 * ```
 *
 * @category constructors
 */
export const image = (name: string, file: Source): ImageFile => ({ [ImageFileTypeId]: ImageFileTypeId, name, file })

const VideoFileTypeId = "~corte/Assets/VideoFile"

/**
 * A video file a composition draws frames of: its name, which its frames name it by, and its file.
 * It's declared in `assets.videos`, probed when the assets load, and drawn with
 * `h.video.source(Demo).time(seconds)`.
 *
 * @category models
 */
export interface VideoFile {
  readonly [VideoFileTypeId]: typeof VideoFileTypeId
  readonly name: string
  readonly file: Source
}

/**
 * Whether a value is an `Assets.VideoFile`.
 *
 * @category guards
 */
export const isVideoFile = (u: unknown): u is VideoFile => Predicate.hasProperty(u, VideoFileTypeId)

/**
 * A video file, anything FFmpeg reads, for a composition to draw frames of. Make it once, as a
 * value, declare it in the composition's `assets.videos`, and draw a frame of it,
 * `h.video.source(Demo).time(seconds)`. Its size and length are read when the assets load,
 * `yield* Assets.info(Demo)`. A clip of it, its picture and its sound together, is
 * `Footage.play`'s, which a view draws with `h.video.clip`.
 *
 * @category constructors
 */
export const video = (name: string, file: Source): VideoFile => ({ [VideoFileTypeId]: VideoFileTypeId, name, file })

const SoundFileTypeId = "~corte/Assets/SoundFile"

/**
 * A sound file a film's timeline plays: its name, its file, its role in the mix, and points by name
 * inside it that a placement lines up, as a track's `drop`. It's declared in `assets.sounds`, and
 * its length is read when the assets load, before the timeline runs.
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

/**
 * A sound file, for a film's timeline to play: a track, a recording, an effect from a library,
 * anything FFmpeg reads. Effects unless `role` says. Declare it in the composition's `assets.sounds`
 * and play it as any sound, `Sound.play(Track, { sync: "drop" })`: the film reads its length when
 * the assets load. A recording plays as a sound, not as a line: only what a voice says is
 * captioned.
 *
 * ```ts
 * import { Assets, Composition, Film, Sound, Video } from "corte-video"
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
 * export default Film.composition({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   assets: { sounds: [Track] },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       const track = yield* Sound.play(Track)
 *       yield* Film.shot(Dark, Film.until(track.at("drop")))
 *       yield* Film.shot(Title, Effect.sleep("3 seconds"))
 *     }),
 * }).pipe(Composition.entry)
 * ```
 *
 * A film finds each sound by its name, so a file and a sound made in code don't share one.
 *
 * @category constructors
 */
export const sound = <const P extends Points = Record<never, never>>(
  name: string,
  file: Source,
  options: { readonly role?: Timeline.Role | undefined; readonly points?: P | undefined } = {},
): SoundFile<Extract<keyof P, string>> => ({
  [SoundFileTypeId]: { _Point: identity },
  name,
  file,
  role: options.role ?? "effects",
  points: new Map(Object.entries(options.points ?? {}).map(([point, at]) => [point, Duration.fromInputUnsafe(at)])),
})

const identity = <A>(a: A) => a

/**
 * Everything a composition draws besides its shapes, and the sound files its timeline plays, read
 * once before rendering:
 *
 * ```ts
 * import { Assets, GoogleFonts } from "corte-video"
 *
 * // Made once, as values: the timeline plays this one, `Sound.play(Crowd)`, and views draw the others.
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
export interface Options<Sources extends Pixels.Any = Pixels.Source<never> | Pixels.Filter<never>> {
  /**
   * The faces text is set in, made with `Assets.font` or `GoogleFonts`: `.style({ font: Bold })`
   * sets text in one. Text that names none is set in the first, and a face that lacks a character
   * falls back to the next. Left out, text is set in Google's Inter, which the first film to load
   * on a machine downloads into corte's cache: a film without text needs no font, so when the
   * download fails it renders all the same.
   */
  readonly fonts?: ReadonlyArray<FontFile> | undefined
  /** Image files the composition draws, made with `Assets.image`: `h.image.source(Logo)` draws one. */
  readonly images?: ReadonlyArray<ImageFile> | undefined
  /** Video files the composition draws frames of, made with `Assets.video`, decoded with FFmpeg. */
  readonly videos?: ReadonlyArray<VideoFile> | undefined
  /** Sound files a film's timeline plays, made with `Assets.sound`, decoded with FFmpeg. */
  readonly sounds?: ReadonlyArray<SoundFile> | undefined
  /**
   * Sources of pixels drawn by code, and filters of a layer's pixels, each under its own name: a
   * `pixels` node names a `Pixels.source` and a layer's `filters` a `Pixels.filter`. What any of them
   * needs to get ready, such as `Pixels.Gpu` or a service of the film's own, the composition needs,
   * `Pixels.Services<Sources>`, `Sources` being the union of the list's sources, inferred: an
   * annotation `Assets.Options` takes only sources and filters that need nothing. The same one declared twice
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
export type ImageType = RasterType | "image/svg+xml"

/**
 * The formats of an image made of pixels, by MIME type.
 *
 * @category models
 */
export type RasterType = "image/png" | "image/jpeg" | "image/webp" | "image/gif"

/**
 * An SVG image, read to draw inline in a frame, as vectors at any size: its markup, written plain,
 * its CSS applied, its shapes and text turned to paths with the film's fonts and its ids its own, and
 * the pictures it embeds, which its markup names by index for the rasterizer to give each an href,
 * `Svg.inline`.
 *
 * @category models
 */
export interface Drawing {
  readonly content: string
  readonly pictures: ReadonlyArray<{ readonly type: RasterType; readonly bytes: Uint8Array }>
  /**
   * The font families its text asks for that are neither the name of one of the composition's fonts
   * nor a face of one, which it draws in the default font instead: `corte check` names them. A
   * family a font is named by is drawn in that font: `GoogleFonts.Arimo({ name: "Arial" })` draws a
   * logo's Arial in Arimo, which has its metrics.
   */
  readonly missingFonts: ReadonlyArray<string>
}

/**
 * A declared image, read: its id, the file it was read from, its format, its size and its bytes. A
 * raster's size is in pixels. An SVG's is its root's `width` and `height`, or its viewBox's, in its
 * own units: a 24 by 24 icon is drawn as big as the box it's given. An SVG has its drawing too.
 *
 * @category models
 */
export type Image = RasterImage | VectorImage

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
 * An SVG image, which a frame draws inline, as vectors.
 *
 * @category models
 */
export interface VectorImage extends ImageFields {
  readonly type: "image/svg+xml"
  readonly drawing: Drawing
}

/**
 * A declared video decoded at the composition's frame rate, with straight RGBA pixels for drawing.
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
  /** Whether its frames keep an alpha channel: they're PNGs then, and JPEGs otherwise. */
  readonly alpha: boolean
  /**
   * Its first sound, decoded the first time it's asked for, as `Footage.play` asks once the film is
   * laid out, lined up with its picture; `undefined` for a file without sound.
   */
  readonly sound: Effect.Effect<Samples, AssetError> | undefined
  /**
   * The picture for the frame showing `time` seconds in, at the composition's frame rate: a JPEG, or
   * a PNG for a video with alpha. Encoded on request from the same decoded pixels the compositor draws.
   */
  readonly frameAt: (time: number) => Effect.Effect<VideoFrame, AssetError>
  /** Decoded pixels for direct compositing. Encoded-only providers can supply just `frameAt`. */
  readonly pixelsAt?: (time: number) => Effect.Effect<Pixels.Canvas & { readonly index: number }, AssetError>
}

/**
 * A frame of a video: its index at the composition's frame rate, its picture and the picture's type.
 *
 * @category models
 */
export interface VideoFrame {
  readonly index: number
  readonly bytes: Uint8Array
  readonly type: "image/jpeg" | "image/png"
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
 * A composition's assets, loaded: the fonts' metrics and files, the images, the videos, the sounds,
 * the sources of pixels and the filters, ready. `Assets.load` reads them, and the `Assets` service holds them.
 *
 * @category models
 */
export interface Loaded {
  /** The metrics of every declared font, by name: what every frame shares as `Video.Fonts`. */
  readonly fonts: Metrics.Fonts
  /** The fonts, in fallback order, the default first. */
  readonly files: ReadonlyArray<Font>
  readonly images: ReadonlyMap<AssetId, Image>
  readonly videos: ReadonlyMap<AssetId, DecodedVideo>
  /** The declared sound files, decoded, by name. */
  readonly sounds: ReadonlyMap<string, DecodedSound>
  /** The declared sources of pixels, prepared, by name. */
  readonly sources: ReadonlyMap<string, Pixels.Drawer>
  /** The filters a layer can name, prepared, by name: corte's own, and the declared ones. */
  readonly filters: ReadonlyMap<string, Pixels.FilterDrawer>
}

/**
 * A composition's loaded assets. `Composition.prepare` loads them once and provides them to its
 * `prepare`.
 *
 * @category services
 */
export class Assets extends Context.Service<Assets, Loaded>()("corte-video/Assets") {}

const decodeAssetId = Schema.decodeUnknownEffect(AssetId)

const imageType = (bytes: Uint8Array): RasterType | undefined => {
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
  const fs = yield* FileSystem.FileSystem
  const given = options.fonts ?? []
  const declared: ReadonlyArray<FontFile> =
    given.length > 0
      ? given
      : [Fonts.make(Fonts.googleName(Fonts.defaultFace), { _tag: "Google", ...Fonts.defaultFace })]
  // The default Inter is only needed for text: without it, the film loads, and text fails where it's
  // drawn, saying why.
  if (given.length === 0) {
    const fetched = yield* Fonts.google(Fonts.googleName(Fonts.defaultFace), Fonts.defaultFace).pipe(Effect.result)
    if (Result.isFailure(fetched)) {
      const fonts: Metrics.Fonts = { families: {}, unavailable: String(fetched.failure.cause) }
      const none: ReadonlyArray<Font> = []
      return { fonts, files: none }
    }
  }
  const byName = new Map<string, FontFile>()
  for (const font of declared) {
    const other = byName.get(font.name)
    if (other === undefined) byName.set(font.name, font)
    else if (!sameOrigin(other.origin, font.origin)) {
      return yield* fail(new AssetNameTakenError({ key: font.name, first: "font", second: "font" }))
    }
  }
  const files = yield* Effect.forEach(
    [...byName.values()],
    Effect.fnUntraced(function* ({ name, origin }) {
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
      const metrics = yield* Metrics.parse(bytes, name).pipe(
        Effect.mapError((cause) =>
          cause._tag === "FontMetricsError" ? notAFont(cause.problem) : unreadable(file)(cause),
        ),
      )
      return { name, face: metrics.face, path, bytes, metrics }
    }),
  )
  const seen = new Map<string, string>()
  for (const { name, face } of files) {
    const id = `${face.family}/${face.weight}/${face.style}`
    const other = seen.get(id)
    if (other !== undefined) return yield* fail(new SameFaceError({ first: other, second: name, face }))
    seen.set(id, name)
  }
  const first = files[0]
  const measured: Metrics.Fonts = {
    ...(first === undefined ? {} : { defaultFamily: first.name }),
    families: Object.fromEntries(files.map(({ name, metrics }) => [name, metrics])),
  }
  if (first !== undefined) {
    yield* Metrics.prepareShaping(measured, files).pipe(
      Effect.mapError(
        (cause) =>
          new AssetError({
            reason: new AssetUnreadableError({ kind: "font", asset: first.name, path: first.path, cause }),
          }),
      ),
    )
  }
  return { fonts: measured, files: files.map(({ name, face, path, bytes }): Font => ({ name, face, path, bytes })) }
})

const sameOrigin = (a: Fonts.FontOrigin, b: Fonts.FontOrigin) =>
  a._tag === "File" && b._tag === "File"
    ? String(a.file) === String(b.file) && a.face?.toLowerCase() === b.face?.toLowerCase()
    : a._tag === "Google" && b._tag === "Google"
      ? a.family === b.family && a.weight === b.weight && a.style === b.style
      : false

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
type EncodePicture = (rgba: Uint8Array, width: number, height: number, alpha: boolean) => Promise<Uint8Array>
const pictureEncoder = Schema.decodeUnknownEffect(
  Schema.Struct({ encodePicture: Schema.declare((f): f is EncodePicture => Predicate.isFunction(f)) }),
)
const pictureBytes = Schema.decodeUnknownEffect(Schema.Uint8Array)

const decodeVideo = Effect.fnUntraced(function* (
  handle: VideoFile,
  id: AssetId,
  file: string,
  { fps: written, width: maxWidth }: VideoFormat,
) {
  // Its frames are picked at the composition's rate, exactly: decoded as a film's video is.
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
  const pixelsAt = (time: number) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        let index = Math.min(frames - 1, Math.max(0, Math.floor(time * fps + 1e-6)))
        while (index >= 0) {
          const saved = cache.get(index)
          if (saved !== undefined) return { index, width, height, rgba: saved }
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
            if (n === index) return { index: n, width, height, rgba: bytes }
          }
        }
        return yield* fail(new NoFramesError({ asset: id, path: file }))
      }).pipe(Effect.onError(() => stop)),
    )
  // Encoding is an explicit request through the public frameAt method.
  const encode = yield* Effect.cached(
    Native.open("corte-skia").pipe(
      Effect.flatMap(({ exports }) => pictureEncoder(exports)),
      Effect.provideService(Path.Path, yield* Path.Path),
    ),
  )
  const frameAt = (time: number) =>
    Effect.gen(function* () {
      const pixels = yield* pixelsAt(time)
      const unreadable = (cause: unknown) =>
        new AssetError({ reason: new AssetUnreadableError({ kind: "video", asset: id, path: file, cause }) })
      const { encodePicture } = yield* encode.pipe(Effect.mapError(unreadable))
      const encoded = yield* Effect.tryPromise({
        try: () => encodePicture(pixels.rgba, width, height, alpha),
        catch: unreadable,
      })
      return {
        index: pixels.index,
        bytes: yield* pictureBytes(encoded).pipe(Effect.mapError(unreadable)),
        type: alpha ? "image/png" : "image/jpeg",
      } satisfies VideoFrame
    })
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
    from: String(handle.file),
    ...shown(stream),
    seconds,
    frames,
    alpha,
    sound,
    frameAt,
    pixelsAt,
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
 * The frame rate a composition draws its videos at, and its width, which they are decoded no wider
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
 * Reads the fonts and images, probes the videos and decodes the sounds, for a composition drawn at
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
  options: Options<Pixels.Source<never, R, E> | Pixels.Filter<never, R, E>>,
  format: VideoFormat,
): Effect.Effect<Loaded, LoadError | PlatformError.PlatformError | E, LoadRequirements | R> {
  return loadAll(options, format)
}

const loadAll = Effect.fn("Assets.load")(function* <R, E>(
  options: Options<Pixels.Source<never, R, E> | Pixels.Filter<never, R, E>>,
  format: VideoFormat,
) {
  const fs = yield* FileSystem.FileSystem
  const { fonts: measured, files } = yield* fonts(options)
  const images = new Map<AssetId, Image>()
  for (const handle of options.images ?? []) {
    const id = yield* decodeAssetId(handle.name).pipe(
      Effect.mapError(() => new AssetError({ reason: new InvalidAssetNameError({ kind: "image", key: handle.name }) })),
    )
    const declared = images.get(id)
    // A name is one file: the same file declared twice, even as two values, is loaded once, and
    // another under its name takes it.
    if (declared !== undefined && declared.from === String(handle.file)) continue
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
      const fallback = measured.defaultFamily
      const { width, height, content, pictures, missingFonts } = yield* Vector.read(text, id, {
        files: files.map(({ path }) => path),
        // usvg finds faces by the family their files name, not by the composition's keys.
        family: fallback === undefined ? undefined : (measured.families[fallback]?.face.family ?? fallback),
        keys: new Map(Object.entries(measured.families).map(([key, { face }]) => [key, face.family])),
      }).pipe(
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
      images.set(id, {
        id,
        from: String(handle.file),
        type: "image/svg+xml",
        width,
        height,
        bytes,
        drawing: { content, pictures, missingFonts },
      })
      continue
    }
    const { width, height } = yield* Effect.try({ try: () => imageSize(bytes), catch: () => notAnImage })
    images.set(id, { id, from: String(handle.file), type, width, height, bytes })
  }
  const videos = new Map<AssetId, DecodedVideo>()
  for (const handle of options.videos ?? []) {
    const id = yield* decodeAssetId(handle.name).pipe(
      Effect.mapError(() => new AssetError({ reason: new InvalidAssetNameError({ kind: "video", key: handle.name }) })),
    )
    const declared = videos.get(id)
    if (declared !== undefined && declared.from === String(handle.file)) continue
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
  }
  const sounds = new Map<string, DecodedSound>()
  for (const sound of options.sounds ?? []) {
    const declared = sounds.get(sound.name)
    // The same file declared twice is one file; another under its name takes it.
    if (declared?.file === sound) continue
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
  }
  // Each source and filter gets ready once: a 3D source reads its models here. The same value
  // declared twice is one; another under its name takes it, and corte's own filters take theirs.
  const sources = new Map<string, Pixels.Drawer>()
  const filters = new Map<string, Pixels.FilterDrawer>()
  const declared = new Map<string, Pixels.Source<never, R, E> | Pixels.Filter<never, R, E>>()
  const kindOf = (made: Pixels.Any) => (Pixels.isFilter(made) ? "filter" : "source")
  for (const made of [...Filters.builtIn, ...(options.sources ?? [])]) {
    const first = declared.get(made.name)
    if (first === made) continue
    if (first !== undefined) {
      return yield* fail(new AssetNameTakenError({ key: made.name, first: kindOf(first), second: kindOf(made) }))
    }
    declared.set(made.name, made)
    const preparing = Effect.withSpan(Measure.preparing.source, { attributes: { [Measure.name]: made.name } })
    if (Pixels.isFilter(made)) filters.set(made.name, yield* made.prepare.pipe(preparing))
    else sources.set(made.name, yield* made.prepare.pipe(preparing))
  }
  const loaded: Loaded = { fonts: measured, files, images, videos, sounds, sources, filters }
  return loaded
})

/**
 * An image or a video a film's timeline asks `Assets.info` about that the composition's assets don't
 * declare, or that names another file than the one they declare under its name: declare it, or use
 * the one they declare.
 *
 * @category errors
 */
export class UndeclaredAssetError extends Schema.TaggedError<UndeclaredAssetError>("corte/Assets/UndeclaredAssetError")(
  "UndeclaredAssetError",
  {
    kind: Schema.Literals(["image", "video"]),
    asset: Schema.String,
    /** The file the assets declare under its name, when they declare another. */
    declared: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    return this.declared === undefined
      ? `The ${this.kind} file "${this.asset}" isn't in the composition's assets: declare it in assets.${this.kind}s`
      : `"${this.asset}" names ${this.declared} in assets.${this.kind}s, not this file: give each file its own name, made once as a value`
  }
}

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

const lookUp = Effect.fnUntraced(function* (file: ImageFile | VideoFile) {
  const loaded = yield* Assets
  const kind = ImageFileTypeId in file ? "image" : "video"
  const found = [...(kind === "image" ? loaded.images : loaded.videos).values()].find(({ id }) => id === file.name)
  if (found === undefined) return yield* new UndeclaredAssetError({ kind, asset: file.name })
  if (found.from !== String(file.file)) {
    return yield* new UndeclaredAssetError({
      kind,
      asset: file.name,
      declared: found.from ?? "a picture made in memory",
    })
  }
  return found
})

/**
 * What loading a declared image or video read of it: an image's size, a video's size as it's drawn
 * and its length. A film's timeline reads it to lay out what draws the file, and gives it to a view
 * as props, `ImageInfo` and `VideoInfo` being Schemas: `const { width, height } = yield*
 * Assets.info(Logo)`. A file is its name and its path: one the assets don't declare, or another
 * under a name they do, fails with `UndeclaredAssetError`.
 *
 * @category loading
 */
export function info(file: ImageFile): Effect.Effect<ImageInfo, UndeclaredAssetError, Assets>
export function info(file: VideoFile): Effect.Effect<VideoInfo, UndeclaredAssetError, Assets>
export function info(file: ImageFile | VideoFile): Effect.Effect<ImageInfo | VideoInfo, UndeclaredAssetError, Assets>
export function info(file: ImageFile | VideoFile): Effect.Effect<ImageInfo | VideoInfo, UndeclaredAssetError, Assets> {
  return lookUp(file).pipe(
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
