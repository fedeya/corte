import { describe, expect, it } from "@effect/vitest"
import { Component } from "effect/ui"
import { Duration, Effect, Schema } from "effect"
import { Film, Moment, Sound, Speech, Tempo, Transition, Video } from "corte-video"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"

// How long a shot lasts: as long as its program, exactly a length, or at least one; and what goes on
// past its cut.

const Black = Video.view({ name: "Black", view: (h) => h.group() })
const Line = Video.view({ name: "Line", props: Schema.Struct({ text: Schema.String }), view: (h) => h.group() })
const tail = Sound.synth("tail", { length: "3 seconds", render: () => 0 })
const hum = Sound.synth("hum", { length: "0.5 seconds", render: () => 0 })

class Narrator extends Speech.Voice<Narrator>()("length/Narrator") {}

// A take a tenth of a second per character, at 24 kHz.
const takeOf = (text: string) => {
  const samples = Math.round((24_000 * text.length) / 10)
  const tone = stereoPcm16(24_000, samples)
  for (let i = 0; i < samples; i++) tone.write(i, 8000, 8000)
  return tone.bytes
}
const narrator = Narrator.toLayer({ speak: (lines) => Effect.sync(() => lines.map(({ text }) => takeOf(text))) })

const seconds = (moment: Moment.Moment) => Number(Moment.toSeconds(moment).toFixed(6))
const spans = (timing: Film.Timing) => timing.shots.map(({ key, start, end }) => [key, seconds(start), seconds(end)])

// Two bars at 90 bpm, 5.333… s: off every frame at 24 fps and 30.
const scene = (text: string, length: Film.ShotOptions["length"]) =>
  Effect.gen(function* () {
    yield* Film.shot(Line, Effect.as(Narrator.say(text), { text }), { key: "Said", length: yield* Tempo.bars(2) })
    yield* Film.shot(Line, Effect.as(Narrator.say(text), { text }), { key: "Answer", length })
    yield* Film.shot(Black, Effect.sleep("1 second"), { key: "After" })
  }).pipe(Effect.provide([Tempo.layer({ bpm: 90 }), narrator]))

describe("Film.shot's length", () => {
  it.effect("plays a view without a program and keeps the same cuts when a program is added", () =>
    Effect.gen(function* () {
      const options = {
        key: "After",
        length: { atLeast: "2 seconds" },
        transition: Transition.fade("1 second"),
      } satisfies Film.ShotOptions
      const before = Film.shot(Black, { length: "3 seconds" })
      const short = yield* Film.layout(Effect.andThen(before, Film.shot(Black, options)))
      const revised = yield* Film.layout(Effect.andThen(before, Film.shot(Black, Effect.sleep("1 second"), options)))
      expect(spans(short.timing)).toEqual([
        ["Black", 0, 3],
        ["After", 3, 5],
      ])
      expect(short.timing.shots).toEqual(revised.timing.shots)
    }),
  )

  it.effect("refuses ambiguous options before running an effect hidden in them", () =>
    Effect.gen(function* () {
      let ran = false
      const program = Object.assign(
        Effect.sync(() => {
          ran = true
        }),
        { length: "2 seconds" as const },
      )
      const options: { readonly length: "2 seconds" } = program
      const error = yield* Effect.flip(Film.layout(Film.shot(Black, options)))
      expect(error.reason).toMatchObject({ _tag: "InvalidValueError", what: "shot" })
      expect(error.message).toContain("put the length in a separate options object")
      expect(ran).toBe(false)
      yield* Film.layout(Film.shot(Black, program, { length: "2 seconds" }))
      expect(ran).toBe(true)
    }),
  )

  it.effect("refuses a shot whose end is outside the range of film time", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Film.layout(Film.shot(Black, { length: "1000 weeks" })))
      expect(error.reason).toMatchObject({ _tag: "InvalidValueError", what: "shot" })
      expect(error.message).toContain('The shot "Black" lasts 1000 weeks: its end is too far into the film')
    }),
  )

  it.effect("holds a shot to exactly its length, and fails one whose program runs past it, by how much", () =>
    Effect.gen(function* () {
      const bars = Duration.toSeconds(Duration.seconds((2 * 4 * 60) / 90))
      // A line of 2.4 s in two bars: the shot holds to them, the next starts on the downbeat.
      const { timing } = yield* Film.layout(scene("Two bars here", Duration.seconds(bars)))
      expect(spans(timing)).toEqual([
        ["Said", 0, 5.333333],
        ["Answer", 5.333333, 10.666667],
        ["After", 10.666667, 11.666667],
      ])
      expect(timing.shots[0]?.length).toEqual({ _tag: "Exactly", duration: Duration.seconds(bars) })
      // The line revised past two bars: the layout fails, saying by how much, and no cut moves.
      const long = "Two bars here, and then a good many more words than two bars hold, said slowly"
      const error = yield* Effect.flip(Film.layout(scene(long, Duration.seconds(bars))))
      expect(error.reason).toMatchObject({ _tag: "ShotOverrunError", key: "Said" })
      expect(error.message).toBe(
        `The shot "Said" lasts exactly 5.333 seconds, to 5.333 s, but its program ran 7.8 seconds, to 7.8 s: 2.467 seconds over. Past its length, "length/Narrator" says "${long}" to 7.8 s. Shorten what it does, cut it short inside its program, as Effect.race with Film.until does, or give it length: { atLeast } to let it run on and move the cuts after it`,
      )
      // The lines it waited on, wherever they start: not one let ring out, and one started past the cut.
      const overrun = <A, E>(program: Effect.Effect<A, E, Film.Timeline | Narrator>) =>
        Effect.flip(Film.layout(Film.shot(Black, program, { length: "1 second" })).pipe(Effect.provide(narrator)))
      const ringing = yield* overrun(
        Effect.andThen(Narrator.say("Twelve chars", { wait: false }), Effect.sleep("2 seconds")),
      )
      expect(ringing.reason).toMatchObject({ _tag: "ShotOverrunError", lines: [] })
      const late = yield* overrun(Effect.andThen(Effect.sleep("1.1 seconds"), Narrator.say("Twelve chars")))
      expect(late.reason).toMatchObject({ _tag: "ShotOverrunError", lines: [{ text: "Twelve chars" }] })
    }),
  )

  it.effect("extends a shot of at least a length while its program runs, and says so", () =>
    Effect.gen(function* () {
      const long = "A line that runs well past one second"
      const { timing } = yield* Film.layout(scene(long, { atLeast: "1 second" }))
      // The answer's line is 3.7 s: at least one second, it runs on, and the cut after it moves with it.
      const said = timing.shots.find(({ key }) => key === "Answer")
      expect(said === undefined ? undefined : [seconds(said.start), seconds(said.end)]).toEqual([5.333333, 9.033333])
      expect(said?.length).toEqual({ _tag: "AtLeast", duration: Duration.seconds(1) })
      // A short one holds to its least.
      const short = yield* Film.layout(scene("Hi.", { atLeast: "1 second" }))
      expect(spans(short.timing)[1]).toEqual(["Answer", 5.333333, 6.333333])
    }),
  )

  it.effect("follows its program without one, voice-led to the first downbeat at or after its line", () =>
    Effect.gen(function* () {
      const led = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("Twelve chars")
          yield* Tempo.next("bar", { orNow: true })
        }),
      )
      const { timing } = yield* Film.layout(led).pipe(Effect.provide([Tempo.layer({ bpm: 90 }), narrator]))
      // A 1.2 s line, then the first downbeat at 90 bpm: 2.667 s.
      expect(spans(timing)).toEqual([["Black", 0, 2.666667]])
      expect(timing.shots[0]).not.toHaveProperty("length")
    }),
  )

  it.effect("keeps a shot's props when it's cut short while it holds, its loop going on until the cut", () =>
    Effect.gen(function* () {
      const timeline = Effect.gen(function* () {
        // The reaction cuts the shot at 1.5 s, while it holds its 4 s; its props were returned at 0.5 s.
        yield* Effect.race(
          Film.shot(
            Line,
            Effect.gen(function* () {
              yield* Sound.play(tail)
              yield* Sound.loop(hum)
              yield* Effect.sleep("0.5 seconds")
              return { text: "Before the cut" }
            }),
            { key: "Action", length: "4 seconds" },
          ),
          Effect.sleep("1.5 seconds"),
        )
        yield* Film.shot(Black, Effect.sleep("2 seconds"), { key: "Reaction" })
      })
      const { timing } = yield* Film.layout(timeline)
      expect(spans(timing)).toEqual([
        ["Action", 0, 1.5],
        ["Reaction", 1.5, 3.5],
      ])
      expect(timing.shots[0]).toMatchObject({ _tag: "Props", props: { text: "Before the cut" } })
      // The tail rings on past the cut, its full 3 s; the loop stops at it.
      expect(timing.sounds.map(({ sound, start, end }) => [sound, seconds(start), seconds(end)])).toEqual([
        ["tail", 0, 3],
        ["hum", 0, 1.5],
      ])
    }),
  )

  it.effect("carries a loop across the cuts it's scoped around, and a line said without waiting past its shot", () =>
    Effect.gen(function* () {
      const timeline = Effect.gen(function* () {
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* Sound.loop(hum)
            yield* Film.shot(Black, Effect.sleep("1 second"), { key: "a" })
            yield* Film.shot(Black, Narrator.say("Twelve chars", { wait: false }), { key: "b", length: "0.5 seconds" })
          }),
        )
        yield* Film.shot(Black, Effect.sleep("1 second"), { key: "c" })
      })
      const { timing } = yield* Film.layout(timeline).pipe(Effect.provide(narrator))
      expect(spans(timing)).toEqual([
        ["a", 0, 1],
        ["b", 1, 1.5],
        ["c", 1.5, 2.5],
      ])
      // The loop spans the two shots it's scoped around; the line, 1.2 s, plays on into "c".
      expect(timing.sounds.map(({ sound, start, end }) => [sound, seconds(start), seconds(end)])).toEqual([
        ["hum", 0, 1.5],
      ])
      expect(timing.lines.map(({ start, end }) => [seconds(start), seconds(end)])).toEqual([[1, 2.2]])
    }),
  )

  it.effect("keeps the value a shot shares when it's cut short while it holds", () =>
    Effect.gen(function* () {
      const Score = Component.sharedKey({ name: "ScoreProvider", schema: Schema.Struct({ points: Schema.Int }) })
      const Board = Video.view({ name: "Board", view: (h) => h.group() })
      const timeline = Effect.gen(function* () {
        yield* Effect.race(
          Film.shot(Board, Effect.succeed({ points: 3 }), { shares: Score, length: "3 seconds" }),
          Effect.sleep("1 second"),
        )
        yield* Film.shot(Black, Effect.sleep("1 second"))
      })
      const { timing } = yield* Film.layout(timeline)
      expect(timing.shots[0]).toMatchObject({ _tag: "Shares", shares: "ScoreProvider", value: { points: 3 } })
      expect(spans(timing)[0]).toEqual(["Board", 0, 1])
    }),
  )

  it.effect("fails a shot cut short before its program returned its props, saying how to keep them", () =>
    Effect.gen(function* () {
      const timeline = Effect.gen(function* () {
        yield* Effect.race(
          Film.shot(Line, Effect.as(Effect.sleep("3 seconds"), { text: "Too late" }), { key: "Action" }),
          Effect.sleep("1 second"),
        )
        yield* Film.shot(Black, Effect.sleep("1 second"))
      })
      const error = yield* Effect.flip(Film.layout(timeline))
      expect(error.reason).toMatchObject({ _tag: "ShotCutShortError", key: "Action" })
      expect(error.message).toBe(
        'The shot "Action" was cut short at 1 s, before its program returned what its view needs: its props, or the value it shares. Race inside its program and return them after, or return them first and give the shot a length to hold them to',
      )
      // Raced inside its program, the action is cut and the shot keeps its props.
      const inside = Film.shot(
        Line,
        Effect.gen(function* () {
          yield* Effect.race(Narrator.say("A long line that the reaction cuts off"), Effect.sleep("1 second"))
          return { text: "Cut off" }
        }),
      )
      const { timing } = yield* Film.layout(inside).pipe(Effect.provide(narrator))
      expect(spans(timing)).toEqual([["Line", 0, 1]])
      expect(timing.lines.map(({ start, end }) => [seconds(start), seconds(end)])).toEqual([[0, 1]])
    }),
  )

  it.effect("holds a shot to bars that end on a beat line at any tempo, as Tempo.next waits for", () =>
    Effect.gen(function* () {
      // A length in bars lands within a flick of the line Tempo.next wakes on: not an overrun.
      for (const bpm of [60, 72, 90, 97, 110, 113, 128, 133, 140, 157, 174, 199]) {
        const timeline = Effect.gen(function* () {
          yield* Film.shot(Black, Tempo.next("bar"), { key: "One", length: yield* Tempo.bars(1) })
          yield* Film.shot(Black, Tempo.next("bar"), { key: "Two", length: yield* Tempo.bars(1) })
        }).pipe(Effect.provide(Tempo.layer({ bpm })))
        const { timing } = yield* Film.layout(timeline)
        expect(timing.shots).toHaveLength(2)
      }
    }),
  )

  it.effect("warns of a shot with a length that changes the tempo inside it", () =>
    Effect.gen(function* () {
      const timeline = Effect.gen(function* () {
        yield* Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Effect.sleep("0.5 seconds")
            yield* Tempo.set({ bpm: 140 })
          }),
          { key: "Turn", length: yield* Tempo.bars(1) },
        )
      }).pipe(Effect.provide(Tempo.layer({ bpm: 120 })))
      const { timing } = yield* Film.layout(timeline)
      expect(timing.problems).toEqual([{ _tag: "TempoSetInShot", key: "Turn", at: Moment.makeUnsafe("0.5 seconds") }])
      // Without a length, the shot follows its program: nothing to warn of.
      const free = yield* Film.layout(
        Film.shot(Black, Effect.andThen(Effect.sleep("0.5 seconds"), Tempo.set({ bpm: 140 }))).pipe(
          Effect.provide(Tempo.layer({ bpm: 120 })),
        ),
      )
      expect(free.timing.problems).toEqual([])
    }),
  )

  it.effect("fails a shot of an exact length whose program never ends, naming it", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Film.layout(Film.shot(Black, Effect.forever(Effect.sleep("1 second")), { key: "Loop", length: "2 seconds" })),
      )
      expect(error.reason).toMatchObject({ _tag: "ShotOverrunError", key: "Loop", running: true })
      expect(error.message).toMatch(
        /^The shot "Loop" lasts exactly 2 seconds, to 2 s, but its program was still running at .+, when the timeline stopped: it never ends/,
      )
    }),
  )

  it.effect("doesn't blame an overrun on a line said to ring out past the cut", () =>
    Effect.gen(function* () {
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          // Rings out to 1.2 s, past the shot's end: not what ran over.
          yield* Narrator.say("Twelve chars", { wait: false })
          yield* Effect.sleep("0.7 seconds")
        }),
        { key: "Short", length: "0.5 seconds" },
      )
      const error = yield* Effect.flip(Film.layout(timeline).pipe(Effect.provide(narrator)))
      expect(error.reason).toMatchObject({ _tag: "ShotOverrunError", key: "Short", lines: [] })
    }),
  )

  it.effect("refuses a length that isn't one, before its program runs", () =>
    Effect.gen(function* () {
      let ran = false
      const shot = (length: Film.ShotOptions["length"]) =>
        Film.shot(
          Black,
          Effect.sync(() => {
            ran = true
          }),
          { length },
        )
      const none = yield* Effect.flip(Film.layout(shot("0 seconds")))
      expect(none.message).toBe(
        `The shot "Black" lasts 0 seconds: a shot's length is some time, finite and more than none. Leave length out for a shot as long as its program (at 0 s)`,
      )
      // A length in frames, which only the type checker refuses: said to be no span of time, with
      // what one is, not that a frame is none.
      // @ts-expect-error a length is time, not frames
      const frame = yield* Effect.flip(Film.layout(shot("1 frame")))
      expect(frame.reason).toMatchObject({ _tag: "InvalidValueError", what: "shot" })
      expect(frame.message).toBe(
        `The shot "Black" lasts "1 frame", which isn't a span of time: give seconds or milliseconds ("2 seconds", "500 millis"), a Duration, or a span from Tempo, as yield* Tempo.beats(4). Spans are time, not frames, so a film keeps its timing at another frame rate (at 0 s)`,
      )
      const forever = yield* Effect.flip(Film.layout(shot({ atLeast: "Infinity" })))
      expect(forever.reason).toMatchObject({ _tag: "InvalidValueError", what: "shot" })
      expect(ran).toBe(false)
    }),
  )
})

const shared = Component.sharedKey({ name: "ShortShotShared", schema: Schema.String })
const Shared = Video.view({ name: "Shared", reads: { shared }, view: (h) => h.group() })
const Union = Video.view({
  name: "Union",
  props: Schema.Union([Schema.Struct({ left: Schema.String }), Schema.Struct({ right: Schema.String })]),
  view: (h) => h.group(),
})
const Optional = Video.view({
  name: "Optional",
  props: Schema.Struct({ title: Schema.optional(Schema.String) }),
  view: (h) => h.group(),
})
const sharingOptions = { length: "1 second", shares: shared } satisfies Film.ShotOptions & {
  readonly shares: typeof shared
}

// @ts-expect-error A shot without a program must have a length.
export const missingLength = Film.shot(Black, { key: "NoLength" })
// @ts-expect-error The program has to return the view's props.
export const missingProps = Film.shot(Line, { length: "1 second" })
// @ts-expect-error A union of props still needs a program, even if its branches share no keys.
export const missingUnionProps = Film.shot(Union, { length: "1 second" })
// @ts-expect-error A program still needs to return one member of the union.
export const emptyUnionProgram = Film.shot(Union, Effect.void, { length: "1 second" })
export const unionProgram = Film.shot(Union, Effect.succeed({ right: "Ada" }), { length: "1 second" })
// @ts-expect-error A program must supply the props even when all fields are optional.
export const missingOptionalProps = Film.shot(Optional, { length: "1 second" })
// @ts-expect-error A program must supply the shared value.
export const missingSharedValue = Film.shot(Black, { length: "1 second", shares: shared })
// @ts-expect-error An options variable with a shared key must use the sharing overload.
export const wrongSharedValue = Film.shot(Black, Effect.succeed(42), sharingOptions)
// @ts-expect-error The short form can't use a view with an unprovided read either.
export const missingRead = Film.shot(Shared, { length: "1 second" })
