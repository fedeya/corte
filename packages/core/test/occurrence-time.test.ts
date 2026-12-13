import { describe, expect, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Cut, Film, Moment, Sound, Speech, Tempo, Video } from "corte-video"
import { clipsOf } from "../../../tests/fixtures/mix.ts"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"
import { services } from "../../../tests/support.ts"

// Where a line or a sound is placed, and where it ends once stopped; and a moment's exact time apart
// from the frame it's shown in.

const video = { width: 40, height: 20, fps: 10 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })
const Red = Video.view({ name: "Red", view: (h) => h.group() })
const swell = Sound.synth("swell", { length: "2 seconds", points: { peak: "1.5 seconds" }, render: () => 0.5 })

class Narrator extends Speech.Voice<Narrator>()("occurrence/Narrator") {}

// A take a tenth of a second per character, at 24 kHz.
const takeOf = (text: string) => {
  const samples = Math.round((24_000 * text.length) / 10)
  const tone = stereoPcm16(24_000, samples)
  for (let i = 0; i < samples; i++) tone.write(i, 8000, 8000)
  return tone.bytes
}
const narrator = Narrator.toLayer({ speak: (lines) => Effect.sync(() => lines.map(({ text }) => takeOf(text))) })

const seconds = (moment: Moment.Moment) => Number(Moment.toSeconds(moment).toFixed(6))
const spans = (timing: Film.Timing) => timing.shots.map(({ view, start, end }) => [view, seconds(start), seconds(end)])

describe("A line or a sound stopped early", () => {
  it.effect("keeps where it was placed, and says where it ended, to the mix and the captions", () =>
    Effect.gen(function* () {
      const seen: Array<unknown> = []
      const film = Film.make({
        video,
        defaultFont,
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              // What the last run saw: the layout runs the timeline again once the line's take is said.
              seen.splice(0)
              // A 2.4 s line, with a caption of its own, and a 2 s swell that peaks at 1.5 s.
              const line = yield* Narrator.say("A line that runs a while", { wait: false, caption: "A long one" })
              const track = yield* Sound.play(swell)
              yield* Effect.sleep("1 second")
              yield* line.stop
              yield* track.stop
              // Stopped again later: it had already ended.
              yield* Effect.sleep("0.5 seconds")
              yield* line.stop
              const ended = { line: yield* line.ended, track: yield* track.ended }
              seen.push({
                placed: [seconds(line.end), seconds(track.end)],
                ended: [seconds(ended.line), seconds(ended.track)],
                // The peak was placed at 1.5 s, past where the swell ended: it isn't heard.
                peakHeard: Option.isSome(yield* track.heard("peak")),
              })
              // Waiting on where it ended doesn't wait on where it was placed.
              yield* Film.until(ended.line)
              seen.push(seconds(yield* Film.now))
              // Stopped before it starts, a sound plays nothing.
              const late = yield* Sound.play(swell, { offset: "1 second" })
              yield* late.stop
              seen.push([seconds(late.start), seconds(yield* late.ended)])
              yield* Effect.sleep("1 second")
            }),
          ),
      }).pipe(Film.provide(narrator))
      const prepared = yield* Film.prepare(film)
      expect(seen).toEqual([{ placed: [2.4, 2], ended: [1, 1], peakHeard: false }, 1.5, [2.5, 2.5]])
      const timing = prepared.layout.timing
      expect(timing.lines.map(({ start, end }) => [seconds(start), seconds(end)])).toEqual([[0, 1]])
      expect(timing.sounds.map(({ sound, start, end }) => [sound, seconds(start), seconds(end)])).toEqual([
        ["swell", 0, 1],
        ["swell", 2.5, 2.5],
      ])
      // The mix plays a second of each, and nothing of the one stopped before it started.
      const heard = clipsOf(prepared).map(({ name, startFrame, wav }) => {
        const view = new DataView(wav.buffer, wav.byteOffset)
        return [name, startFrame, (wav.byteLength - 44) / (view.getUint16(22, true) * 2 * view.getUint32(24, true))]
      })
      expect(heard).toEqual([
        ["swell", 0, 1],
        ["occurrence/Narrator", 0, 1],
      ])
      // The whole caption, until the cut and its linger: the words cut aren't guessed.
      expect(prepared.captions).toEqual([{ text: "A long one", startFrame: 0, endFrame: 13 }])
    }).pipe(Effect.provide(services)),
  )
})

describe("Waiting for where a line or a sound ends", () => {
  const program = <A>(body: Effect.Effect<A, never, Film.Timeline | Narrator>) =>
    Effect.gen(function* () {
      let seen: A | undefined
      const { timing } = yield* Film.layout(
        Film.shot(
          Black,
          Effect.map(body, (value) => {
            seen = value
          }),
        ),
      ).pipe(Effect.provide(narrator))
      return { seen, timing }
    })

  it.effect("waits for a cut a cue forked elsewhere makes, as Fiber.await waits for a fiber", () =>
    Effect.gen(function* () {
      // A 2.4 s line and a 2 s swell, which a cue stops at 1 s, after the shot starts waiting.
      const { seen, timing } = yield* program(
        Effect.gen(function* () {
          const line = yield* Narrator.say("A line that runs a while", { wait: false }).pipe(Effect.orDie)
          const track = yield* Sound.play(swell).pipe(Effect.orDie)
          yield* Effect.forkScoped(Effect.andThen(Effect.sleep("1 second"), Effect.andThen(line.stop, track.stop)))
          const ended = [seconds(yield* line.ended), seconds(yield* track.ended)]
          return { ended, now: seconds(yield* Film.now) }
        }).pipe(Effect.scoped),
      )
      expect(seen).toEqual({ ended: [1, 1], now: 1 })
      expect(spans(timing)).toEqual([["Black", 0, 1]])
      // Not stopped, it waits for where it was placed to end.
      const whole = yield* program(
        Effect.gen(function* () {
          const line = yield* Narrator.say("A line that runs a while", { wait: false }).pipe(Effect.orDie)
          return seconds(yield* line.ended)
        }),
      )
      expect(whole.seen).toBe(2.4)
      expect(spans(whole.timing)).toEqual([["Black", 0, 2.4]])
    }),
  )

  it.effect("places the selected end, keeps cut markers addressable and never waits for them", () =>
    Effect.gen(function* () {
      const { seen } = yield* program(
        Effect.gen(function* () {
          yield* Effect.sleep("1 second")
          const track = yield* Sound.play(swell, { from: "0.5 seconds", to: "1 second", sync: "end", rate: 2 }).pipe(
            Effect.orDie,
          )
          expect(seconds(track.start)).toBe(0.75)
          expect(seconds(track.at("end"))).toBe(1)
          expect(seconds(track.at("peak"))).toBe(1.25)
          expect(yield* track.heard("peak")).toEqual(Option.none())
          const edge = yield* Sound.play(swell, { to: "1.5 seconds", sync: "peak", gain: [["peak", 0]] }).pipe(
            Effect.orDie,
          )
          expect(edge.at("peak")).toEqual(edge.end)
          expect(yield* edge.heard("peak")).toEqual(Option.none())
          const next = yield* Sound.play(swell, { to: "1 second" }).pipe(Effect.orDie)
          expect(yield* next.heard("peak")).toEqual(Option.none())
          const now = yield* Film.now
          expect(seconds(yield* next.ended)).toBe(2)
          return seconds(now)
        }),
      )
      expect(seen).toBe(1)
    }),
  )

  it.effect("waits for a point heard, and says at once when it won't be", () =>
    Effect.gen(function* () {
      const { seen } = yield* program(
        Effect.gen(function* () {
          const at = () => Effect.map(Film.now, seconds)
          // Trimmed from 1 s, it starts with its peak 0.5 s in; the start itself isn't heard.
          const trimmed = yield* Sound.play(swell, { from: "1 second" }).pipe(Effect.orDie)
          const start = Option.map(yield* trimmed.heard("start"), seconds)
          const intro = yield* Sound.play(swell, { from: "1.6 seconds" }).pipe(Effect.orDie)
          const cutOff = yield* intro.heard("peak")
          const startedAt = yield* at()
          const peak = Option.map(yield* trimmed.heard("peak"), seconds)
          const peakAt = yield* at()
          // Heard already: at once.
          const again = Option.map(yield* trimmed.heard("peak"), seconds)
          // Stopped while waiting, at 0.75 s: none, there and then.
          const stopped = yield* Sound.play(swell).pipe(Effect.orDie)
          yield* Effect.forkScoped(Effect.andThen(Effect.sleep("0.25 seconds"), stopped.stop))
          const never = yield* stopped.heard("peak")
          const neverAt = yield* at()
          // Its peak now, 0.75 s in: its start, 1.5 s before the peak, is before the film, and isn't heard.
          const synced = yield* Sound.play(swell, { sync: "peak" }).pipe(Effect.orDie)
          const early = {
            before: yield* synced.heard("start"),
            onTime: Option.map(yield* synced.heard("peak"), seconds),
          }
          return { start, cutOff, startedAt, peak, peakAt, again, never, neverAt, early }
        }).pipe(Effect.scoped),
      )
      expect(seen).toEqual({
        start: Option.some(0),
        cutOff: Option.none(),
        startedAt: 0,
        peak: Option.some(0.5),
        peakAt: 0.5,
        again: Option.some(0.5),
        never: Option.none(),
        neverAt: 0.75,
        early: { before: Option.none(), onTime: Option.some(0.75) },
      })
    }),
  )

  it.effect("stops a sound from the shot after the one it was played in, across the cut", () =>
    Effect.gen(function* () {
      const long = Sound.synth("long", { length: "3 seconds", points: { drop: "2 seconds" }, render: () => 0 })
      let ended: number | undefined
      const secondShot = (track: Sound.Playing) =>
        Film.shot(
          Red,
          Effect.gen(function* () {
            yield* Effect.sleep("0.5 seconds")
            yield* track.stop
            ended = seconds(yield* track.ended)
            yield* Effect.sleep("0.5 seconds")
          }),
        )
      const timeline = Effect.gen(function* () {
        const track = yield* Film.shot(Black, Sound.play(long), { length: "1 second" })
        yield* secondShot(track)
        expect(yield* track.heard("drop")).toEqual(Option.none())
      })
      const { timing } = yield* Film.layout(timeline)
      expect(spans(timing)).toEqual([
        ["Black", 0, 1],
        ["Red", 1, 2],
      ])
      expect(timing.sounds.map(({ start, end }) => [seconds(start), seconds(end)])).toEqual([[0, 1.5]])
      expect(ended).toBe(1.5)
    }),
  )
})

describe("A moment's exact time and the frame it's shown in", () => {
  // At 10 fps, a cut at 1.05 s falls in frame 10, [1.00, 1.10): the frame shows the shot that starts in it.
  const timeline = Effect.gen(function* () {
    yield* Film.shot(Red, Effect.sleep("1.05 seconds"))
    yield* Film.shot(Black, Effect.andThen(Sound.play(swell), Effect.sleep("1 second")))
  })

  it.effect("reads the cut by the frame a moment falls in, and the timing by the moment itself", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(timeline)
      const cut = Cut.fromTiming(timing, Moment.FrameRate.make(10))
      const shown = (at: number) => Option.map(Cut.at(cut, Moment.makeUnsafe(`${at} seconds`)), ({ view }) => view)
      // Presented: every moment in frame 10 shows Black, 1.00 s included.
      expect([1, 1.049, 1.05, 1.1].map(shown)).toEqual([
        Option.some("Black"),
        Option.some("Black"),
        Option.some("Black"),
        Option.some("Black"),
      ])
      // Exact: Black starts at 1.05 s, after 1.00 s and 1.049 s.
      const black = cut.shots[1]
      const started = (at: number) =>
        black !== undefined && !Moment.isLessThan(Moment.makeUnsafe(`${at} seconds`), black.start)
      expect([1, 1.049, 1.05, 1.1].map(started)).toEqual([false, false, true, true])
      // The very shot the cut carries, with the last partial frame included.
      expect(Option.getOrThrow(Cut.at(cut, Moment.makeUnsafe("1 second")))).toBe(black)
      expect(black).toMatchObject({ startFrame: 10, durationInFrames: 11 })
      const found = Option.getOrThrow(Cut.find(cut, Black))
      expect(found).toMatchObject({ startFrame: 10, durationInFrames: 11 })
      expect(Option.getOrThrow(Cut.time(cut, Moment.makeUnsafe("2 seconds"), { shot: found }))).toMatchObject({
        age: 1,
        remaining: 0.1,
      })
      // A Placement's span is exact, as the timing's is.
      expect(black === undefined ? undefined : seconds(black.start)).toBe(1.05)
    }),
  )

  it.effect("puts a sound on its exact sample, in the frame it starts in", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(Film.make({ video, defaultFont, timeline: () => timeline }))
      const clip = clipsOf(prepared)[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      // From frame 10, half a frame of silence: the swell is heard from 1.05 s, not 1.00 s.
      expect(clip.startFrame).toBe(10)
      const view = new DataView(clip.wav.buffer, clip.wav.byteOffset)
      const [channels, rate] = [view.getUint16(22, true), view.getUint32(24, true)]
      let first = 0
      while (view.getInt16(44 + first * channels * 2, true) === 0) first++
      expect(first).toBe(0.05 * rate)
    }).pipe(Effect.provide(services)),
  )

  it.effect("reads a beat off the frame grid by the frame it's heard in, and the grid by the moment", () =>
    Effect.gen(function* () {
      // At 90 bpm a beat is 0.667 s: the second beat is at 0.667 s, in frame 6, [0.6, 0.7).
      const { timing } = yield* Film.layout(
        Film.shot(Black, Effect.andThen(Tempo.next("beat"), Effect.sleep("1 second"))),
      ).pipe(Effect.provide(Tempo.layer({ bpm: 90 })))
      const cut = Cut.fromTiming(timing, Moment.FrameRate.make(10))
      const beat = (at: number) =>
        Option.map(Cut.beat(cut, Moment.makeUnsafe(`${at} seconds`)), ({ index, phase }) => [
          index,
          Number(phase.toFixed(3)),
        ])
      // Presented: frame 6 is on the beat, phase 0, from 0.6 s, though the beat is heard at 0.667 s.
      expect(beat(0.6)).toEqual(Option.some([1, 0]))
      expect(beat(0.65)).toEqual(Option.some([1, 0]))
      expect(beat(0.7)).toEqual(Option.some([1, 0.05]))
      // Exact: the timeline waited until the beat itself, the shot's program at 0.667 s.
      expect(seconds(timing.shots[0]?.end ?? Moment.zero)).toBe(1.666667)
    }),
  )
})
