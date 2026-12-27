import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, Option, Stream } from "effect"
import { Cut, Film, Moment, Sound, Tempo, Video } from "corte-video"

// A score on the beat, played from `Tempo.lines` while the tempo changes, held to what `Cut.beat`
// reads afterwards: the lines a score plays on are the beats a view sees.

const seconds = (moment: Moment.Moment) => Moment.toSeconds(moment)
const kick = Sound.synth("kick", { length: "100 millis", render: () => 0 })
const hat = Sound.synth("hat", { length: "50 millis", render: () => 0 })
const Floor = Video.view({ name: "Floor", view: (h) => h.group() })

const layout = (program: Effect.Effect<void, Film.InvalidValueError, Tempo.Tempo | Film.Timeline>, bpm = 120) =>
  Film.layout(Film.shot(Floor, program)).pipe(Effect.provide(Tempo.layer({ bpm })))

const record = (lines: Array<Tempo.Line>) => (line: Tempo.Line) =>
  Effect.andThen(
    Effect.sync(() => lines.push(line)),
    Sound.play(line.beat === 0 ? kick : hat),
  )

describe("Tempo.lines", () => {
  it.effect("plays on every line as the timeline reaches it, and a change halfway through a wait moves the line", () =>
    Effect.gen(function* () {
      const lines: Array<Tempo.Line> = []
      const { timing } = yield* layout(
        Effect.asVoid(
          Effect.all(
            [
              Tempo.lines("beat", { orNow: true }).pipe(Stream.take(6), Stream.runForEach(record(lines))),
              // Halfway through the wait for the line at 1.5 s: the change is a downbeat, and the
              // beats after it a second apart.
              Effect.andThen(Effect.sleep("1.25 seconds"), Tempo.set({ bpm: 60 })),
            ],
            { concurrency: 2 },
          ),
        ),
      )
      expect(timing.sounds.map((sound) => [sound.sound, seconds(sound.start)])).toEqual([
        ["kick", 0],
        ["hat", 0.5],
        ["hat", 1],
        ["kick", 1.25],
        ["hat", 2.25],
        ["hat", 3.25],
      ])
      expect(lines.map(({ index, bar, beat, bpm }) => [index, bar, beat, bpm])).toEqual([
        [0, 0, 0, 120],
        [1, 0, 1, 120],
        [2, 0, 2, 120],
        [3, 1, 0, 60],
        [4, 1, 1, 60],
        [5, 1, 2, 60],
      ])
      // Each line is where `Cut.beat` puts a beat's line, numbered as it numbers them.
      const cut = Cut.fromTiming(timing, Moment.FrameRate.make(30))
      for (const line of lines) {
        const read = Option.getOrThrow(Cut.beat(cut, line.at))
        expect([read.index, read.bar, read.beat, read.from.flicks, read.phase]).toEqual([
          line.index,
          line.bar,
          line.beat,
          line.at.flicks,
          0,
        ])
      }
    }),
  )

  it.effect("reads a line at the instant of a change as its downbeat, whichever part reached the instant first", () =>
    Effect.gen(function* () {
      // The change sleeps last, after the line's wait began, or first: the line waits for it either way.
      const changes = [
        Effect.andThen(Effect.sleep("1 second"), Tempo.set({ bpm: 60 })),
        Effect.andThen(
          Effect.andThen(Effect.sleep("0.9 seconds"), Effect.sleep("0.1 seconds")),
          Tempo.set({ bpm: 60 }),
        ),
      ]
      for (const change of changes) {
        const lines: Array<Tempo.Line> = []
        yield* layout(
          Effect.asVoid(
            Effect.all(
              [Tempo.lines("beat", { orNow: true }).pipe(Stream.take(4), Stream.runForEach(record(lines))), change],
              { concurrency: 2 },
            ),
          ),
        )
        expect(lines.map(({ at, bar, beat, bpm }) => [seconds(at), bar, beat, bpm])).toEqual([
          [0, 0, 0, 120],
          [0.5, 0, 1, 120],
          [1, 1, 0, 60],
          [2, 1, 1, 60],
        ])
      }
    }),
  )

  it.effect("fails as stuck when it's read again and again at one instant", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(layout(Effect.forever(Stream.runHead(Tempo.lines("beat", { orNow: true })))))
      expect(error).toMatchObject({ _tag: "LayoutError", reason: { _tag: "StuckError" } })
    }),
  )

  it.effect("starts on the line it's on with orNow, and otherwise on the next", () =>
    Effect.gen(function* () {
      const first = (orNow: boolean) =>
        Effect.gen(function* () {
          let line: Tempo.Line | undefined
          yield* layout(
            Effect.gen(function* () {
              line = Option.getOrUndefined(yield* Stream.runHead(Tempo.lines("bar", { orNow })))
              yield* Effect.sleep("1 second")
            }),
          )
          return line === undefined ? undefined : [seconds(line.at), line.bar]
        })
      expect(yield* first(true)).toEqual([0, 0])
      expect(yield* first(false)).toEqual([2, 1])
    }),
  )

  it.effect("counts bars of a new meter from the change, its downbeat", () =>
    Effect.gen(function* () {
      const lines: Array<Tempo.Line> = []
      yield* layout(
        Effect.gen(function* () {
          yield* Tempo.next("bar")
          yield* Tempo.set({ beatsPerBar: 3 })
          yield* Tempo.lines("beat", { orNow: true }).pipe(Stream.take(7), Stream.runForEach(record(lines)))
        }),
      )
      expect(lines.map(({ at, bar, beat, beatsPerBar }) => [seconds(at), bar, beat, beatsPerBar])).toEqual([
        [2, 1, 0, 3],
        [2.5, 1, 1, 3],
        [3, 1, 2, 3],
        [3.5, 2, 0, 3],
        [4, 2, 1, 3],
        [4.5, 2, 2, 3],
        [5, 3, 0, 3],
      ])
    }),
  )
})

describe("Tempo.set", () => {
  it.effect("joins changes at one moment into one, the last to run holding, joined children and lanes alike", () =>
    Effect.gen(function* () {
      const tempo = (program: Effect.Effect<void, Film.InvalidValueError, Tempo.Tempo | Film.Timeline>) =>
        Effect.map(layout(Effect.andThen(Effect.sleep("1 second"), program)), ({ timing }) =>
          timing.tempo.map(({ at, bpm, beatsPerBar }) => [seconds(at), bpm, beatsPerBar]),
        )
      // One part of the timeline, the tempo and then the meter: one change.
      expect(yield* tempo(Effect.andThen(Tempo.set({ bpm: 140 }), Tempo.set({ beatsPerBar: 3 })))).toEqual([
        [0, 120, 4],
        [1, 140, 3],
      ])
      // A child that sets the tempo, joined, and then the meter from the parent: one change.
      const joined = Effect.gen(function* () {
        const child = yield* Effect.forkChild(Tempo.set({ bpm: 90 }))
        yield* Fiber.join(child)
        yield* Tempo.set({ beatsPerBar: 3 })
      })
      expect(yield* tempo(joined)).toEqual([
        [0, 120, 4],
        [1, 90, 3],
      ])
      // Two lanes side by side: the last to run holds, the same every layout.
      const lanes = Effect.asVoid(Effect.all([Tempo.set({ bpm: 90 }), Tempo.set({ bpm: 100 })], { concurrency: 2 }))
      const first = yield* tempo(lanes)
      expect(first).toEqual([
        [0, 120, 4],
        [1, 100, 4],
      ])
      expect(yield* tempo(lanes)).toEqual(first)
      // @ts-expect-error: a change gives the bpm, the meter or both
      expect(Tempo.set({})).toBeDefined()
    }),
  )

  it.effect("leaves a length as it was: a sleep of beats lasts as long after a change", () =>
    Effect.gen(function* () {
      let woke = Moment.zero
      yield* layout(
        Effect.asVoid(
          Effect.all(
            [
              Effect.gen(function* () {
                yield* Effect.sleep(yield* Tempo.beats(2))
                woke = yield* Film.now
              }),
              Effect.andThen(Effect.sleep("0.5 seconds"), Tempo.set({ bpm: 60 })),
            ],
            { concurrency: 2 },
          ),
        ),
      )
      expect(seconds(woke)).toBe(1)
    }),
  )
})

for (const unit of ["beat", "bar"] as const) {
  it.effect(`treats a reached grid line consistently after sleeping one ${unit}`, () =>
    layout(
      Effect.gen(function* () {
        yield* Effect.sleep(yield* unit === "beat" ? Tempo.beats(1) : Tempo.bars(1))
        const here = yield* Film.now
        const expected = yield* Tempo.after(unit, here)
        yield* Tempo.next(unit)
        expect(expected.at).toEqual(yield* Film.now)
        const exact = (yield* Tempo.after(unit, Moment.zero)).at
        const before = Moment.fromFlicksUnsafe(exact.flicks - 1)
        expect((yield* Tempo.after(unit, Moment.fromFlicksUnsafe(exact.flicks - 705))).at).toEqual(expected.at)
        expect((yield* Tempo.after(unit, Moment.fromFlicksUnsafe(exact.flicks - 706))).at).toEqual(exact)
        expect((yield* Tempo.after(unit, before)).at).toEqual(expected.at)
        expect((yield* Tempo.atOrAfter(unit, before)).at).toEqual(exact)
        expect((yield* Tempo.atOrAfter(unit, Moment.fromFlicksUnsafe(exact.flicks + 1))).at).toEqual(expected.at)
      }),
      107,
    ).pipe(Effect.asVoid),
  )
}

describe("Tempo.atOrAfter", () => {
  it.effect("includes an exact match and never rounds a later moment back to the previous beat", () =>
    Effect.gen(function* () {
      const read: Array<readonly [number, number, number, number]> = []
      const keep = (line: Tempo.Line) => read.push([seconds(line.at), line.index, line.bar, line.beat])
      yield* layout(
        Effect.gen(function* () {
          const bar = Moment.makeUnsafe("2 seconds")
          expect((yield* Tempo.after("bar", Moment.zero)).at).toEqual(bar)
          expect((yield* Tempo.after("bar", bar)).at).toEqual(Moment.makeUnsafe("4 seconds"))
          keep(yield* Tempo.atOrAfter("bar", bar))
          keep(yield* Tempo.atOrAfter("bar", Moment.fromFlicksUnsafe(bar.flicks + 1)))
          keep(yield* Tempo.atOrAfter("bar", Moment.zero))
          yield* Effect.sleep("2.75 seconds")
          keep(yield* Tempo.atOrAfter("beat", yield* Film.now))
          keep(yield* Tempo.atOrAfter("bar", yield* Film.now))
          // It took no time.
          read.push([seconds(yield* Film.now), 0, 0, 0])
        }),
      )
      expect(read).toEqual([
        [2, 4, 1, 0],
        [4, 8, 2, 0],
        [0, 0, 0, 0],
        [3, 6, 1, 2],
        [4, 8, 2, 0],
        [2.75, 0, 0, 0],
      ])
    }),
  )

  it.effect("reads past and future lines across tempo changes, including a shortened bar", () =>
    layout(
      Effect.gen(function* () {
        yield* Effect.sleep("1.25 seconds")
        yield* Tempo.set({ bpm: 60, beatsPerBar: 3 })
        yield* Effect.sleep("1 second")
        const change = Moment.makeUnsafe("1.25 seconds")
        expect((yield* Tempo.after("beat", Moment.fromFlicksUnsafe(change.flicks - 1))).at).toEqual(change)
        expect((yield* Tempo.after("bar", change)).at).toEqual(Moment.makeUnsafe("4.25 seconds"))
        const past = Moment.makeUnsafe("0.9 seconds")
        expect(yield* Tempo.atOrAfter("beat", past)).toMatchObject({ at: Moment.makeUnsafe("1 second"), bpm: 120 })
        expect(yield* Tempo.atOrAfter("bar", past)).toMatchObject({
          at: Moment.makeUnsafe("1.25 seconds"),
          bar: 1,
          bpm: 60,
        })
        expect(yield* Tempo.atOrAfter("bar", yield* Film.now)).toMatchObject({
          at: Moment.makeUnsafe("4.25 seconds"),
          bar: 2,
        })
      }),
    ).pipe(Effect.asVoid),
  )
})
