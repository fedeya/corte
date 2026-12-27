import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { Film, Mix, Moment, Sound, Speech, Tempo, Transition, Video } from "corte-video"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"

// A value no film can keep fails the operation it's given to, where the timeline can catch it, and
// says where in the film; one it catches is a problem of the layout, and one it doesn't is its error.

const Black = Video.view({ name: "Black", view: (h) => h.group() })
const thud = Sound.synth("thud", { length: "0.4 seconds", points: { hit: "20 millis" }, render: () => 0 })
class Narrator extends Speech.Voice<Narrator>()("invalid/Narrator", { acts: ["speed"] }) {}

const refused = <A, R>(operation: Effect.Effect<A, Film.InvalidValueError, R>) =>
  Effect.map(Effect.flip(operation), ({ _tag, what, detail }) => ({ _tag, what, detail }))

describe("Film.InvalidValueError", () => {
  it.effect("refuses ambiguous or missing bounds even from JavaScript", () =>
    Effect.gen(function* () {
      const stale = { trimStart: "0.1 seconds", rate: 2 } as const
      const errors = yield* Effect.all([
        // @ts-expect-error saved options must migrate too
        refused(Sound.play(thud, stale)),
        // @ts-expect-error either a source out point or a film duration
        refused(Sound.play(thud, { to: "0.3 seconds", length: "0.2 seconds" })),
        // @ts-expect-error a bare number is ambiguous
        refused(Sound.play(thud, { from: 2 })),
        // @ts-expect-error a missing point must not select the entire source
        refused(Sound.play(thud, { from: thud.points.get("typo") })),
        // @ts-expect-error an offset also needs a unit
        refused(Sound.play(thud, { offset: 2 })),
      ])
      expect(errors.map(({ detail }) => detail)).toEqual([
        expect.stringContaining("use from instead"),
        expect.stringContaining("both to and length"),
        expect.stringContaining("from of 2"),
        expect.stringContaining("from of undefined"),
        expect.stringContaining("offset of 2"),
      ])
    }).pipe((checks) => Film.layout(Film.shot(Black, Effect.andThen(checks, Effect.sleep("1 second")))), Effect.asVoid),
  )

  it.effect("fails each operation given a value no film keeps, saying what to change", () =>
    Effect.gen(function* () {
      const seen: Array<{ readonly _tag: string; readonly what: string; readonly detail: string }> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Effect.sleep("0.5 seconds")
          const refusals = yield* Effect.all([
            refused(Sound.play(thud, { gain: -1 })),
            // @ts-expect-error the type names a sound's points, so only a cast or `any` reaches this
            refused(Sound.play(thud, { sync: "peek" })),
            refused(Sound.play(thud, { from: "1 second" })),
            refused(Sound.play(thud, { filters: [Mix.highpass(5)] })),
            refused(Tempo.set({ bpm: 0 })),
            refused(Tempo.bars(Number.NaN)),
            refused(Mix.fadeScoped("music", { to: 0.5, over: "-1 second" })),
            refused(Mix.fadeScoped("music", { to: -2 })),
            refused(Narrator.say("   ")),
            refused(Narrator.say("Hola", { speed: 0 })),
          ])
          seen.push(...refusals)
          yield* Effect.sleep("1 second")
        }),
      )
      const { timing } = yield* Film.layout(timeline).pipe(
        Effect.provide([
          Tempo.layer({ bpm: 120 }),
          Narrator.toLayer({ acts: ["speed"], speak: () => Effect.succeed([]) }),
        ]),
      )
      expect(seen).toEqual([
        {
          _tag: "InvalidValueError",
          what: "gain",
          detail: '"thud" plays at a gain of -1: a gain is a number from 0 up',
        },
        {
          _tag: "InvalidValueError",
          what: "sound",
          detail: '"thud" has no point "peek": play it on its "start" or "end", or on "hit"',
        },
        {
          _tag: "InvalidValueError",
          what: "sound",
          detail: '"thud" plays from 1 second: a clip starts from 0 up to before its end, 400ms',
        },
        {
          _tag: "InvalidValueError",
          what: "filter",
          detail: '"thud" goes through a highpass at 5 Hz: a highpass\'s frequency is from 20 to 20,000 Hz',
        },
        {
          _tag: "InvalidValueError",
          what: "tempo",
          detail: "A tempo of 0 bpm and 4 beats a bar isn't one a film can keep",
        },
        {
          _tag: "InvalidValueError",
          what: "tempo",
          detail: "NaN bars isn't a length: a count of bars is a number from 0 up",
        },
        {
          _tag: "InvalidValueError",
          what: "fade",
          detail: 'A fade of the music over "-1 second": a fade takes a finite Duration from 0 up, as "1 second"',
        },
        { _tag: "InvalidValueError", what: "gain", detail: "A fade of the music to -2: a gain is a number from 0 up" },
        { _tag: "InvalidValueError", what: "line", detail: '"invalid/Narrator" says an empty line: a line has words' },
        {
          _tag: "InvalidValueError",
          what: "line",
          detail: '"invalid/Narrator" says "Hola" at a speed of 0: a speed is a number above 0',
        },
      ])
      // Caught, each left nothing behind: no sound, no line, no change, no tempo change.
      expect(timing.sounds).toEqual([])
      expect(timing.lines).toEqual([])
      expect(timing.changes).toEqual([])
      expect(timing.tempo.map(({ bpm }) => bpm)).toEqual([120])
      expect(Moment.toSeconds(timing.end)).toBe(1.5)
      // Each is a problem of the layout, where it was given, as corte timeline warns.
      expect(timing.problems).toHaveLength(10)
      expect(timing.problems[0]).toEqual({
        _tag: "Refused",
        what: "gain",
        detail: '"thud" plays at a gain of -1: a gain is a number from 0 up',
        at: Moment.makeUnsafe("0.5 seconds"),
        shot: "Black",
      })
    }),
  )

  it.effect(
    "fails the layout with one the timeline doesn't catch, saying where, and with a shot whose value doesn't encode",
    () =>
      Effect.gen(function* () {
        const uncaught = yield* Effect.flip(
          Film.layout(
            Film.shot(Black, Effect.andThen(Effect.sleep("1.25 seconds"), Sound.play(thud, { gain: Number.NaN }))),
          ),
        )
        expect(uncaught.reason).toMatchObject({ _tag: "InvalidValueError", what: "gain", shot: "Black" })
        expect(uncaught.message).toBe(
          '"thud" plays at a gain of NaN: a gain is a number from 0 up (in the shot "Black", at 1.25 s)',
        )
        // Caught around its shot, it's still what the layout fails with, not the empty shot it left.
        const around = Effect.gen(function* () {
          yield* Film.shot(Black, Effect.sleep("1 second"), { key: "a" })
          yield* Film.shot(Black, Effect.andThen(Sound.play(thud, { gain: -1 }), Effect.sleep("1 second")), {
            key: "b",
          }).pipe(Effect.catchTag("InvalidValueError", () => Effect.void))
          yield* Film.shot(Black, Effect.sleep("1 second"), { key: "c" })
        })
        expect((yield* Effect.flip(Film.layout(around))).message).toBe(
          '"thud" plays at a gain of -1: a gain is a number from 0 up (in the shot "b", at 1 s)',
        )
        // A value that doesn't encode isn't the program's to catch: the shot returned, and the layout fails.
        const Count = Video.view({ name: "Count", props: Schema.Struct({ n: Schema.Int }), view: (h) => h.group() })
        const counted = Film.shot(Count, Effect.as(Effect.sleep("1 second"), { n: 1.5 }))
        expect((yield* Effect.flip(Film.layout(Effect.ignore(counted)))).reason).toMatchObject({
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
            { key: "b", transition: Transition.fade("0 seconds") },
          )
        })
        expect((yield* Effect.flip(Film.layout(entered))).reason).toMatchObject({
          _tag: "InvalidValueError",
          what: "transition",
        })
        expect(ran).toBe(false)
        // A value that wasn't made with Transition, which only the type checker refuses, and
        // `corte render` doesn't run it: refused before the program runs.
        const crossfaded = Effect.gen(function* () {
          yield* Film.shot(Black, Effect.sleep("1 second"), { key: "a" })
          yield* Film.shot(
            Black,
            Effect.sync(() => {
              ran = true
            }),
            // @ts-expect-error a plain object isn't a Transition value
            { key: "b", transition: { kind: "crossfade", over: "0.5 seconds" } },
          )
        })
        const refused = yield* Effect.flip(Film.layout(crossfaded))
        expect(refused.reason).toMatchObject({ _tag: "InvalidValueError", what: "transition" })
        expect(refused.message).toBe(
          `The shot "b" was given a transition that wasn't made with Transition (use Transition.fade("0.5 seconds"), Transition.iris(...), or one made with Transition.make). Leave transition out for a cut (at 1 s)`,
        )
        expect(ran).toBe(false)
      }),
  )

  it.effect("fails the layout with a point a sound's type names and the sound lacks", () =>
    Effect.gen(function* () {
      // Points from a record: the type is any name, so `at("typo")` compiles, and the sound has only "hit".
      const points = Object.fromEntries<Moment.Span>([["hit", "20 millis"]])
      const loose = Sound.synth("loose", { length: "0.4 seconds", points, render: () => 0 })
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Effect.sleep("0.5 seconds")
          const playing = yield* Sound.play(loose)
          yield* Film.until(playing.at("typo"))
          yield* Effect.sleep("1 second")
        }),
      )
      const failed = yield* Effect.flip(Film.layout(timeline))
      expect(failed.message).toBe(
        '"loose" has no point "typo": play it on its "start" or "end", or on "hit" (in the shot "Black", at 0.5 s)',
      )
    }),
  )

  it.effect("lays out a value timed from a line once the line's take is said, not from its guess", () =>
    Effect.gen(function* () {
      // Every take four seconds long, whatever its text: longer than any guess at "Hola."
      const take = () => {
        const samples = 24_000 * 4
        const tone = stereoPcm16(24_000, samples)
        for (let i = 0; i < samples; i++) tone.write(i, 8000, 8000)
        return tone.bytes
      }
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          const said = yield* Narrator.say("Hola.", { wait: false })
          // The music is gone two seconds before the line ends.
          const over = Duration.subtract(Moment.distance(yield* Film.now, said.end), Duration.seconds(2))
          yield* Film.until(said.end).pipe(Mix.fade("music", { to: 0, over }))
        }),
      )
      const { timing } = yield* Film.layout(timeline).pipe(
        Effect.provide(Narrator.toLayer({ acts: ["speed"], speak: (lines) => Effect.sync(() => lines.map(take)) })),
      )
      expect(
        timing.changes.map((change) => (change._tag === "Fade" ? Duration.toSeconds(change.over) : undefined)),
      ).toEqual([2])
      expect(timing.problems).toEqual([])
    }),
  )
})
