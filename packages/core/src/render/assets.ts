import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Types from "effect/Types"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { FfmpegUnavailableError } from "../internal/ffmpeg.ts"
import type * as Timeline from "../internal/timeline.ts"
import type * as Pixels from "../pixels.ts"
import type * as Sound from "../sound.ts"
import { AssetId } from "../scene.ts"
import * as Metrics from "../text/metrics.ts"

// Why the assets can't load: each reason names the asset and what was wrong with it.

export { FfmpegUnavailableError }

/**
 * What kind of file an asset is.
 *
 * @category models
 */
export const AssetKind = Schema.Literals(["font", "image", "video", "sound", "source"])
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
 * A declared font, image, video or sound couldn't be read from its path.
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
    NoSoundError,
    SoundDecodeError,
  ]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

type Source = string | URL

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
 * import { Assets, Composition, Film, Sound, Video } from "corte"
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
 *   view: (h) => h.label.geometry({ x: 960, y: 540 }).style({ fontSize: 120, anchor: "middle" }).children("Drop"),
 * })
 *
 * export default Film.composition({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   assets: { fonts: { Body: new URL("./Inter.otf", import.meta.url) }, sounds: [Track] },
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
 * import { Assets } from "corte"
 *
 * // Made once, as a value: the timeline plays this one, `Sound.play(Crowd)`.
 * export const Crowd = Assets.sound("Crowd", new URL("./crowd.wav", import.meta.url))
 *
 * export const assets: Assets.Options = {
 *   fonts: {
 *     Inter: new URL("./Inter-SemiBold.otf", import.meta.url),
 *     Mono: new URL("./JetBrainsMono-Medium.ttf", import.meta.url),
 *   },
 *   defaultFont: "Inter",
 *   images: { orbit: new URL("./orbit.png", import.meta.url) },
 *   videos: { crowd: new URL("./crowd.mp4", import.meta.url) },
 *   sounds: [Crowd],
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
  /** Sound files a film's timeline plays, made with `Assets.sound`, decoded with FFmpeg. */
  readonly sounds?: ReadonlyArray<SoundFile>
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
 * A declared sound file, decoded: its samples, a channel each, at the file's own rate.
 *
 * @category models
 */
export interface DecodedSound {
  readonly file: SoundFile
  readonly path: string
  readonly sampleRate: number
  readonly channels: Sound.Channels
}

/**
 * A composition's assets, loaded: the fonts' metrics and files, the images, the videos, the sounds
 * and the sources of pixels, ready. `Assets.load` reads them, and the `Assets` service holds them.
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
  /** The declared sound files, decoded, by name. */
  readonly sounds: ReadonlyMap<string, DecodedSound>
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

// ffprobe prints no streams for a file it can't read, as a font or text.
const SoundProbe = Schema.Struct({
  streams: Schema.optionalKey(
    Schema.Array(Schema.Struct({ sample_rate: Schema.FiniteFromString, channels: Schema.Int })),
  ),
})
const decodeSoundProbe = Schema.decodeUnknownEffect(Schema.fromJsonString(SoundProbe))

// A sound file's first sound, decoded with FFmpeg into 32-bit floats at its own rate: mono stays
// mono, and more than two channels are mixed down to two.
const decodeSound = Effect.fnUntraced(function* (sound: SoundFile, file: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const unavailable = (tool: FfmpegUnavailableError["tool"]) => (cause: unknown) =>
    new AssetError({ reason: new FfmpegUnavailableError({ tool, cause }) })
  const noSound = () => new AssetError({ reason: new NoSoundError({ asset: sound.name, path: file }) })
  const json = yield* spawner
    .string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=sample_rate,channels",
        "-of",
        "json",
        file,
      ]),
    )
    .pipe(Effect.mapError(unavailable("ffprobe")))
  const probed = yield* decodeSoundProbe(json).pipe(Effect.mapError(noSound))
  const stream = probed.streams?.[0]
  if (stream === undefined) return yield* noSound()
  const sampleRate = Math.round(stream.sample_rate)
  const count = stream.channels === 1 ? 1 : 2
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-sound-" })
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
    return yield* new AssetError({ reason: new SoundDecodeError({ asset: sound.name, path: file, exitCode }) })
  }
  const bytes = yield* fs
    .readFile(output)
    .pipe(
      Effect.mapError(
        (cause) =>
          new AssetError({
            reason: new AssetUnreadableError({ kind: "sound", asset: sound.name, path: output, cause }),
          }),
      ),
    )
  // Interleaved little-endian floats, a frame of `count` samples at a time.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const frames = Math.floor(bytes.byteLength / (4 * count))
  const left = new Float32Array(frames)
  const right = new Float32Array(count === 2 ? frames : 0)
  for (let frame = 0; frame < frames; frame++) {
    left[frame] = view.getFloat32(frame * 4 * count, true)
    if (count === 2) right[frame] = view.getFloat32(frame * 8 + 4, true)
  }
  const decoded: DecodedSound = { file: sound, path: file, sampleRate, channels: count === 2 ? [left, right] : [left] }
  return decoded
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
 * Reads the fonts and images, probes the videos and decodes the sounds, for a composition drawn at
 * `format`.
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
    if (info.type !== "File") return yield* fail(new NotAFileError({ kind: "video", asset: id, path: file }))
    videos.set(id, yield* clip(id, file, format))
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
    sounds.set(sound.name, yield* decodeSound(sound, file))
  }
  // Each source gets ready once: a 3D source reads its models here.
  const sources = new Map<string, Pixels.Drawer>()
  for (const source of options.sources ?? []) {
    if (sources.has(source.name)) {
      return yield* fail(new AssetNameTakenError({ key: source.name, first: "source", second: "source" }))
    }
    sources.set(source.name, yield* source.prepare)
  }
  const loaded: Loaded = { fonts: measured, files, images, videos, sounds, sources }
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
