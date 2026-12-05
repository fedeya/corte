import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { stereoPcm16 } from "./fixtures/wav.ts"
import { assets } from "../examples/hello-video/settings.ts"
import { Composition, Film, Footage, Mix, Moment, Speech, Video } from "corte"
import { clipsOf } from "./fixtures/mix.ts"
import { resvgOver, services } from "./support.ts"

// A nest: a cut the film edits itself, laid out once in its own time, and placed as footage, as
// often as the film likes, each placement with its own in point, rate and gain.

const video = { width: 40, height: 20, fps: 10 }
const seconds = (moment: Moment.Moment) => Number(Moment.toSeconds(moment).toFixed(6))
const green = "#00FF00"
const blue = "#0000FF"

const Fill = Video.view({
  name: "Fill",
  props: Schema.Struct({ color: Schema.String }),
  reads: { size: Video.Size },
  view: (h, { color }) =>
    h.rect.geometry({ x: 0, y: 0, width: h.reads.size.width, height: h.reads.size.height }).style({ fill: color }),
})

const Black = Video.view({ name: "Black", view: (h) => h.group() })

// Two placements side by side, each in a 20 by 20 box.
const Split = Video.view({
  name: "Split",
  props: Schema.Struct({ left: Footage.Excerpt, right: Footage.Excerpt }),
  reads: { time: Video.Time },
  view: (h, { left, right }) =>
    h.group(
      h.video.excerpt(left, h.reads.time).geometry({ x: 0, y: 0, width: 20, height: 20 }),
      h.video.excerpt(right, h.reads.time).geometry({ x: 20, y: 0, width: 20, height: 20 }),
    ),
})

// A cut of two shots, a second of green, then a second of blue, at 20 by 20.
const colors = Film.nest(
  "colors",
  Effect.gen(function* () {
    yield* Film.shot(Fill, Effect.as(Effect.sleep("1 second"), { color: green }), { key: "green" })
    yield* Film.shot(Fill, Effect.as(Effect.sleep("1 second"), { color: blue }), { key: "blue" })
  }),
  { size: { width: 20, height: 20 } },
)

class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}

// A take a tenth of a second per character, at 24 kHz: a tone, so it's heard.
const takeOf = (text: string) => {
  const samples = Math.round((24_000 * text.length) / 10)
  const tone = stereoPcm16(24_000, samples)
  for (let i = 0; i < samples; i++) tone.write(i, 8000, 8000)
  return tone.bytes
}
const fake = (asked: Array<ReadonlyArray<string>>): Speech.Voice.Implementation => ({
  speak: (lines) =>
    Effect.sync(() => {
      asked.push(lines.map(({ text }) => text))
      return lines.map(({ text }) => takeOf(text))
    }),
})

describe("Film.nest", () => {
  it.effect("is laid out once and drawn in each placement, from its own in point", () =>
    Effect.gen(function* () {
      const film = Film.composition({
        video,
        assets,
        timeline: () =>
          Effect.gen(function* () {
            const cut = yield* colors
            expect(Duration.toSeconds(cut.length)).toBe(2)
            yield* Film.shot(
              Split,
              Effect.gen(function* () {
                const left = yield* Footage.play(cut, { gain: 0 })
                const right = yield* Footage.play(cut, { from: "1 second", gain: 0 })
                yield* Film.until(left.end)
                return { left, right }
              }),
            )
          }),
      })
      const prepared = yield* Composition.prepare(film, undefined)
      expect(prepared.video.durationInFrames).toBe(20)
      const { look } = resvgOver(prepared.assets)
      const pixelsAt = Effect.fnUntraced(function* (frame: number) {
        const pixels = yield* look(yield* prepared.sceneAt(Composition.FrameIndex.make(frame)))
        return [pixels.at(10, 10), pixels.at(30, 10)]
      })
      // The left from its start, the right a second in; past its end, the right holds its last frame.
      expect(yield* pixelsAt(0)).toEqual([
        [0, 255, 0],
        [0, 0, 255],
      ])
      expect(yield* pixelsAt(12)).toEqual([
        [0, 0, 255],
        [0, 0, 255],
      ])
    }).pipe(Effect.provide(services)),
  )

  it.effect("plays its lines where a placement plays them, at its rate, and not where it's silent", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      const film = Film.composition({
        video,
        assets,
        timeline: () =>
          Effect.gen(function* () {
            // 12 characters: 1.2 s of the nest.
            const said = yield* Film.nest("said", Film.shot(Black, Narrator.say("Hello there.")), {
              size: { width: 20, height: 20 },
            })
            yield* Film.shot(
              Split,
              Effect.gen(function* () {
                const left = yield* Footage.play(said, { rate: 0.5 })
                const right = yield* Footage.play(said, { gain: 0 })
                yield* Film.until(left.end)
                return { left, right }
              }),
            )
          }),
      }).pipe(Composition.provide(Narrator.toLayer(fake(asked))))
      const prepared = yield* Composition.prepare(film, undefined)
      // Asked for once, and the film is the slowed placement's 2.4 s.
      expect(asked).toEqual([["Hello there."]])
      expect(prepared.video.durationInFrames).toBe(24)
      const lines = prepared.layout?.timing.lines ?? []
      expect(
        lines.map(({ text, start, end, rate }) => ({ text, start: seconds(start), end: seconds(end), rate })),
      ).toEqual([{ text: "Hello there.", start: 0, end: 2.4, rate: 0.5 }])
      const clips = clipsOf(prepared)
      expect(clips.map(({ name, role, startFrame }) => ({ name, role, startFrame }))).toEqual([
        { name: "film/Narrator", role: "dialogue", startFrame: 0 },
      ])
      // Written at half its rate, which the mix resamples: as long as the placement, an octave down.
      const clip = clips[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      const view = new DataView(clip.wav.buffer, clip.wav.byteOffset)
      expect(view.getUint32(24, true)).toBe(12_000)
      expect(view.getUint32(40, true) / 2 / 12_000).toBeCloseTo(2.4, 3)
      // Captioned where it's heard.
      expect(prepared.captions.map(({ text }) => text)).toEqual(["Hello there."])
    }).pipe(Effect.provide(services)),
  )

  it.effect("fails with its name when it can't be laid out, as when it waits on the film", () =>
    Effect.gen(function* () {
      const error = yield* Film.layout(
        Effect.gen(function* () {
          yield* Film.nest("waits", Film.shot(Black, Effect.never), { size: { width: 20, height: 20 } })
          yield* Film.shot(Black, Effect.sleep("1 second"))
        }),
      ).pipe(Effect.flip)
      expect(error._tag).toBe("NestError")
      expect(error.message).toMatch(/^The nest "waits" can't be laid out: .*wait on the film's timeline either/)
    }),
  )

  it.effect("takes a name a film can find, its own", () =>
    Effect.gen(function* () {
      const named = (name: string) =>
        Film.layout(
          Effect.gen(function* () {
            yield* Film.nest(name, Film.shot(Black, Effect.sleep("1 second")), { size: { width: 20, height: 20 } })
            yield* Film.nest("twice", Film.shot(Black, Effect.sleep("1 second")), { size: { width: 20, height: 20 } })
            yield* Film.shot(Black, Effect.sleep("1 second"))
          }),
        ).pipe(Effect.flip)
      expect((yield* named("a b")).message).toMatch(/^A nest is named "a b": a name is letters/)
      expect((yield* named("twice")).message).toMatch(/^A nest is named "twice", as another nest/)
    }),
  )

  it.effect("has shots of its own, apart from the shot it's laid out in", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Film.nest("inner", Film.shot(Black, Effect.sleep("1 second")), { size: { width: 20, height: 20 } })
            yield* Effect.sleep(Duration.seconds(0.5))
          }),
        ),
      )
      // The nest's shot isn't the film's, and takes no film time.
      expect(timing.shots.map(({ key, start, end }) => [key, seconds(start), seconds(end)])).toEqual([
        ["Black", 0, 0.5],
      ])
    }),
  )

  it.effect("refuses a fade inside it: a fade is the film's", () =>
    Effect.gen(function* () {
      const error = yield* Film.layout(
        Effect.gen(function* () {
          yield* Film.nest(
            "faded",
            Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Mix.fade("music", { to: 0 })
                yield* Effect.sleep("1 second")
              }),
            ),
            { size: { width: 20, height: 20 } },
          )
          yield* Film.shot(Black, Effect.sleep("1 second"))
        }),
      ).pipe(Effect.flip)
      expect(error.message).toMatch(/^A fade of music in the nest "faded": a fade is the film's/)
    }),
  )

  it.effect("warns of one laid out and placed nowhere, but not of one placed inside another", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(
        Effect.gen(function* () {
          const inner = yield* Film.nest("inner", Film.shot(Black, Effect.sleep("1 second")), {
            size: { width: 20, height: 20 },
          })
          yield* Film.nest(
            "outer",
            Film.shot(
              Black,
              Effect.gen(function* () {
                const playing = yield* Footage.play(inner)
                yield* Film.until(playing.end)
              }),
            ),
            { size: { width: 20, height: 20 } },
          )
          yield* Film.shot(Black, Effect.sleep("1 second"))
        }),
      )
      expect(timing.problems).toEqual([{ _tag: "NestNeverPlaced", nest: "outer" }])
    }),
  )
})
