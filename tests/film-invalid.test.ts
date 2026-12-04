import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Mix, Moment, Sound, Speech, Tempo, Video } from "corte"

// A value no film can keep fails the operation it's given to, where the timeline can catch it; one
// it doesn't catch is the layout's error, as before.

const Black = Video.view({ name: "Black", view: (h) => h.group() })
const thud = Sound.synth("thud", { length: "0.4 seconds", points: { hit: "20 millis" }, render: () => 0 })
class Narrator extends Speech.Voice<Narrator>()("invalid/Narrator") {}

const refused = <A, R>(operation: Effect.Effect<A, Film.InvalidValueError, R>) =>
  Effect.map(Effect.flip(operation), ({ _tag, what, message }) => ({ _tag, what, message }))

describe("Film.InvalidValueError", () => {
  it.effect("fails each operation given a value no film keeps, saying what to change", () =>
    Effect.gen(function* () {
      const seen: Array<{ readonly _tag: string; readonly what: string; readonly message: string }> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          const refusals = yield* Effect.all([
            refused(Sound.play(thud, { gain: -1 })),
            // @ts-expect-error the type names a sound's points, so only a cast or `any` reaches this
            refused(Sound.play(thud, { sync: "peek" })),
            refused(Sound.play(thud, { trimStart: "1 second" })),
            refused(Sound.play(thud, { filters: [Mix.highpass(5)] })),
            refused(Tempo.set({ bpm: 0 })),
            refused(Mix.fade("music", { to: 0.5, over: "-1 second" })),
            refused(Mix.fade("music", { to: -2 })),
            refused(Narrator.say("   ")),
            refused(Narrator.say("Hola", { speed: 0 })),
          ])
          seen.push(...refusals)
          yield* Effect.sleep("1 second")
        }),
      )
      const { timing } = yield* Film.layout(timeline).pipe(
        Effect.provide([Tempo.layer({ bpm: 120 }), Narrator.toLayer({ speak: () => Effect.succeed([]) })]),
      )
      expect(seen).toEqual([
        {
          _tag: "InvalidValueError",
          what: "gain",
          message: '"thud" plays at a gain of -1: a gain is a number from 0 up',
        },
        {
          _tag: "InvalidValueError",
          what: "sound",
          message: '"thud" has no point "peek": play it on its "start" or "end", or on "hit"',
        },
        {
          _tag: "InvalidValueError",
          what: "sound",
          message:
            '"thud" is played with a trimStart of 1 second: a trim is from none up to less than its length, 400ms',
        },
        {
          _tag: "InvalidValueError",
          what: "filter",
          message:
            "\"thud\" goes through a highpass at 5 Hz: a highpass or lowpass is from 20 to 20,000 Hz, a drive's amount and an echo's decay from 0 to 1, and an echo's delay from 10 milliseconds to 2 seconds",
        },
        {
          _tag: "InvalidValueError",
          what: "tempo",
          message: "A tempo of 0 bpm and 4 beats a bar isn't one a film can keep",
        },
        {
          _tag: "InvalidValueError",
          what: "fade",
          message: "A fade of music over -1 second: a fade takes a finite Duration, or none",
        },
        { _tag: "InvalidValueError", what: "gain", message: "A fade of music to -2: a gain is a number from 0 up" },
        { _tag: "InvalidValueError", what: "line", message: '"invalid/Narrator" says an empty line: a line has words' },
        {
          _tag: "InvalidValueError",
          what: "line",
          message: '"invalid/Narrator" says "Hola" at a speed of 0: a speed is a number above 0',
        },
      ])
      // Caught, each left nothing behind: no sound, no line, no fade, no tempo change.
      expect(timing.sounds).toEqual([])
      expect(timing.lines).toEqual([])
      expect(timing.fades).toEqual([])
      expect(timing.tempo.map(({ bpm }) => bpm)).toEqual([120])
      expect(Moment.toSeconds(timing.end)).toBe(1)
    }),
  )

  it.effect("fails the layout with one the timeline doesn't catch, and a shot whose value doesn't encode", () =>
    Effect.gen(function* () {
      const uncaught = yield* Effect.flip(Film.layout(Film.shot(Black, Sound.play(thud, { gain: Number.NaN }))))
      expect(uncaught.reason).toMatchObject({ _tag: "InvalidValueError", what: "gain" })
      expect(uncaught.message).toBe('"thud" plays at a gain of NaN: a gain is a number from 0 up')
      // A shot with nothing to draw fails the layout even when the timeline catches its failure.
      const Count = Video.view({ name: "Count", props: Schema.Struct({ n: Schema.Int }), view: (h) => h.group() })
      const caught = Effect.ignore(Film.shot(Count, Effect.as(Effect.sleep("1 second"), { n: 1.5 })))
      expect((yield* Effect.flip(Film.layout(caught))).reason).toMatchObject({
        _tag: "InvalidValueError",
        what: "shot",
      })
      // A transition over no time fails its shot before its program runs.
      let ran = false
      const entered = Effect.gen(function* () {
        yield* Film.shot(Black, Effect.sleep("1 second"), { key: "a" })
        yield* Film.shot(
          Black,
          Effect.sync(() => {
            ran = true
          }),
          { key: "b", enter: { kind: "fade", over: "0 seconds" } },
        )
      })
      expect((yield* Effect.flip(Film.layout(entered))).reason).toMatchObject({
        _tag: "InvalidValueError",
        what: "transition",
      })
      expect(ran).toBe(false)
    }),
  )
})
