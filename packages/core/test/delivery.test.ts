import { expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path } from "effect"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Film, Footage, Moment, Movie, Sound, Speech, Video } from "corte-video"
import { prepare } from "corte-video/Film"
import * as Loudness from "@corte/audio/Loudness"
import { services } from "../../../tests/support.ts"

// Delivery loudness: a film's mix brought to the loudness it's delivered at, as BS.1770 measures
// it, before the limiter, so no peak passes its ceiling.

const format = { width: 32, height: 16, fps: 10 }
const tone = (hertz: number, amplitude: number, seconds: number) =>
  Float32Array.from(
    { length: Math.round(48_000 * seconds) },
    (_, index) => amplitude * Math.sin((2 * Math.PI * hertz * index) / 48_000),
  )

const Black = Video.view({ name: "Black", view: (h) => h.group() })

/** Four seconds of film, at 10 fps: forty frames, under what `play` plays. */
const movie = <R>(play: Effect.Effect<void, Film.InvalidValueError, R>) =>
  Film.make({
    video: format,
    defaultFont,
    timeline: () => Film.shot(Black, Effect.andThen(play, Film.until(Moment.makeUnsafe("4 seconds")))),
  })

const at = (seconds: number) => Film.until(Moment.makeUnsafe(Duration.seconds(seconds)))

/** A 1 kHz sine in both channels, at `amplitude`, for `seconds`, as music. */
const sine = (name: string, amplitude: number, seconds = 4) => {
  const samples = tone(1000, amplitude, seconds)
  return Sound.fromSamples(name, { sampleRate: 48_000, channels: [samples, samples], role: "music" })
}

it.effect("brings the mix to the loudness it's delivered at, and listens to it there", () =>
  Effect.gen(function* () {
    // -20 LUFS as it's mixed.
    const prepared = yield* prepare(movie(Sound.play(sine("sine", 0.1))), undefined)
    for (const loudness of [-14, -23]) {
      const heard = yield* Movie.listen(prepared, { loudness })
      expect(heard.loudness).toBeCloseTo(loudness, 1)
      // A sine's true peak is its loudness, as the limiter never touches it.
      expect(heard.truePeak).toBeCloseTo(loudness, 0)
      // It was asked for: what platforms play at isn't held against it.
      expect(heard.warnings).toEqual([])
    }
  }).pipe(Effect.provide(services)),
)

it.live("writes the soundtrack at the loudness it's delivered at", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const output = path.join(yield* fs.makeTempDirectoryScoped(), "soundtrack.wav")
    const prepared = yield* prepare(movie(Sound.play(sine("sine", 0.1))), undefined)
    expect(yield* Movie.soundtrack(prepared, { output, loudness: -16 })).toBe(true)
    const bytes = yield* fs.readFile(output)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const frames = (bytes.byteLength - 44) / 4
    const channels = [0, 1].map((channel) =>
      Float32Array.from({ length: frames }, (_, index) => view.getInt16(44 + index * 4 + channel * 2, true) / 32_767),
    )
    expect(Loudness.integrated(channels)).toBeCloseTo(-16, 1)
  }).pipe(Effect.provide(services)),
)

it.effect("turns a mix up no further than 3 dB of limiting, and says how far short it stays", () =>
  Effect.gen(function* () {
    // A hum at -30 LUFS, and a hit 5 ms long peaking at -6 dBFS: brought to -14, the hit would be
    // squashed by over 10 dB, so the mix goes up only as far as 3 dB of limiting takes.
    const hit = tone(1000, 0.5, 0.005)
    const prepared = yield* prepare(
      movie(
        Effect.gen(function* () {
          yield* Sound.play(sine("hum", 0.03))
          yield* at(2)
          yield* Sound.play(Sound.fromSamples("hit", { sampleRate: 48_000, channels: [hit, hit] }))
        }),
      ),
      undefined,
    )
    const mixed = yield* Movie.listen(prepared)
    const heard = yield* Movie.listen(prepared, { loudness: -14 })
    // 7 dB up: the hit, with the hum under it, from -5.5 to 1.5 dBFS at the limiter, which holds it at -1.5.
    expect(mixed.loudness).toBeLessThan(-28)
    expect(heard.loudness - mixed.loudness).toBeGreaterThan(6)
    expect(heard.loudness - mixed.loudness).toBeLessThan(7.1)
    expect(heard.truePeak).toBeLessThan(-1)
    // As far as it's turned up, the limiter takes 3 dB, which isn't worth a word.
    expect(heard.warnings.map(({ message }) => message).filter((message) => message.includes("squashed"))).toEqual([])
    expect(heard.warnings).toMatchObject([
      {
        frame: 20,
        message: expect.stringMatching(
          /^Delivered at -14 LUFS, the mix reaches only -2\d\.\d.*At frame 20, "hit".*1\.0 dBFS before limiting/,
        ),
      },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("counts a peak between samples in the 3 dB of limiting, as the limiter hears it", () =>
  Effect.gen(function* () {
    // A 5 ms burst of +0.5, +0.5, -0.5, -0.5: its samples peak at -6 dBFS, the wave between them at
    // -3 dBTP. Turned up 7.5 dB, as its samples alone would let it be, the limiter would take 6 dB off it.
    const burst = Float32Array.from({ length: 240 }, (_, index) => (index % 4 < 2 ? 0.5 : -0.5))
    const prepared = yield* prepare(
      movie(
        Effect.gen(function* () {
          yield* Sound.play(sine("hum", 0.03))
          yield* at(2)
          yield* Sound.play(Sound.fromSamples("burst", { sampleRate: 48_000, channels: [burst, burst] }))
        }),
      ),
      undefined,
    )
    const mixed = yield* Movie.listen(prepared)
    expect(mixed.truePeak).toBeCloseTo(-3, 0)
    const heard = yield* Movie.listen(prepared, { loudness: -14 })
    // The gain, read off the hum before the burst: up to where the limiter takes 3 dB off the burst's
    // true peak, with the hum under it, from about -2.7 to 1.5 dBTP.
    const hum = { span: { startFrame: 0, durationInFrames: 15 } }
    const gain =
      (yield* Movie.listen(prepared, { ...hum, loudness: -14 })).loudness -
      (yield* Movie.listen(prepared, hum)).loudness
    expect(heard.warnings).toContainEqual({ frame: 20, message: expect.stringContaining('"burst"') })
    expect(gain).toBeGreaterThan(3.5)
    expect(gain).toBeLessThan(4.6)
    expect(heard.warnings.map(({ message }) => message).filter((message) => message.includes("squashed"))).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("locates a late peak inside layered sounds and ignores the one that cancels it", () =>
  Effect.gen(function* () {
    // All clips start together. The strongest individual signal opposes the
    // peak on the right, and the left channel is quieter.
    const layer = (name: string, amplitude: number) => {
      const right = new Float32Array(48_000 * 4)
      right.set(tone(1000, amplitude, 0.01), 48_000 * 3)
      return Sound.fromSamples(name, { sampleRate: 48_000, channels: [new Float32Array(right.length), right] })
    }
    const prepared = yield* prepare(
      movie(
        Effect.gen(function* () {
          yield* Sound.play(layer("opposing", -3))
          yield* Sound.play(layer("clack", 2.5))
          yield* Sound.play(layer("thud", 2))
        }),
      ),
      undefined,
    )
    const heard = yield* Movie.listen(prepared)
    expect(heard.warnings).toContainEqual({ frame: 30, message: expect.stringContaining('"clack"') })
  }).pipe(Effect.provide(services)),
)

it.effect("says how far the limiter pulls a span down as it comes back from a hit just before it", () =>
  Effect.gen(function* () {
    // A hum, and a hit 40 ms long at +6 dBFS ending 10 ms before the span: the limiter is still coming
    // back up from it when the span starts.
    const hit = tone(1000, 2, 0.04)
    const prepared = yield* prepare(
      movie(
        Effect.gen(function* () {
          yield* Sound.play(sine("hum", 0.03))
          yield* at(1.95)
          yield* Sound.play(Sound.fromSamples("hit", { sampleRate: 48_000, channels: [hit, hit] }))
        }),
      ),
      undefined,
    )
    const heard = yield* Movie.listen(prepared, { span: { startFrame: 20, durationInFrames: 1 } })
    expect(heard.warnings).toContainEqual({
      frame: 19,
      message: expect.stringContaining('"hit" (sound #2, starting at frame 19)'),
    })
    expect(heard.warnings.map(({ message }) => message)).toContainEqual(
      expect.stringMatching(/^The limiter pulls the mix's peaks down \d+\.\d dB: it may sound squashed/),
    )
  }).pipe(Effect.provide(services)),
)

it.effect("turns a mix held hard by the limiter down to its loudness, and not past it into silence", () =>
  Effect.gen(function* () {
    // A sine at +20 dBFS, which the limiter holds at its ceiling: brought to -23, it's turned down
    // about 43 dB, and to -6 about 26, where the limiter no longer touches it.
    const prepared = yield* prepare(movie(Sound.play(sine("hot", 10))), undefined)
    for (const loudness of [-23, -6]) {
      const heard = yield* Movie.listen(prepared, { loudness })
      expect(heard.loudness).toBeCloseTo(loudness, 1)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("delivers silence, and a mix too quiet for BS.1770 to measure, as they're mixed", () =>
  Effect.gen(function* () {
    const silent = yield* prepare(movie(Sound.play(sine("nothing", 0))), undefined)
    const nothing = yield* Movie.listen(silent, { loudness: -14 })
    expect(nothing.loudness).toBe(Number.NEGATIVE_INFINITY)
    expect(nothing.truePeak).toBe(Number.NEGATIVE_INFINITY)
    // -100 dBFS, under the -70 LUFS gate: left where it is, not turned up to the limiter.
    const faint = yield* prepare(movie(Sound.play(sine("faint", 0.00001))), undefined)
    const heard = yield* Movie.listen(faint, { loudness: -14 })
    expect(heard.loudness).toBe(Number.NEGATIVE_INFINITY)
    expect(heard.truePeak).toBeCloseTo(-100, 0)
  }).pipe(Effect.provide(services)),
)

it.effect(
  "lands every mix on its loudness, or under it at the limit with a warning, never over",
  () =>
    Effect.gen(function* () {
      const hit = tone(1000, 0.5, 0.005)
      const mixes = {
        clean: Sound.play(sine("clean", 0.1)),
        hot: Sound.play(sine("hot", 10)),
        faint: Sound.play(sine("faint", 0.001)),
        // Half a second, then silence: turned down, its quiet edges fall under the gate.
        brief: Sound.play(sine("brief", 0.1, 0.5)),
        hits: Effect.gen(function* () {
          yield* Sound.play(sine("hum", 0.03))
          yield* at(2)
          yield* Sound.play(Sound.fromSamples("hit", { sampleRate: 48_000, channels: [hit, hit] }))
        }),
      }
      for (const [name, play] of Object.entries(mixes)) {
        const prepared = yield* prepare(movie(play), undefined)
        for (const loudness of [-6, -14, -23, -40, -69]) {
          const heard = yield* Movie.listen(prepared, { loudness })
          const short = heard.warnings.some(({ message }) => message.startsWith(`Delivered at ${loudness} LUFS`))
          const landed = Math.abs(heard.loudness - loudness) < 0.1
          expect({ name, loudness, over: heard.loudness > loudness + 0.1 }).toEqual({ name, loudness, over: false })
          expect({ name, loudness, landed: landed || short }).toEqual({ name, loudness, landed: true })
        }
      }
    }).pipe(Effect.provide(services)),
  // Twenty-five deliveries, each a few mixes.
  60_000,
)

it.effect("measures the whole film: a span gets the film's gain, and sounds as it does in the film", () =>
  Effect.gen(function* () {
    // Quiet for two seconds, then 20 dB louder for two: the quiet half is gated out of the whole.
    const prepared = yield* prepare(
      movie(
        Effect.gen(function* () {
          yield* Sound.play(sine("quiet", 0.01, 2))
          yield* at(2)
          yield* Sound.play(sine("loud", 0.1, 2))
        }),
      ),
      undefined,
    )
    const whole = yield* Movie.listen(prepared, { loudness: -14 })
    const quiet = yield* Movie.listen(prepared, { span: { startFrame: 0, durationInFrames: 18 }, loudness: -14 })
    const loud = yield* Movie.listen(prepared, { span: { startFrame: 22, durationInFrames: 18 }, loudness: -14 })
    expect(whole.loudness).toBeCloseTo(-14, 1)
    // The loud half is the whole, give or take the blocks over the change; the quiet one 20 dB under it.
    expect(loud.loudness).toBeCloseTo(-14, 0)
    expect(quiet.loudness - loud.loudness).toBeCloseTo(-20, 1)
    // Only the whole is held to where it's delivered.
    expect(quiet.warnings.map(({ message }) => message).filter((message) => message.startsWith("Delivered"))).toEqual(
      [],
    )
  }).pipe(Effect.provide(services)),
)

class Loud extends Speech.Voice<Loud>()("delivery/Loud") {}

it.effect("combines the stems of one nest while keeping two plays of it separate", () =>
  Effect.gen(function* () {
    const film = Film.make({
      video: format,
      defaultFont,
      timeline: () =>
        Effect.gen(function* () {
          const samples = tone(1000, 0.5, 0.1)
          const cut = yield* Film.nest(
            "theme",
            Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Sound.play(sine("music", 0.5, 0.1))
                yield* Sound.play(Sound.fromSamples("beat", { sampleRate: 48_000, channels: [samples, samples] }))
                yield* Effect.sleep("1 second")
              }),
            ),
            { size: format },
          )
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              yield* at(1)
              yield* Footage.play(cut, { gain: 0.6 })
              yield* Footage.play(cut)
              yield* Sound.play(sine("bell", 0.9, 0.1))
              yield* at(2)
            }),
          )
        }),
    })
    const heard = yield* Movie.listen(yield* prepare(film, undefined))
    expect(heard.warnings).toContainEqual({
      frame: 10,
      message: expect.stringMatching(/"theme" \(nest #2, starting at frame 10\).*0\.0 dBFS before limiting/),
    })
  }).pipe(Effect.provide(services)),
)

it.effect("distinguishes two lines by the same voice in a selection", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Loud.say("First.")
        yield* at(2)
        yield* Loud.say("Again.", { gain: 4 })
      }),
    ).pipe(
      Film.provide(
        Loud.toLayer({
          speak: (lines) =>
            Effect.succeed(lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [tone(300, 0.7, 0.2)] }))),
        }),
      ),
    )
    const prepared = yield* prepare(film, undefined)
    const heard = yield* Movie.listen(prepared, { span: { startFrame: 19, durationInFrames: 8 } })
    expect(heard.warnings).toContainEqual({
      frame: 20,
      message: expect.stringContaining('"delivery/Loud" (line #2, starting at frame 20)'),
    })
  }).pipe(Effect.provide(services)),
)

it.effect("turns the voices and what's under them alike: a line stands as far over the music", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Sound.play(sine("hum", 0.05))
        yield* at(1)
        yield* Loud.say("Clear.")
      }),
    ).pipe(
      Film.provide(
        Loud.toLayer({
          speak: (lines) =>
            Effect.succeed(lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [tone(300, 0.3, 1)] }))),
        }),
      ),
    )
    const prepared = yield* prepare(film, undefined)
    const mixed = yield* Movie.listen(prepared)
    const delivered = yield* Movie.listen(prepared, { loudness: mixed.loudness + 6 })
    const [line] = mixed.lines
    const [same] = delivered.lines
    expect(same?.dialogue.margin).toBeCloseTo(line?.dialogue.margin ?? Number.NaN, 1)
    expect((same?.dialogue.voice ?? 0) - (line?.dialogue.voice ?? 0)).toBeCloseTo(6, 1)
  }).pipe(Effect.provide(services)),
)

it.effect("refuses a loudness no mix is delivered at", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare(movie(Sound.play(sine("sine", 0.1))), undefined)
    for (const loudness of [3, -80, Number.NaN]) {
      const error = yield* Effect.flip(Movie.listen(prepared, { loudness }))
      expect(error._tag).toBe("SchemaError")
    }
  }).pipe(Effect.provide(services)),
)
