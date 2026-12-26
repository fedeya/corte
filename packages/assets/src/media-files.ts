import type * as Duration from "effect/Duration"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Types from "effect/Types"
import * as Span from "@corte/runtime/Span"
import { FileSource } from "./files.ts"

/**
 * Who a sound is for in the mix, as Final Cut's roles: a bus and a stem each.
 *
 * `"effects"` unless a sound says otherwise, `"music"`, `"ambience"`, or `"dialogue"`, where every
 * line goes. Each keeps its level: nothing ducks under speech unless the film says so, with
 * `Futz.underDialogue()` from `corte-video/kit` piped onto the timeline, or for the music alone
 * `Mix.insert("music", Mix.compress({ sidechain: "dialogue" }))`. A mix change, `Mix.fade` and the
 * rest, takes a role as its target.
 *
 * @category models
 */
export const Role = Schema.Literals(["dialogue", "music", "effects", "ambience"])
export type Role = typeof Role.Type

type Source = string | URL

export const VideoFileTypeId = "~corte/Assets/VideoFile"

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
  file: FileSource,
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
 * A Lottie animation is a video too, a Lottie JSON file or a dotLottie archive, told apart from
 * other videos by what's in the file: read once with velato and drawn as vectors, sharp at any
 * size, its keyframes worked out at each frame's time. Its image layers show the pictures the file
 * holds, or, for a JSON, the files beside it. What corte doesn't draw yet fails to load with
 * `UnsupportedLottieError`, which lists each `LottieFeature` the file uses with its layers.
 *
 * @category constructors
 */
export const video = (name: string, file: Source): VideoFile => ({ [VideoFileTypeId]: VideoFileTypeId, name, file })

export const SoundFileTypeId = "~corte/Assets/SoundFile"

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
  readonly role: Role
  readonly points: ReadonlyMap<string, Duration.Duration>
}

/**
 * Whether a value is an `Assets.SoundFile`.
 *
 * @category guards
 */
export const isSoundFile = (u: unknown): u is SoundFile => Predicate.hasProperty(u, SoundFileTypeId)

/** Points by name, from a sound's start: never `start` or `end`, which every sound has. */
type Points = Readonly<Record<string, Span.Span>> & { readonly start?: never; readonly end?: never }
interface SoundOptions {
  readonly role?: Role | undefined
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
  points: new Map(
    Object.entries(options?.points ?? {}).map(([point, at]) => [point, Span.durationOf(at, "A sound point")]),
  ),
})

const identity = <A>(a: A) => a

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

/**
 * Samples in hand: one channel, or a left and a right.
 *
 * @category models
 */
export type Channels = readonly [Float32Array] | readonly [left: Float32Array, right: Float32Array]

/**
 * Sound decoded: its samples, a channel each, at its own rate.
 *
 * @category models
 */
export interface Samples {
  readonly sampleRate: number
  readonly channels: Channels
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
 * A declared video's length couldn't be read: it's missing, or not a video FFmpeg knows. A Lottie
 * that can't be read fails with `UnsupportedLottieError` instead.
 *
 * @category errors
 */
export class VideoUnreadableError extends Schema.TaggedError<VideoUnreadableError>("corte/Assets/VideoUnreadableError")(
  "VideoUnreadableError",
  { asset: Schema.String, path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Cannot read the duration or presentation times of video "${this.asset}": ${this.path}`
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

/**
 * ffprobe couldn't tell a texture's size.
 *
 * @category errors
 */
export class TextureUnreadableError extends Schema.TaggedError<TextureUnreadableError>(
  "corte/Space/TextureUnreadableError",
)("TextureUnreadableError", { path: Schema.String, cause: Schema.Defect() }) {
  override get message(): string {
    return `Cannot read the size of ${this.path}`
  }
}

/**
 * FFmpeg failed, with `exitCode`, decoding a texture's image.
 *
 * @category errors
 */
export class TextureDecodeError extends Schema.TaggedError<TextureDecodeError>("corte/Space/TextureDecodeError")(
  "TextureDecodeError",
  { path: Schema.String, exitCode: Schema.Int },
) {
  override get message(): string {
    return `FFmpeg exited with code ${this.exitCode} decoding ${this.path}`
  }
}

/**
 * A texture's image decoded to a different number of bytes than its size needs.
 *
 * @category errors
 */
export class TextureSizeError extends Schema.TaggedError<TextureSizeError>("corte/Space/TextureSizeError")(
  "TextureSizeError",
  { path: Schema.String, bytes: Schema.Int, expected: Schema.Int },
) {
  override get message(): string {
    return `${this.path} decoded to ${this.bytes} bytes; expected ${this.expected}`
  }
}

/**
 * What a Lottie can use that corte doesn't draw yet, as `UnsupportedLottieError` names it: `text-layer`
 * for text layers, `expression` for expressions, `effect` for a layer effect other than Gaussian
 * blur, drop shadow, fill and tint, and so on. As corte learns to draw one, it leaves this list.
 *
 * @category models
 */
export const LottieFeature = Schema.Literals([
  "text-layer",
  "audio-layer",
  "camera-layer",
  "3d-layer",
  "expression",
  "effect",
  "layer-style",
  "luma-matte",
  "add-blend",
  "hard-mix-blend",
  "inverted-mask",
  "mask-mode",
  "mask-opacity",
  "mask-expansion",
  "merge-paths",
  "offset-path",
  "pucker-bloat",
  "twist",
  "rounded-corners",
  "zig-zag",
  "unknown-shape",
  "even-odd-fill",
  "dashed-stroke",
  "split-shape-position",
])
export type LottieFeature = typeof LottieFeature.Type

const featureNames = {
  "text-layer": "text layers",
  "audio-layer": "audio layers",
  "camera-layer": "camera layers",
  "3d-layer": "3D layers",
  expression: "expressions",
  effect: "layer effects other than blur, drop shadow, fill and tint",
  "layer-style": "layer styles",
  "luma-matte": "luma mattes",
  "add-blend": "the Add blend mode",
  "hard-mix-blend": "the Hard Mix blend mode",
  "inverted-mask": "inverted masks",
  "mask-mode": "masks that subtract, add after the first or do nothing",
  "mask-opacity": "mask opacity",
  "mask-expansion": "mask expansion",
  "merge-paths": "merge paths that add, subtract, intersect or exclude",
  "offset-path": "offset paths",
  "pucker-bloat": "pucker and bloat",
  twist: "twist",
  "rounded-corners": "rounded corners",
  "zig-zag": "zig zag",
  "unknown-shape": "shapes or layers of an unknown kind",
  "even-odd-fill": "even-odd fills",
  "dashed-stroke": "dashed strokes",
  "split-shape-position": "separate position dimensions in shape groups",
} as const satisfies { readonly [Feature in LottieFeature]: string }

/**
 * A declared video is a Lottie animation that uses what corte doesn't draw yet: each feature, with the
 * names of the layers that use it.
 *
 * @category errors
 */
export class UnsupportedLottieError extends Schema.TaggedError<UnsupportedLottieError>(
  "corte/Assets/UnsupportedLottieError",
)("UnsupportedLottieError", {
  asset: Schema.String,
  path: Schema.String,
  features: Schema.NonEmptyArray(
    Schema.Struct({ feature: LottieFeature, layers: Schema.NonEmptyArray(Schema.String) }),
  ),
}) {
  override get message(): string {
    const uses = this.features.map(({ feature, layers }) => `${featureNames[feature]} (${layers.join(", ")})`)
    return `The Lottie "${this.asset}" uses what corte doesn't draw yet, ${uses.join("; ")}: ${this.path}`
  }
}

/**
 * A declared video is a Lottie animation corte can't read: it isn't a Lottie velato reads, such as
 * one Bodymovin 4 exported (`unreadable`), it loads a picture from the web (`linked`), or its
 * dotLottie archive holds more than one animation (`several`). `detail` says which, and what to do.
 *
 * @category errors
 */
export class UnreadableLottieError extends Schema.TaggedError<UnreadableLottieError>(
  "corte/Assets/UnreadableLottieError",
)("UnreadableLottieError", {
  asset: Schema.String,
  path: Schema.String,
  kind: Schema.Literals(["unreadable", "linked", "several"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return `The Lottie "${this.asset}" can't be read: ${this.detail}: ${this.path}`
  }
}
