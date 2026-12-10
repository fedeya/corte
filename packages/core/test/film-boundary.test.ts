import { describe, expect, it } from "@effect/vitest"
import { Clock, Context, Effect, Layer, Random, Schema } from "effect"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"
import { assets } from "../../../examples/hello-video/settings.ts"
import { Composition, Film, Moment, Speech, Video } from "corte-video"
import { services } from "../../../tests/support.ts"

// Where a film's timeline ends and the real world begins: what's prepared once, before film time,
// and what the timeline does on each run of a layout.

const video = { width: 40, height: 20, fps: 10 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })
const Line = Video.view({ name: "Line", props: Schema.Struct({ text: Schema.String }), view: (h) => h.group() })

class Narrator extends Speech.Voice<Narrator>()("boundary/Narrator") {}

// A take a tenth of a second per character, at 24 kHz.
const takeOf = (text: string) => {
  const samples = Math.round((24_000 * text.length) / 10)
  const tone = stereoPcm16(24_000, samples)
  for (let i = 0; i < samples; i++) tone.write(i, 8000, 8000)
  return tone.bytes
}
const narrator = Narrator.toLayer({ speak: (lines) => Effect.sync(() => lines.map(({ text }) => takeOf(text))) })

// Lines read from outside the film: here a promise, as a file or a request would be.
class Script extends Context.Service<Script, { readonly lines: ReadonlyArray<string> }>()("boundary/Script") {}

describe("Film's timeline and the real world", () => {
  it.effect("reads what it needs from a Layer built once, though the layout runs it again for its lines", () =>
    Effect.gen(function* () {
      let loads = 0
      let runs = 0
      const script = Layer.effect(
        Script,
        Effect.promise(async () => {
          loads++
          return { lines: ["The pampas.", "Flat, and far."] }
        }),
      )
      const film = Film.composition({
        video,
        assets,
        timeline: () =>
          Effect.gen(function* () {
            // A side effect in the timeline happens once a run.
            yield* Effect.sync(() => runs++)
            const { lines } = yield* Script
            for (const text of lines) {
              yield* Film.shot(Line, Effect.as(Narrator.say(text), { text }), { key: text })
            }
          }),
      }).pipe(Composition.provide([script, narrator]))
      const prepared = yield* Composition.prepare(film)
      // Two shots as long as their lines, 1.1 s and 1.4 s.
      expect(prepared.scenes.map(({ name, durationInFrames }) => [name, durationInFrames])).toEqual([
        ["The pampas.", 11],
        ["Flat, and far.", 14],
      ])
      // Loaded once; the timeline ran twice, once to meet its lines and once with their takes.
      expect(loads).toBe(1)
      expect(runs).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("sleeps in film time, reads film time's clock and a seeded Random, the same every layout", () =>
    Effect.gen(function* () {
      const seen: Array<readonly [number, number]> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Effect.sleep("1 hour")
          seen.push([yield* Clock.currentTimeMillis, yield* Random.next])
        }),
      )
      const started = Date.now()
      const first = yield* Film.layout(timeline)
      const second = yield* Film.layout(timeline)
      // An hour of film laid out in well under a second of the wall's.
      expect(Date.now() - started).toBeLessThan(1000)
      expect(Moment.toSeconds(first.timing.end)).toBe(3600)
      expect(seen[0]?.[0]).toBe(3_600_000)
      expect(seen[0]).toEqual(seen[1])
      expect(JSON.stringify(first.timing)).toBe(JSON.stringify(second.timing))
    }),
  )

  it.effect("fails a wait on the real world in film time, naming the shot and where to prepare it", () =>
    Effect.gen(function* () {
      const timeline = Effect.gen(function* () {
        yield* Film.shot(Black, Effect.sleep("1 second"), { key: "Intro" })
        yield* Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Effect.sleep("0.5 seconds")
            yield* Effect.promise(() => Promise.resolve("lines from a file"))
          }),
          { key: "Reading" },
        )
      })
      const error = yield* Effect.flip(Film.layout(timeline))
      expect(error.reason).toMatchObject({ _tag: "WaitsOutsideError", shot: "Reading" })
      expect(error.message).toBe(
        'In the shot "Reading", at 1.5 s the timeline waits on something film time can\'t move: something outside the film, such as a file, a request or a promise, or something in it that never happens, such as a Deferred nothing completes or Effect.never. Prepare what it reads from outside before the film: build it in a Layer given with Composition.provide, which runs once, before film time starts, and read its service in the timeline',
      )
      // Outside every shot, it says when, though a shot cut short before it was still running there.
      const outside = yield* Effect.flip(
        Film.layout(
          Effect.gen(function* () {
            yield* Effect.race(Film.shot(Black, Effect.sleep("5 seconds"), { key: "Raced" }), Effect.sleep("1 second"))
            yield* Film.shot(Black, Effect.sleep("1 second"), { key: "After" })
            return yield* Effect.never
          }),
        ),
      )
      expect(outside.reason).toMatchObject({ _tag: "WaitsOutsideError" })
      expect(outside.reason).not.toHaveProperty("shot")
      expect(outside.message.startsWith("At 2 s the timeline waits")).toBe(true)
      // Cut short at the very moment the timeline starts waiting, outside it: not the shot it waits in.
      const atOnce = yield* Effect.flip(
        Film.layout(
          Effect.gen(function* () {
            yield* Effect.race(Film.shot(Black, Effect.sleep("5 seconds"), { key: "Raced" }), Effect.sleep("1 second"))
            return yield* Effect.never
          }),
        ),
      )
      expect(atOnce.reason).toMatchObject({ _tag: "WaitsOutsideError" })
      expect(atOnce.reason).not.toHaveProperty("shot")
      expect(atOnce.message.startsWith("At 1 s the timeline waits")).toBe(true)
    }),
  )
})
