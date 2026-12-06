import * as Effect from "effect/Effect"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Schema from "effect/Schema"

// What each shot of a written movie weighs: the bytes the encoder gave its frames, read back from
// the file. A shot of grain, noise or fast detail takes many more bits than a still title, and
// that's what makes a file big or a delivery's bitrate cap blur it.

// ffprobe's packets of the picture: each one a frame, its time in the stream's units and its size.
const Packets = Schema.Struct({
  packets: Schema.Array(Schema.Struct({ pts: Schema.optionalKey(Schema.Finite), size: Schema.FiniteFromString })),
})
const decodePackets = Schema.decodeUnknownEffect(Schema.fromJsonString(Packets))

/**
 * The size in bytes of each frame of `file`'s picture, in the order they show; nothing when the
 * file can't be read so, as without ffprobe.
 */
export const frameBytes = (file: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const json = yield* spawner.string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts,size",
        "-of",
        "json",
        file,
      ]),
    )
    const { packets } = yield* decodePackets(json)
    // Packets come in decoding order; a frame's place in the film is its place in showing order.
    return [...packets].sort((a, b) => (a.pts ?? 0) - (b.pts ?? 0)).map((packet) => packet.size)
  }).pipe(Effect.orElseSucceed(() => undefined))

/** What a shot's frames weigh in the file. */
export interface Weight {
  readonly bytes: number
  /** Its picture's bitrate, in kilobits a second. */
  readonly kbps: number
}

/**
 * What each shot's frames weigh, from each frame's size in the order they show: a shot's `from` and
 * `to` count the movie's frames. Nothing when the file doesn't have the frames rendered, as a GIF
 * that kept one frame for several.
 */
export const perShot = (
  bytes: ReadonlyArray<number>,
  shots: ReadonlyArray<{ readonly from: number; readonly to: number }>,
  count: number,
  fps: number,
): ReadonlyArray<Weight> | undefined => {
  if (bytes.length !== count || fps <= 0) return undefined
  return shots.map((shot) => {
    let sum = 0
    for (let index = Math.max(0, shot.from); index < Math.min(count, shot.to); index++) sum += bytes[index] ?? 0
    const frames = Math.min(count, shot.to) - Math.max(0, shot.from)
    return { bytes: sum, kbps: frames > 0 ? (sum * 8 * fps) / frames / 1000 : 0 }
  })
}
