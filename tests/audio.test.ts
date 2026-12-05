import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { assets } from "../examples/hello-video/settings.ts"
import { Composition, Film, Mix, Moment, Movie, Resvg, Sound, Video } from "corte"

const format = { width: 64, height: 32, fps: 25 }
const sampleRate = 48_000
const probe = Schema.fromJsonString(
  Schema.Struct({
    streams: Schema.Tuple([
      Schema.Struct({ codec_name: Schema.Literal("h264"), nb_read_frames: Schema.String }),
      Schema.Struct({
        codec_name: Schema.Literal("aac"),
        channels: Schema.Literal(2),
        time_base: Schema.Literal("1/48000"),
        duration_ts: Schema.Int,
      }),
    ]),
  }),
)

const Black = Video.view({ name: "Black", view: (h) => h.group() })

/** 1.8 seconds of film, 45 frames, under what `play` plays. */
const film = <E>(play: Effect.Effect<void, E, Film.Timeline>) =>
  Film.composition({
    video: format,
    assets,
    timeline: () => Film.shot(Black, Effect.andThen(play, Film.until(Moment.makeUnsafe("1.8 seconds")))),
  })

/** Waits until `seconds` into the film. */
const at = (seconds: number) => Film.until(Moment.makeUnsafe(Duration.seconds(seconds)))

/** `seconds` of samples, each from `sample(i)`. */
const samples = (seconds: number, sample: (i: number) => number) =>
  Float32Array.from({ length: Math.round(seconds * sampleRate) }, (_, i) => sample(i))
const silence = (seconds: number) => samples(seconds, () => 0)

/** The movie's sound, decoded: the RMS of a channel from one second to another. */
const decoded = Effect.fnUntraced(function* (output: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const processes = yield* ChildProcessSpawner.ChildProcessSpawner
  const pcmPath = path.join(path.dirname(output), "decoded.pcm")
  const code = yield* processes.exitCode(
    ChildProcess.make("ffmpeg", [
      "-v",
      "error",
      "-xerror",
      "-nostdin",
      "-i",
      output,
      "-map",
      "0:a:0",
      "-f",
      "s16le",
      pcmPath,
    ]),
  )
  if (code !== 0) return yield* Effect.die(`FFmpeg couldn't decode ${output}: exit code ${code}`)
  const bytes = yield* fs.readFile(pcmPath)
  yield* fs.remove(pcmPath)
  const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return (channel: 0 | 1, from: number, until: number) => {
    const start = Math.round(from * sampleRate)
    const end = Math.round(until * sampleRate)
    let sum = 0
    for (let i = start; i < end; i++) sum += (pcm.getInt16(i * 4 + channel * 2, true) / 32_768) ** 2
    return Math.sqrt(sum / (end - start))
  }
})

it.live(
  "mixes a film's sounds under its picture: each at its gain, the music ducked under dialogue, then silence",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const processes = yield* ChildProcessSpawner.ChildProcessSpawner
      const directory = yield* fs.makeTempDirectoryScoped()
      const output = path.join(directory, "video.mp4")

      // Music on the left, 1.4 s; a voice on the right, after 0.28 s of silence that's trimmed off.
      const music = Sound.fromSamples("music", {
        sampleRate,
        channels: [samples(1.4, (i) => 0.25 * Math.sin((2 * Math.PI * 440 * i) / sampleRate)), silence(1.4)],
        role: "music",
      })
      const voice = Sound.fromSamples("voice", {
        sampleRate,
        channels: [
          silence(0.88),
          samples(0.88, (i) => (i < 0.28 * sampleRate ? 0 : 0.625 * Math.sin((2 * Math.PI * 660 * i) / sampleRate))),
        ],
        role: "dialogue",
      })
      const prepared = yield* Composition.prepare(
        film(
          Effect.gen(function* () {
            yield* Sound.play(music, { gain: 0.5 })
            yield* at(0.36)
            yield* Sound.play(voice, { gain: 0.75, trimStart: "0.28 seconds" })
          }),
        ),
        undefined,
      )
      yield* Movie.render({ prepared, output, onProgress: () => Effect.void }).pipe(
        Effect.provide([Resvg.layer, Movie.Encoder.layer]),
      )
      // The soundtrack mixed for it is gone.
      expect(yield* fs.readDirectory(directory)).toEqual(["video.mp4"])

      const metadata = yield* processes.string(
        ChildProcess.make("ffprobe", [
          "-v",
          "error",
          "-count_frames",
          "-show_entries",
          "stream=codec_name,channels,time_base,duration_ts,nb_read_frames",
          "-of",
          "json",
          output,
        ]),
      )
      const {
        streams: [picture, sound],
      } = yield* Schema.decodeEffect(probe)(metadata)
      expect(picture.nb_read_frames).toBe("45")
      expect(sound.duration_ts).toBe(1.8 * sampleRate)

      const rms = yield* decoded(output)
      const unducked = rms(0, 0.1, 0.3)
      expect(unducked).toBeCloseTo(0.125 / Math.SQRT2, 2)
      expect(rms(1, 0.1, 0.34)).toBeLessThan(0.005)
      expect(rms(1, 0.45, 0.9)).toBeCloseTo((0.625 * 0.75) / Math.SQRT2, 2)
      expect(rms(0, 0.5, 0.9)).toBeLessThan(unducked * 0.8)
      expect(rms(1, 1, 1.1)).toBeLessThan(0.005)
      expect(rms(0, 1.15, 1.35)).toBeCloseTo(unducked, 2)
      expect(rms(0, 1.45, 1.75)).toBeLessThan(0.005)
      expect(rms(1, 1.45, 1.75)).toBeLessThan(0.005)
    }).pipe(Effect.provide(BunServices.layer)),
)

it.live("keeps the output as it was when the soundtrack under it can't be read", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "video.mp4")
    yield* fs.writeFileString(output, "previous output")
    const soundtrack = path.join(yield* fs.makeTempDirectoryScoped(), "soundtrack.wav")
    yield* fs.writeFile(soundtrack, new Uint8Array(32))
    const rgba = new Uint8Array(format.width * format.height * 4).fill(255)
    const error = yield* Effect.flip(
      Movie.write({ video: { ...format, durationInFrames: 1 }, frames: Stream.make(rgba), output, soundtrack }),
    )
    expect(error.message).toContain("FFmpeg")
    expect(yield* fs.readFileString(output)).toBe("previous output")
    expect(yield* fs.readDirectory(directory)).toEqual(["video.mp4"])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.live("filters each sound on its own: a megaphone thins a hum, a hall rings after a click", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "filtered.mp4")
    // A hum on one side, the same hum through the megaphone on the other, and a click in a hall.
    const hum = samples(0.6, (i) => 0.37 * Math.sin((2 * Math.PI * 120 * i) / sampleRate))
    const click = samples(0.2, (i) =>
      i < 0.05 * sampleRate ? 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sampleRate) : 0,
    )
    const left = Sound.fromSamples("left", { sampleRate, channels: [hum, silence(0.6)] })
    const right = Sound.fromSamples("right", { sampleRate, channels: [silence(0.6), hum] })
    const clicked = 1.2
    const prepared = yield* Composition.prepare(
      film(
        Effect.gen(function* () {
          yield* Sound.play(left, { filters: Mix.megaphone })
          yield* Sound.play(right)
          yield* at(clicked)
          yield* Sound.play(Sound.fromSamples("click", { sampleRate, channels: [click, click] }), { filters: Mix.hall })
        }),
      ),
      undefined,
    )
    yield* Movie.render({ prepared, output, onProgress: () => Effect.void }).pipe(
      Effect.provide([Resvg.layer, Movie.Encoder.layer]),
    )
    const rms = yield* decoded(output)
    expect(rms(1, 0.1, 0.5)).toBeGreaterThan(0.1)
    expect(rms(0, 0.1, 0.5)).toBeLessThan(rms(1, 0.1, 0.5) * 0.25)
    // The click is over 50 ms after 1.2 s; its echoes come back for a while after.
    expect(rms(0, clicked + 0.08, clicked + 0.4)).toBeGreaterThan(0.01)
  }).pipe(Effect.provide(BunServices.layer)),
)

it.live("ducks music and ambience under dialogue, and leaves effects as they are", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    // A bed on the left, and a line on the right from 0.5 s to 1 s.
    const level = Effect.fnUntraced(function* (role: Mix.Role) {
      const bed = Sound.fromSamples(`bed-${role}`, {
        sampleRate,
        channels: [samples(1.8, (i) => 0.25 * Math.sin((2 * Math.PI * 440 * i) / sampleRate)), silence(1.8)],
        role,
      })
      const line = Sound.fromSamples("line", {
        sampleRate,
        channels: [silence(0.5), samples(0.5, (i) => 0.5 * Math.sin((2 * Math.PI * 660 * i) / sampleRate))],
        role: "dialogue",
      })
      const prepared = yield* Composition.prepare(
        film(
          Effect.gen(function* () {
            yield* Sound.play(bed)
            yield* at(0.5)
            yield* Sound.play(line)
          }),
        ),
        undefined,
      )
      const output = path.join(directory, `${role}.wav`)
      expect(yield* Movie.soundtrack({ prepared, output })).toBe(true)
      const rms = yield* decoded(output)
      // How loud the bed is under the line, against before it.
      return rms(0, 0.6, 0.95) / rms(0, 0.1, 0.45)
    })
    expect(yield* level("music")).toBeLessThan(0.8)
    expect(yield* level("ambience")).toBeLessThan(0.8)
    expect(yield* level("effects")).toBeCloseTo(1, 2)
  }).pipe(Effect.provide(BunServices.layer)),
)
