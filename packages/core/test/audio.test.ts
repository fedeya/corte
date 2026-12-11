import { expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { assets } from "../../../examples/hello-video/settings.ts"
import { Composition, Film, Futz, Mix, Moment, Movie, Skia, Sound, Video } from "corte-video"
import { renderPixels } from "../../../tests/pixel-film.ts"
import { services } from "../../../tests/support.ts"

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
const decoded = (output: string) =>
  Effect.map(pcmOf(output), (pcm) => (channel: 0 | 1, from: number, until: number) => {
    const start = Math.round(from * sampleRate)
    const end = Math.round(until * sampleRate)
    let sum = 0
    for (let i = start; i < end; i++) sum += (pcm.getInt16(i * 4 + channel * 2, true) / 32_768) ** 2
    return Math.sqrt(sum / (end - start))
  })

/** How many times a second a channel crosses zero from one second to another: twice its pitch. */
const crossings = (pcm: DataView, channel: 0 | 1, from: number, until: number) => {
  let count = 0
  let before = 0
  for (let i = Math.round(from * sampleRate); i < Math.round(until * sampleRate); i++) {
    const sample = pcm.getInt16(i * 4 + channel * 2, true)
    if (sample !== 0) {
      if (before !== 0 && Math.sign(sample) !== Math.sign(before)) count++
      before = sample
    }
  }
  return count / (until - from)
}

/** The movie's sound, decoded to 16-bit stereo samples. */
const pcmOf = Effect.fnUntraced(function* (output: string) {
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
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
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
      yield* Movie.render(prepared, { output }).pipe(Effect.provide(Skia.layer))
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
      // After the line the music comes back over the duck's release, most of the way in a fifth of a
      // second, all of the way in a little more.
      expect(rms(0, 1.15, 1.35)).toBeGreaterThan(unducked * 0.75)
      expect(rms(0, 1.15, 1.35)).toBeLessThan(unducked * 1.01)
      expect(rms(0, 1.45, 1.75)).toBeLessThan(0.005)
      expect(rms(1, 1.45, 1.75)).toBeLessThan(0.005)
    }).pipe(Effect.provide(services)),
)

it.live("keeps the output as it was when the soundtrack under it can't be read", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "video.mp4")
    yield* fs.writeFileString(output, "previous output")
    const parts = yield* fs.makeTempDirectoryScoped()
    const soundtrack = path.join(parts, "soundtrack.wav")
    yield* fs.writeFile(soundtrack, new Uint8Array(32))
    const rgba = new Uint8Array(format.width * format.height * 4).fill(255)
    const picture = path.join(parts, "picture.mp4")
    yield* renderPixels({
      video: { ...format, durationInFrames: 1 },
      frames: () => Effect.succeed(rgba),
      output: picture,
    })
    const error = yield* Effect.flip(Movie.join([picture], { output, soundtrack }))
    expect(error.message).toContain("FFmpeg")
    expect(yield* fs.readFileString(output)).toBe("previous output")
    expect(yield* fs.readDirectory(directory)).toEqual(["video.mp4"])
  }).pipe(Effect.provide(services)),
)

it.live("delivers a movie's sound at the loudness the render asks for", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    // A sine at a tenth of full scale in both channels: -20 LUFS as it's mixed.
    const sine = samples(1.8, (i) => 0.1 * Math.sin((2 * Math.PI * 1000 * i) / sampleRate))
    const prepared = yield* Composition.prepare(
      film(Sound.play(Sound.fromSamples("sine", { sampleRate, channels: [sine, sine], role: "music" }))),
      undefined,
    )
    const mixed = path.join(directory, "mixed.mp4")
    yield* Movie.render(prepared, { output: mixed }).pipe(Effect.provide(Skia.layer))
    expect((yield* decoded(mixed))(0, 0.3, 1.5)).toBeCloseTo(0.1 / Math.SQRT2, 2)
    // Delivered 6 dB up, twice as loud.
    const delivered = path.join(directory, "delivered.mp4")
    yield* Movie.render(prepared, { output: delivered, loudness: -14 }).pipe(Effect.provide(Skia.layer))
    expect((yield* decoded(delivered))(0, 0.3, 1.5)).toBeCloseTo((0.1 * 10 ** (6 / 20)) / Math.SQRT2, 2)
  }).pipe(Effect.provide(services)),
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
          yield* Sound.play(left, { filters: Futz.megaphone() })
          yield* Sound.play(right)
          yield* at(clicked)
          yield* Sound.play(Sound.fromSamples("click", { sampleRate, channels: [click, click] }), {
            filters: Futz.hall(),
          })
        }),
      ),
      undefined,
    )
    yield* Movie.render(prepared, { output }).pipe(Effect.provide(Skia.layer))
    const rms = yield* decoded(output)
    expect(rms(1, 0.1, 0.5)).toBeGreaterThan(0.1)
    expect(rms(0, 0.1, 0.5)).toBeLessThan(rms(1, 0.1, 0.5) * 0.25)
    // The click is over 50 ms after 1.2 s; its echoes come back for a while after.
    expect(rms(0, clicked + 0.08, clicked + 0.4)).toBeGreaterThan(0.01)
  }).pipe(Effect.provide(services)),
)

it.live("rings a space out as one tail that dies away by 60 dB over its length", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const output = path.join(yield* fs.makeTempDirectoryScoped(), "space.wav")
    // A click in both ears, every frequency at once, through a space and nothing else.
    const burst = samples(0.02, (i) => (i === 0 ? 0.9 : 0))
    const prepared = yield* Composition.prepare(
      film(
        Effect.gen(function* () {
          yield* at(0.1)
          yield* Sound.play(Sound.fromSamples("burst", { sampleRate, channels: [burst, burst] }), {
            filters: [Mix.reverb({ tail: "1.5 seconds", wet: 1 })],
          })
        }),
      ),
      undefined,
    )
    expect(yield* Movie.soundtrack(prepared, { output })).toBe(true)
    const rms = yield* decoded(output)
    // Every tenth of a second rings, ever fainter: one tail, not echoes with silence between.
    const windows = Array.from({ length: 14 }, (_, index) => rms(0, 0.2 + index * 0.1, 0.3 + index * 0.1))
    for (const [index, level] of windows.entries()) {
      expect(level, `at ${(0.2 + index * 0.1).toFixed(1)} s`).toBeGreaterThan(0)
      if (index > 0) expect(level).toBeLessThan((windows[index - 1] ?? 0) * 1.2)
    }
    // 60 dB over 1.5 s is 40 dB a second: a second on, a hundredth as loud.
    const drop = 20 * Math.log10(rms(0, 1.2, 1.3) / rms(0, 0.2, 0.3))
    expect(drop).toBeLessThan(-34)
    expect(drop).toBeGreaterThan(-46)
    // The same burst in both ears rings differently in each, so the space is wide.
    const pcm = yield* pcmOf(output)
    let [left, right, both] = [0, 0, 0]
    for (let i = Math.round(0.2 * sampleRate); i < Math.round(0.8 * sampleRate); i++) {
      const l = pcm.getInt16(i * 4, true)
      const r = pcm.getInt16(i * 4 + 2, true)
      left += l * l
      right += r * r
      both += l * r
    }
    expect(Math.abs(both / Math.sqrt(left * right))).toBeLessThan(0.2)
    // And it's the same on every render.
    const again = path.join(path.dirname(output), "again.wav")
    expect(yield* Movie.soundtrack(prepared, { output: again })).toBe(true)
    const [first, second] = [yield* fs.readFile(output), yield* fs.readFile(again)]
    expect(Buffer.compare(first, second)).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.live("moves a pitch, lifts a band, wavers, and plays every filter in a chain", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const tone = (name: string, hertz: number, side: 0 | 1, seconds = 0.8) => {
      const sound = samples(seconds, (i) => 0.2 * Math.sin((2 * Math.PI * hertz * i) / sampleRate))
      return Sound.fromSamples(name, {
        sampleRate,
        channels: side === 0 ? [sound, silence(seconds)] : [silence(seconds), sound],
      })
    }
    const output = path.join(directory, "filters.wav")
    const prepared = yield* Composition.prepare(
      film(
        Effect.gen(function* () {
          // An octave up on the left; a band lifted by 12 dB on the right.
          yield* Sound.play(tone("low", 220, 0), { filters: [Mix.pitch(12)] })
          yield* Sound.play(tone("band", 1000, 1), { filters: [Mix.eq({ frequency: 1000, gain: 12 })] })
          yield* at(0.9)
          // Wavering four times a second on the left; the same band, untouched, on the right.
          yield* Sound.play(tone("steady", 300, 0), { filters: [Mix.tremolo({ frequency: 4, depth: 1 })] })
          yield* Sound.play(tone("plain", 1000, 1))
        }),
      ),
      undefined,
    )
    expect(yield* Movie.soundtrack(prepared, { output })).toBe(true)
    const pcm = yield* pcmOf(output)
    const rms = yield* decoded(output)
    // Twice 440 crossings a second, an octave above 220 Hz, at the same speed.
    expect(crossings(pcm, 0, 0.1, 0.7)).toBeGreaterThan(840)
    expect(crossings(pcm, 0, 0.1, 0.7)).toBeLessThan(920)
    expect(rms(1, 0.1, 0.7) / rms(1, 1.0, 1.6)).toBeGreaterThan(3.5)
    // A trough and a crest of the tremolo, a quarter of a second apart.
    const windows = Array.from({ length: 24 }, (_, index) => rms(0, 1.0 + index * 0.025, 1.025 + index * 0.025))
    expect(Math.min(...windows)).toBeLessThan(Math.max(...windows) * 0.3)

    // Every filter, one after another, and every chain of Futz: each one FFmpeg runs.
    const chained = path.join(directory, "chained.wav")
    const all = [
      Mix.highpass(100),
      Mix.lowpass(8000),
      Mix.eq({ frequency: 800, gain: -6, width: 2 }),
      Mix.drive(0.3),
      Mix.crush({ bits: 6, sampleRate: 11_025 }),
      Mix.compress(0.8),
      Mix.echo({ delay: "120 millis", decay: 0.3 }),
      Mix.reverb({ tail: "1 second" }),
      Mix.pitch(-5),
      Mix.tremolo({ frequency: 6, depth: 0.5 }),
    ]
    const chains = [
      Futz.telephone({ grit: 0.2 }),
      Futz.radio(),
      Futz.megaphone(),
      Futz.walkieTalkie(),
      Futz.stadium(),
      Futz.room(),
      Futz.hall(),
      Futz.cathedral(),
      Futz.cave(),
      Futz.nextRoom(),
      Futz.underwater(),
      Futz.monster(),
      Futz.chipmunk(),
      Futz.robot(),
      Futz.ghost(),
    ]
    const everything = yield* Composition.prepare(
      film(
        Effect.gen(function* () {
          yield* Sound.play(tone("all", 440, 0, 0.3), { filters: all })
          for (const [index, filters] of chains.entries()) {
            yield* Sound.play(tone(`chain ${index}`, 440, 1, 0.1), { filters, gain: 0.3 })
          }
        }),
      ),
      undefined,
    )
    expect(yield* Movie.soundtrack(everything, { output: chained })).toBe(true)
    expect((yield* decoded(chained))(0, 0, 0.3)).toBeGreaterThan(0.005)
  }).pipe(Effect.provide(services)),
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
      expect(yield* Movie.soundtrack(prepared, { output })).toBe(true)
      const rms = yield* decoded(output)
      // How loud the bed is under the line, against before it.
      return rms(0, 0.6, 0.95) / rms(0, 0.1, 0.45)
    })
    expect(yield* level("music")).toBeLessThan(0.8)
    expect(yield* level("ambience")).toBeLessThan(0.8)
    expect(yield* level("effects")).toBeCloseTo(1, 2)
  }).pipe(Effect.provide(services)),
)
