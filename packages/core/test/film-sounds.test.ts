import { describe, expect, it } from "@effect/vitest"
import { Data, Duration, Effect, Schema } from "effect"
import { assets } from "../../../examples/hello-video/settings.ts"
import { Captions, Composition, Film, Foley, Futz, Mix, Sound, Speech, Video } from "corte-video"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"
import { clipsOf } from "../../../tests/fixtures/mix.ts"
import { services } from "../../../tests/support.ts"

// What a film plays besides its own synths: corte's sound effects, sounds from samples in hand,
// filters on sounds and lines, and captions burned into the picture.

const video = { width: 40, height: 20, fps: 10 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })

class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}

const take = (seconds: number) => {
  const samples = Math.round(24_000 * seconds)
  const tone = stereoPcm16(24_000, samples)
  for (let i = 0; i < samples; i++) tone.write(i, 8000, 8000)
  return tone.bytes
}
const voice = Narrator.toLayer({ speak: (lines) => Effect.succeed(lines.map(() => take(0.5))) })

const header = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  return { channels: view.getUint16(22, true), rate: view.getUint32(24, true) }
}

describe("A film's sounds", () => {
  it.effect("plays corte's effects, each options' sound one sound, named by them", () =>
    Effect.gen(function* () {
      const film = Film.composition({
        video,
        assets,
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Sound.play(Foley.impact())
              yield* Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" })
              yield* Effect.sleep("1 second")
              yield* Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" })
              yield* Sound.play(Foley.whoosh())
              yield* Effect.sleep("1 second")
            }),
          ),
      })
      const prepared = yield* Composition.prepare(film, undefined)
      const clips = clipsOf(prepared)
      expect(clips.map(({ name }) => name)).toEqual([
        "corte/impact",
        'corte/whoosh (length: "800 millis")',
        'corte/whoosh (length: "800 millis")',
        'corte/whoosh (length: "450 millis")',
      ])
      // The second whoosh's peak, 0.48 s into it, is at 1 s: it starts at 0.52 s, on frame 5.
      expect(clips[2]?.startFrame).toBe(5)
      expect(Foley.whoosh({ length: "0.8 seconds" })).toBe(Foley.whoosh({ length: "800 millis" }))
      expect(Foley.chime({ notes: [60, 64, 67, 72, 76] })).toBe(Foley.chime())
      // Lengths a fraction of a millisecond apart are two sounds.
      expect(Foley.whoosh({ length: "450.2 millis" })).not.toBe(Foley.whoosh({ length: "450.4 millis" }))
    }).pipe(Effect.provide(services)),
  )

  it.effect("plays a struck effect at a rate, as a tape faster or slower, named by what isn't its default", () =>
    Effect.gen(function* () {
      expect(Foley.impact({ rate: 1 })).toBe(Foley.impact())
      expect(Foley.impact({ rate: 2 }).name).toBe("corte/impact (rate: 2)")
      expect(Duration.toMillis(Foley.impact({ rate: 2 }).length)).toBeCloseTo(300)
      expect(Duration.toMillis(Foley.impact({ rate: 0.5 }).length)).toBeCloseTo(1200)
      // A register struck once rings out sooner than one struck twice, its default.
      expect(Foley.kaching({ strikes: 2 })).toBe(Foley.kaching())
      expect(Duration.toMillis(Foley.kaching({ strikes: 1 }).length)).toBeCloseTo(880)
      expect(Duration.toMillis(Foley.kaching().length)).toBeCloseTo(1000)
      // A rate that isn't one fails the film when it's played, saying why.
      const film = Film.composition({
        video,
        assets,
        timeline: () => Film.shot(Black, Effect.andThen(Sound.play(Foley.zap({ rate: 0 })), Effect.sleep("1 second"))),
      })
      const error = yield* Effect.flip(Composition.prepare(film, undefined))
      expect(error.message).toContain(`"corte/zap" can't take its args`)
    }).pipe(Effect.provide(services)),
  )

  it.effect("is loudest on the frame of the cut it peaks on, or late at the end of its frame, never early", () =>
    Effect.gen(function* () {
      const fps = 30
      // The loudest frame of a whoosh played on the cut, with the cut this far into its frame, and by
      // how many decibels it's louder than the next loudest.
      const loudest = Effect.fnUntraced(function* (into: number) {
        const film = Film.composition({
          video: { ...video, fps },
          assets,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Black, Effect.sleep(Duration.seconds((30 + into) / fps)))
              yield* Film.shot(
                Black,
                Effect.andThen(Sound.play(Foley.whoosh(), { sync: "peak" }), Effect.sleep("1 second")),
                { key: "after" },
              )
            }),
        })
        const prepared = yield* Composition.prepare(film, undefined)
        const [clip] = clipsOf(prepared)
        const bytes = clip?.wav ?? new Uint8Array()
        const { channels, rate } = header(bytes)
        const pcm = new DataView(bytes.buffer, bytes.byteOffset + 44, bytes.byteLength - 44)
        // The energy of each of the film's frames, from the clip's, which starts on a frame's start.
        const energy = new Map<number, number>()
        for (let index = 0; index < pcm.byteLength / 2 / channels; index++) {
          const frame = (clip?.startFrame ?? 0) + Math.floor((index * fps) / rate)
          const sample = pcm.getInt16(index * 2 * channels, true) / 32_767
          energy.set(frame, (energy.get(frame) ?? 0) + sample * sample)
        }
        const [first, second] = [...energy].sort((a, b) => b[1] - a[1])
        return { frame: first?.[0], by: 10 * Math.log10((first?.[1] ?? 0) / (second?.[1] ?? 1)) }
      })
      for (const into of [0, 0.25, 0.5, 0.75]) {
        const { frame, by } = yield* loudest(into)
        expect(frame).toBe(30)
        expect(by).toBeGreaterThan(0.5)
      }
      // Late in its frame, the frame after can be louder; the one before never is.
      for (const into of [0.9, 0.99]) expect([30, 31]).toContain((yield* loudest(into)).frame)
    }).pipe(Effect.provide(services)),
  )

  it.effect(
    "makes a kind of sound by its args, the same args one sound, beside a sound of yours named as corte's",
    () =>
      Effect.gen(function* () {
        const tick = Sound.make("tick", { args: { hertz: Schema.Finite } }, ({ hertz }) => ({
          length: "0.1 seconds",
          render: (age) => Math.sin(2 * Math.PI * hertz * age),
        }))
        const impact = Sound.synth("impact", { length: "0.3 seconds", render: () => 0.1 })
        const timeline = Effect.gen(function* () {
          yield* Sound.play(tick({ hertz: 880 }))
          yield* Sound.play(tick({ hertz: 880 }))
          yield* Sound.play(tick({ hertz: 660 }))
          yield* Sound.play(impact)
          yield* Sound.play(Foley.impact())
          yield* Effect.sleep("1 second")
        })
        const layout = yield* Film.layout(Film.shot(Black, timeline))
        expect(layout.timing.sounds.map(({ sound }) => sound)).toEqual([
          "tick (hertz: 880)",
          "tick (hertz: 880)",
          "tick (hertz: 660)",
          "impact",
          "corte/impact",
        ])
        expect(tick({ hertz: 880 })).toBe(tick({ hertz: 880 }))
      }),
  )

  it.effect("fails on a sound it can't play, saying why", () =>
    Effect.gen(function* () {
      const fail = (timeline: Effect.Effect<unknown, Film.InvalidValueError, Film.Timeline>) =>
        Effect.map(
          Effect.flip(Film.layout(Film.shot(Black, Effect.andThen(timeline, Effect.sleep("1 second"))))),
          (error) => error.message,
        )
      const endless = Sound.synth("drone", { length: Duration.infinity, render: () => 0 })
      expect(yield* fail(Sound.play(endless))).toBe(
        '"drone" lasts Infinity: a sound lasts some time, and not forever (in the shot "Black", at 0 s)',
      )
      const backwards = Sound.synth("backwards", { length: "-1 seconds", render: () => 0 })
      expect(yield* fail(Sound.play(backwards))).toBe(
        '"backwards" lasts -1s: a sound lasts some time, and not forever (in the shot "Black", at 0 s)',
      )
      const late = Sound.synth("late", { length: "0.2 seconds", points: { hit: "1 second" }, render: () => 0 })
      expect(yield* fail(Sound.play(late, { sync: "hit" }))).toBe(
        '"late" has its point "hit" at 1s, outside it: a point is from its start to its end, 200ms (in the shot "Black", at 0 s)',
      )
      // @ts-expect-error a whoosh has no point "peek"
      expect(yield* fail(Sound.play(Foley.whoosh(), { sync: "peek" }))).toBe(
        '"corte/whoosh (length: "450 millis")" has no point "peek": play it on its "start" or "end", or on "peak" (in the shot "Black", at 0 s)',
      )
      const tone = Sound.make(
        "tone",
        { args: { hertz: Schema.Finite.check(Schema.isBetween({ minimum: 20, maximum: 20_000 })) } },
        ({ hertz }) => ({ length: "0.1 seconds", render: (age) => Math.sin(2 * Math.PI * hertz * age) }),
      )
      expect(yield* fail(Sound.play(tone({ hertz: 30_000 })))).toBe(
        '"tone" can\'t take its args: Expected a value between 20 and 20000\n  at ["hertz"] (in the shot "Black", at 0 s)',
      )
    }),
  )

  it.effect("fails on two sounds of one name, pointing to a kind of them", () =>
    Effect.gen(function* () {
      const tick = (hertz: number) =>
        Sound.synth(`tick ${hertz}`, { length: "0.1 seconds", render: (age) => Math.sin(2 * Math.PI * hertz * age) })
      const error = yield* Effect.flip(
        Film.layout(Film.shot(Black, Effect.andThen(Sound.play(tick(880)), Sound.play(tick(880))))),
      )
      expect(error.message).toBe(
        'Two different sounds are named "tick 880": the film finds each by its name, so make each once, as a value, and make sounds that differ by a value with Sound.make(name, { args }, …), which gives the same args the same sound',
      )
    }),
  )

  it("takes any sound where a sound is all it needs", () => {
    const sounds: ReadonlyArray<Sound.Sound> = [Foley.impact(), Foley.whoosh(), Foley.chime()]
    expect(sounds.every(Sound.isSound)).toBe(true)
    expect(Sound.isSound({ name: "impact" })).toBe(false)
  })

  it.effect("plays samples in hand at their own rate, every channel kept", () =>
    Effect.gen(function* () {
      const left = Float32Array.from({ length: 22_050 }, () => 0.5)
      const right = Float32Array.from({ length: 22_050 }, () => -0.25)
      const score = Sound.fromSamples("score", { sampleRate: 44_100, channels: [left, right], role: "music" })
      expect(Duration.toSeconds(score.length)).toBe(0.5)
      const film = Film.composition({
        video,
        assets,
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Effect.sleep("0.25 seconds")
              yield* Sound.play(score)
              yield* Effect.sleep("1 second")
            }),
          ),
      })
      const prepared = yield* Composition.prepare(film, undefined)
      const clip = clipsOf(prepared)[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      expect(clip).toMatchObject({ startFrame: 2, role: "music" })
      expect(header(clip.wav)).toEqual({ channels: 2, rate: 44_100 })
      // Half a frame of silence at 44.1 kHz, 2,205 samples, then left and right as they were.
      const view = new DataView(clip.wav.buffer, clip.wav.byteOffset + 44)
      const sample = (index: number, channel: number) => view.getInt16((index * 2 + channel) * 2, true) / 32_767
      expect([sample(2204, 0), sample(2204, 1)]).toEqual([0, 0])
      expect(sample(2205, 0)).toBeCloseTo(0.5, 3)
      expect(sample(2205, 1)).toBeCloseTo(-0.25, 3)
    }).pipe(Effect.provide(services)),
  )

  it.effect("fails on samples at a rate that isn't one, or no samples at all", () =>
    Effect.gen(function* () {
      const fail = (sound: Sound.Sound) =>
        Effect.flip(Film.layout(Film.shot(Black, Effect.andThen(Sound.play(sound), Effect.sleep("1 second")))))
      const odd = yield* fail(Sound.fromSamples("odd", { sampleRate: 44_100.5, channels: [new Float32Array(10)] }))
      expect(odd.message).toBe(
        '"odd" has samples at 44100.5 a second: a sample rate is a whole number above 0, as 48,000 (in the shot "Black", at 0 s)',
      )
      const none = yield* fail(Sound.fromSamples("none", { sampleRate: 48_000, channels: [new Float32Array(0)] }))
      expect(none.message).toBe(
        '"none" has no samples: give it a channel of them, or two for stereo (in the shot "Black", at 0 s)',
      )
    }),
  )
})

describe("Filters", () => {
  it.effect("put a sound and a line through filters before they're mixed", () =>
    Effect.gen(function* () {
      const film = Film.composition({
        video,
        assets,
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Sound.play(Foley.click(), { filters: [Mix.lowpass(800)] })
              yield* Narrator.say("Hello.", { filters: Futz.hall() })
            }),
          ),
      }).pipe(Composition.provide(voice))
      const prepared = yield* Composition.prepare(film, undefined)
      const clips = clipsOf(prepared)
      // As the timing keeps them: the hall's tail as a Duration.
      expect(clips.map(({ filters }) => filters)).toEqual([
        [{ _tag: "Lowpass", frequency: 800 }],
        [{ _tag: "Reverb", tail: Duration.seconds(2.5), wet: 0.45 }],
      ])
    }).pipe(Effect.provide(services)),
  )

  it.effect("fail the film when one isn't a filter, naming what goes through it", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Film.layout(Film.shot(Black, Narrator.say("Hello.", { filters: [Mix.highpass(30_000)] }))).pipe(
          Effect.provide(voice),
        ),
      )
      expect(error.reason._tag).toBe("InvalidValueError")
      expect(error.message).toBe(
        '"Hello." goes through a highpass at 30000 Hz: a highpass\'s frequency is from 20 to 20,000 Hz (in the shot "Black", at 0 s)',
      )
    }),
  )
  it.effect("check a speaker's grit as the drive it is, in every Futz device, the default as given", () =>
    Effect.gen(function* () {
      const devices = {
        telephone: Futz.telephone,
        radio: Futz.radio,
        megaphone: Futz.megaphone,
        walkieTalkie: Futz.walkieTalkie,
      }
      const failed = (filters: ReadonlyArray<Mix.Filter>) =>
        Film.layout(Film.shot(Black, Narrator.say("Hello.", { filters }))).pipe(
          Effect.provide(voice),
          Effect.match({ onFailure: (error) => error.message, onSuccess: () => "laid out" }),
        )
      for (const [name, device] of Object.entries(devices)) {
        for (const grit of [0, 1]) expect([name, yield* failed(device({ grit }))]).toEqual([name, "laid out"])
        for (const grit of [-0.1, 1.1, Number.NaN]) {
          expect([name, yield* failed(device({ grit }))]).toEqual([
            name,
            `"Hello." goes through a drive of ${grit}: a drive's amount is from 0 to 1, as a Futz device's grit is (in the shot "Black", at 0 s)`,
          ])
        }
      }
      // Left out or given as it is by default, the same chain.
      expect(Futz.telephone()).toEqual(Futz.telephone({ grit: 0 }))
      expect(Futz.radio()).toEqual(Futz.radio({ grit: 0.2 }))
      expect(Futz.megaphone()).toEqual(Futz.megaphone({ grit: 0.6 }))
      expect(Futz.walkieTalkie()).toEqual(Futz.walkieTalkie({ grit: 0.5 }))
      expect(Futz.hall()).toEqual(Futz.hall({ tail: "2.5 seconds", wet: 0.45 }))
      expect(Futz.monster()).toEqual(Futz.monster({ semitones: -7 }))
    }),
  )
})

describe("Burned-in captions", () => {
  it.effect("draw each line's caption over the frames it's said on, and a little after", () =>
    Effect.gen(function* () {
      const drawn: Array<readonly [number, string]> = []
      const Caption = Video.view({
        name: "Caption",
        props: Schema.Struct({ caption: Captions.Active }),
        view: (h) => {
          const { caption } = h.props
          return h.label
            .geometry({ at: { x: 20, y: 18 }, anchor: { y: "baseline" } })
            .style({ fontSize: 8 })
            .children(caption.text)
        },
      })
      const draw = Captions.view(Caption)
      const film = Film.composition({
        video,
        assets,
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Effect.sleep("0.2 seconds")
              yield* Narrator.say("Hello.", { caption: "Hola." })
              yield* Effect.sleep("1 second")
            }),
          ),
        captions: {
          linger: "0.2 seconds",
          draw: (caption, at) => {
            drawn.push([at.frame, caption.text])
            return draw(caption, at)
          },
        },
      }).pipe(Composition.provide(voice))
      const prepared = yield* Composition.prepare(film, undefined)
      for (let frame = 0; frame < prepared.video.durationInFrames; frame++) {
        yield* prepared.sceneAt(Composition.FrameIndex.make(frame))
      }
      // Said from 0.2 s to 0.7 s, frames 2 to 6, and two frames after.
      expect(drawn.map(([frame]) => frame)).toEqual([2, 3, 4, 5, 6, 7, 8])
      expect(drawn.every(([, text]) => text === "Hola.")).toBe(true)
      // `corte captions` exports the same cue.
      expect(prepared.captions).toEqual([{ text: "Hola.", startFrame: 2, endFrame: 9 }])
    }).pipe(Effect.provide(services)),
  )

  it.effect("keep their errors apart from the timeline's", () =>
    Effect.gen(function* () {
      class Missing extends Data.TaggedError("Missing")<Record<never, never>> {}
      const Caption = Video.view({
        name: "Caption",
        props: Schema.Struct({ caption: Captions.Active }),
        view: (h) => {
          const { caption } = h.props
          return h.label.geometry({ at: { x: 20, y: 18 }, anchor: { y: "baseline" } }).children(caption.text)
        },
      })
      const film = Film.composition({
        video,
        assets,
        timeline: () => Film.shot(Black, Effect.fail(new Missing())),
        captions: { draw: Captions.view(Caption) },
      })
      const error = yield* Effect.flip(Composition.prepare(film, undefined))
      expect(error._tag).toBe("Missing")
    }).pipe(Effect.provide(services)),
  )
})
