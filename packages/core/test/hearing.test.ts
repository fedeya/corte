import { describe, expect, it } from "@effect/vitest"
import { type Duration, Effect, Exit, Option, Schema, type Scope } from "effect"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Cut, Film, Footage, Mix, Moment, Movie, type Scene, Sound, Speech, Video } from "corte-video"
import { recordingsHeard } from "../src/audio/placements.ts"
import { services } from "../../../tests/support.ts"

// What a film's pictures read of its sound: `Mix.listen` in the timeline, `Cut.level`, `spectrum`,
// `waveform` and `onset` in a view, held to signals whose answers are known: a sine's level, a beat
// whose hits are placed, a sound played twice, a nest's own sound.

const rate = 48_000
const fps = Moment.FrameRate.make(30)
const Floor = Video.view({ name: "Floor", view: (h) => h.group })

// Seeded noise, the same on every run.
const noise = (seed: number) => () => ((seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647) * 2 - 1

// A sound made of samples in hand, a channel.
const samples = (name: string, seconds: number, at: (second: number) => number, role: Mix.Role = "music") =>
  Sound.fromSamples(name, {
    sampleRate: rate,
    channels: [Float32Array.from({ length: Math.round(seconds * rate) }, (_, index) => at(index / rate))],
    role,
  })

// Eight bars at 120 bpm: a kick on every beat, a hat between, a snare on 2 and 4, over a pad with a
// slow tremolo, which mustn't count, from 0.25 s.
const kicks = Array.from({ length: 32 }, (_, beat) => 0.25 + beat * 0.5)
// The last hat would be at 16 s, where the beat ends.
const hats = kicks.map((kick) => kick + 0.25).filter((hat) => hat < 16)
const beat = (() => {
  const channel = new Float32Array(16 * rate)
  for (let index = 0; index < channel.length; index++) {
    const t = index / rate
    channel[index] =
      0.08 *
      (1 + 0.5 * Math.sin(Math.PI * t)) *
      [220, 261.6, 329.6].reduce((sum, f) => sum + Math.sin(2 * Math.PI * f * t), 0)
  }
  const hiss = noise(7)
  const add = (at: number, seconds: number, sample: (age: number) => number) => {
    const first = Math.round(at * rate)
    for (let index = 0; index < seconds * rate; index++) {
      channel[first + index] = (channel[first + index] ?? 0) + sample(index / rate)
    }
  }
  for (const [index, kick] of kicks.entries()) {
    add(
      kick,
      0.3,
      (age) => 0.8 * Math.sin(2 * Math.PI * (50 * age + (120 * (1 - Math.exp(-age * 30))) / 30)) * Math.exp(-age * 14),
    )
    add(kick + 0.25, 0.05, (age) => 0.25 * hiss() * Math.exp(-age * 80))
    if (index % 2 === 1) add(kick, 0.15, (age) => 0.4 * hiss() * Math.exp(-age * 25))
  }
  return Sound.fromSamples("beat", { sampleRate: rate, channels: [channel], role: "music" })
})()

const seconds = (moment: Moment.Moment) => Moment.toSeconds(moment)
const at = (second: number) => Moment.makeUnsafe(`${second} seconds`)

// The onsets a listening has, read frame by frame as a view reads them: each one once.
const onsetsRead = (cut: Cut.Shape, listening: Mix.Listening) => {
  const found = new Map<number, number>()
  for (let frame = 0; frame < Moment.toFrame(cut.end, cut.fps); frame++) {
    const onset = Cut.onset(cut, listening, Moment.fromFrameUnsafe(frame, cut.fps))
    if (Option.isSome(onset)) found.set(onset.value.from.flicks, seconds(onset.value.from))
  }
  return [...found.values()]
}

// How many of `expected` are found within a frame, and how many found are none of them.
const scored = (expected: ReadonlyArray<number>, found: ReadonlyArray<number>) => ({
  found: expected.filter((second) => found.some((other) => Math.abs(other - second) <= 1 / 30)).length,
  extra: found.filter((second) => !expected.some((other) => Math.abs(other - second) <= 1 / 30)).length,
})

const laid = <E>(timeline: Effect.Effect<Record<string, Mix.Listening>, E, Film.Timeline | Scope.Scope>) =>
  Effect.gen(function* () {
    let listened: Record<string, Mix.Listening> = {}
    const layout = yield* Film.layout(
      Film.shot(
        Floor,
        Effect.gen(function* () {
          listened = yield* timeline
        }),
      ),
    )
    return { cut: Cut.fromLayout(layout, fps), layout, listened }
  })

describe("Mix.listen and the cut's readers", () => {
  it.effect("finds every hit of a beat within a frame, and only the kicks in the lows", () =>
    Effect.gen(function* () {
      const { cut, listened } = yield* laid(
        Effect.gen(function* () {
          const track = yield* Sound.play(beat)
          const all = yield* Mix.listen(track)
          const lows = yield* Mix.listen(track, { hz: { from: 30, to: 150 } })
          yield* Film.until(track.end)
          return { all, lows }
        }),
      )
      // The pad's own entrance, at 0, is one too.
      expect(scored([0, ...kicks, ...hats], onsetsRead(cut, listened.all!))).toEqual({ found: 64, extra: 0 })
      expect(scored(kicks, onsetsRead(cut, listened.lows!))).toEqual({ found: 32, extra: 0 })
    }),
  )

  it.effect("finds a hit on the first sample, and short hits between louder ones", () =>
    Effect.gen(function* () {
      // A kick on every second, from 0, and a hat that dies away in 30 ms between each beat.
      const hiss = noise(5)
      const pulse = samples("pulse", 4, (t) => {
        const kick = t % 1
        const hat = (t - 0.25) % 0.5
        return (
          0.9 * Math.sin(2 * Math.PI * (50 * kick + (120 * (1 - Math.exp(-kick * 30))) / 30)) * Math.exp(-kick * 14) +
          (t >= 0.25 && hat < 0.05 ? 0.3 * hiss() * Math.exp(-hat * 80) : 0)
        )
      })
      const { cut, listened } = yield* laid(
        Effect.gen(function* () {
          const played = yield* Sound.play(pulse)
          const all = yield* Mix.listen(played)
          yield* Film.until(played.end)
          return { all }
        }),
      )
      const expected = [0, 1, 2, 3, 0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75]
      const found = onsetsRead(cut, listened.all!)
      expect(scored(expected, found)).toEqual({ found: 12, extra: 0 })
      expect(found[0]).toBeLessThan(0.011)
    }),
  )

  it.effect("places a sound's own onsets in the film, from where it's heard, as `at` places its points", () =>
    Effect.gen(function* () {
      let placed: ReadonlyArray<Moment.Moment> = []
      const { cut, listened } = yield* laid(
        Effect.gen(function* () {
          yield* Effect.sleep("1 second")
          // Twice as fast, from two seconds into it: its kick at 2.25 s is at 1 + 0.25 / 2, and an
          // octave up, so its lows are 60 to 300 Hz as the film plays them.
          const track = yield* Sound.play(beat, { rate: 2, from: "2 seconds", to: "10 seconds" })
          placed = yield* track.onsets({ hz: { from: 60, to: 300 } })
          const lows = yield* Mix.listen(track, { hz: { from: 60, to: 300 } })
          yield* Film.until(track.end)
          return { lows }
        }),
      )
      const expected = kicks.filter((kick) => kick >= 2 && kick < 10).map((kick) => 1 + (kick - 2) / 2)
      expect(scored(expected, placed.map(seconds))).toEqual({ found: expected.length, extra: 0 })
      // The same range means the same frequencies to both: what's placed is what the cut hears.
      expect(scored(expected, onsetsRead(cut, listened.lows!))).toEqual({ found: expected.length, extra: 0 })
    }),
  )

  it.effect(
    "keeps every onset where it was when a loud hit is added more than a second away",
    () =>
      Effect.gen(function* () {
        // Soft taps of noise every half second for ten seconds, over a quiet tone that goes on to 20.
        const hiss = noise(3)
        const taps = samples("taps", 20, (t) => {
          const since = (t - 0.25) % 0.5
          const tap = t >= 0.25 && t < 10 && since < 0.05 ? 0.005 * hiss() * Math.exp(-since * 60) : 0
          return 0.02 * Math.sin(2 * Math.PI * 220 * t) + tap
        })
        const bang = samples("bang", 0.3, (t) => 0.95 * noise(3)() * Math.exp(-t * 8), "effects")
        const onsetsWith = (loud: boolean) =>
          Effect.map(
            laid(
              Effect.gen(function* () {
                const quiet = yield* Sound.play(taps)
                const mix = yield* Mix.listen("master")
                if (loud) yield* Effect.andThen(Effect.sleep("18 seconds"), Sound.play(bang))
                yield* Film.until(quiet.end)
                return { mix }
              }),
            ),
            // The tone's own start, at 0, is an onset too.
            ({ cut, listened }) => onsetsRead(cut, listened.mix!).filter((second) => second > 0.1 && second < 10.5),
          )
        const without = yield* onsetsWith(false)
        expect(without).toHaveLength(20)
        expect(yield* onsetsWith(true)).toEqual(without)
      }),
    15_000,
  )

  it.effect("reads a full-scale sine at 0 dBFS, the bands adding up to it, and nothing outside its range", () =>
    Effect.gen(function* () {
      const sine = samples("sine", 1, (t) => Math.sin(2 * Math.PI * 1000 * t))
      const { cut, listened } = yield* laid(
        Effect.gen(function* () {
          const played = yield* Sound.play(sine)
          const whole = yield* Mix.listen(played)
          const lows = yield* Mix.listen(played, { hz: { from: 30, to: 150 } })
          yield* Film.until(played.end)
          return { whole, lows }
        }),
      )
      const middle = at(0.5)
      const level = Option.getOrThrow(Cut.level(cut, listened.whole!, middle))
      expect(level).toBeCloseTo(0, 0)
      const bands = Option.getOrThrow(Cut.spectrum(cut, listened.whole!, middle, { bands: 16 }))
      expect(bands).toHaveLength(16)
      const power = bands.reduce((sum, db) => sum + 10 ** (db / 10), 0)
      expect(10 * Math.log10(power)).toBeCloseTo(level, 0)
      // The band 1 kHz is in, and nothing far from it.
      expect(Math.max(...bands)).toBeGreaterThan(-1)
      expect(bands[0]).toBeLessThan(-60)
      expect(Option.getOrThrow(Cut.level(cut, listened.lows!, middle))).toBeLessThan(-50)
    }),
  )

  it.effect("reads a sound panned anywhere at its own level, and its waveform as it is", () =>
    Effect.gen(function* () {
      const half = samples("half", 1, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))
      const { cut, listened } = yield* laid(
        Effect.gen(function* () {
          yield* Effect.sleep("0.5 seconds")
          const left = yield* Sound.play(half, { pan: -1 })
          const side = yield* Mix.listen(left)
          yield* Film.until(left.end)
          const middle = yield* Sound.play(half)
          const centre = yield* Mix.listen(middle)
          yield* Film.until(middle.end)
          return { side, centre }
        }),
      )
      const sideLevel = Option.getOrThrow(Cut.level(cut, listened.side!, at(1)))
      expect(sideLevel).toBeCloseTo(20 * Math.log10(0.5), 0)
      expect(Option.getOrThrow(Cut.level(cut, listened.centre!, at(2)))).toBeCloseTo(sideLevel, 0)
      // Silent before it, and as wide as it is in the middle of both ears.
      expect(Option.getOrThrow(Cut.level(cut, listened.centre!, at(0.2)))).toBe(-120)
      const slices = Option.getOrThrow(Cut.waveform(cut, listened.centre!, at(2), { over: "0.1 seconds", points: 4 }))
      for (const { min, max } of slices) {
        expect(min).toBeCloseTo(-0.5, 1)
        expect(max).toBeCloseTo(0.5, 1)
      }
      const before = Option.getOrThrow(Cut.waveform(cut, listened.centre!, at(0.2), { over: "0.1 seconds", points: 2 }))
      expect(before).toEqual([
        { min: 0, max: 0 },
        { min: 0, max: 0 },
      ])
    }),
  )

  it.effect("hears a group stop across a cut without muting the other group or losing a later loop", () =>
    Effect.gen(function* () {
      const bed = Mix.group("Bed", { role: "ambience" })
      const other = Mix.group("Other", { role: "ambience" })
      const wind = samples("wind", 2, (t) => 0.2 * Math.sin(2 * Math.PI * 300 * t))
      const layout = yield* Film.layout(
        Effect.gen(function* () {
          yield* Mix.listen(bed)
          yield* Mix.listen(other)
          yield* Sound.loop(wind, { through: bed, fadeOut: "1 second" })
          yield* Sound.play(wind, { through: other })
          yield* Film.shot(
            Floor,
            Effect.gen(function* () {
              yield* Effect.sleep("0.5 seconds")
              yield* Mix.stop(bed)
              yield* Effect.sleep("0.4 seconds")
            }),
            { key: "bite" },
          )
          yield* Film.shot(
            Floor,
            Effect.gen(function* () {
              yield* Effect.sleep("0.3 seconds")
              yield* Sound.loop(wind, { through: bed })
              yield* Effect.sleep("0.8 seconds")
            }),
            { key: "dusk" },
          )
        }),
      )
      const cut = Cut.fromLayout(layout, fps)
      const read = (index: number, t: number) =>
        Option.getOrThrow(Cut.level(cut, layout.timing.listenings[index]!.id, at(t)))
      expect(read(0, 0.4)).toBeCloseTo(read(1, 0.4), 4)
      expect(read(0, 0.7)).toBe(-120)
      expect(read(0, 1)).toBe(-120)
      expect(read(1, 1)).toBeGreaterThan(-30)
      expect(read(0, 1.5)).toBeCloseTo(read(1, 1.5), 4)
    }),
  )

  it.effect("isolates groups of one role and follows group and role changes before the master", () =>
    Effect.gen(function* () {
      const rave = Mix.group("Rave", { role: "music", gain: 0.5 })
      const room = Mix.group("Room", { role: "music", filters: [Mix.echo({ delay: "0.5 seconds", decay: 0.5 })] })
      const tone = samples("tone", 2, (t) => 0.25 * Math.sin(2 * Math.PI * 300 * t))
      const clap = samples("clap", 0.1, (t) => 0.5 * Math.sin(2 * Math.PI * 900 * t))
      const { cut, layout, listened } = yield* laid(
        Effect.gen(function* () {
          const dry = yield* Mix.listen(rave)
          const wet = yield* Mix.listen(room)
          const total = yield* Mix.listen("master")
          const band = yield* Mix.listen(rave, { hz: { from: 200, to: 400 } })
          yield* Sound.play(tone, { through: rave })
          yield* Sound.play(tone, { through: rave })
          yield* Sound.play(clap, { through: room })
          yield* Effect.sleep("0.75 seconds")
          yield* Mix.fadeScoped(rave, { to: 0.05 })
          yield* Effect.sleep("0.5 seconds")
          yield* Mix.fadeScoped("music", { to: 0.5 })
          yield* Effect.sleep("0.5 seconds")
          yield* Mix.fadeScoped("master", { to: 0 })
          yield* Effect.sleep("0.25 seconds")
          return { dry, wet, total, band, again: yield* Mix.listen(rave) }
        }),
      )
      expect(listened.dry).toBe(listened.again)
      expect(layout.timing.listenings.map(({ id, of }) => [id, of])).toEqual([
        ["group Rave", { _tag: "Group", name: "Rave" }],
        ["group Room", { _tag: "Group", name: "Room" }],
        ["master", "master"],
        ["group Rave 200–400 Hz", { _tag: "Group", name: "Rave" }],
      ])
      const read = (id: Mix.Listening, time: number) => Option.getOrThrow(Cut.level(cut, id, at(time)))
      expect(read(layout.timing.listenings[0]!.id, 0.3)).toBeCloseTo(-12, 0)
      expect(read(listened.wet!, 0.3)).toBe(-120)
      // The first echo is half as loud as the original, with the dry group playing under both.
      expect(read(listened.wet!, 0.05) - read(listened.wet!, 0.55)).toBeCloseTo(6, 0)
      expect(read(listened.dry!, 0.55)).toBeCloseTo(-12, 0)
      expect(read(listened.band!, 0.3) - read(listened.band!, 1)).toBeCloseTo(20, 0)
      expect(read(listened.dry!, 1)).toBeCloseTo(-32, 0)
      expect(read(listened.dry!, 1.8)).toBeCloseTo(-38, 0)
      expect(read(listened.total!, 1.8)).toBe(-120)
    }),
  )

  it.effect("warns for an unused group and checks its identity even when only listened to", () =>
    Effect.gen(function* () {
      const room = Mix.group("Room", { role: "music" })
      const { layout, listened } = yield* laid(
        Effect.gen(function* () {
          const empty = yield* Mix.listen(room)
          yield* Effect.sleep("1 second")
          return { empty }
        }),
      )
      expect(layout.timing.problems).toContainEqual({
        _tag: "ListensToUnusedStrip",
        id: listened.empty,
        target: { _tag: "Group", name: "Room" },
        inNest: false,
        at: Moment.zero,
      })
      const duplicate = yield* Effect.flip(
        laid(
          Effect.gen(function* () {
            yield* Mix.listen(room)
            yield* Sound.play(beat, { through: Mix.group("Room", { role: "music" }) })
            yield* Effect.sleep("1 second")
            return {}
          }),
        ),
      )
      expect(String(duplicate)).toContain('Two different groups are named "Room"')
    }),
  )

  it.effect("hears a role, one placement, or the mix, each apart", () =>
    Effect.gen(function* () {
      const tone = samples("tone", 1, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))
      const hit = samples("hit", 1, (t) => 0.5 * Math.sin(2 * Math.PI * 880 * t), "effects")
      const { cut, listened } = yield* laid(
        Effect.gen(function* () {
          const first = yield* Sound.play(tone)
          const once = yield* Mix.listen(first)
          const music = yield* Mix.listen("music")
          const effects = yield* Mix.listen("effects")
          const mix = yield* Mix.listen("master")
          yield* Film.until(first.end)
          yield* Sound.play(tone)
          yield* Effect.sleep("1 second")
          const struck = yield* Sound.play(hit)
          yield* Film.until(struck.end)
          return { once, music, effects, mix }
        }),
      )
      const read = (listening: Mix.Listening | undefined, second: number) =>
        Option.getOrThrow(Cut.level(cut, listening!, at(second)))
      // The first placement, then the second: one placement hears only the first.
      expect(read(listened.once, 0.5)).toBeGreaterThan(-10)
      expect(read(listened.once, 1.5)).toBe(-120)
      expect(read(listened.music, 1.5)).toBeGreaterThan(-10)
      expect(read(listened.music, 2.5)).toBe(-120)
      expect(read(listened.effects, 0.5)).toBe(-120)
      expect(read(listened.effects, 2.5)).toBeGreaterThan(-10)
      expect(read(listened.mix, 2.5)).toBeGreaterThan(-10)
      // Each listening is named for what it hears.
      expect([listened.once, listened.music, listened.effects, listened.mix]).toEqual([
        "tone #0",
        "music",
        "effects",
        "master",
      ])
    }),
  )

  it.effect("hears a role and a placement through the changes made to the role, as the mix does", () =>
    Effect.gen(function* () {
      const tone = samples("tone", 2, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))
      const { cut, listened } = yield* laid(
        Effect.gen(function* () {
          const played = yield* Sound.play(tone)
          const once = yield* Mix.listen(played)
          const music = yield* Mix.listen("music")
          yield* Effect.sleep("1 second")
          // The music turned down 20 dB from a second in.
          yield* Film.until(played.end).pipe(Mix.fade("music", { to: 0.1, over: "0 seconds" }))
          return { once, music }
        }),
      )
      const read = (listening: Mix.Listening | undefined, second: number) =>
        Option.getOrThrow(Cut.level(cut, listening!, at(second)))
      for (const listening of [listened.once, listened.music]) {
        expect(read(listening, 0.5) - read(listening, 1.5)).toBeCloseTo(20, 0)
      }
    }),
  )

  it.effect("reads nothing of a listening the cut doesn't have, or outside the film", () =>
    Effect.gen(function* () {
      const tone = samples("tone", 1, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))
      const { cut, layout, listened } = yield* laid(
        Effect.gen(function* () {
          const played = yield* Sound.play(tone)
          const music = yield* Mix.listen("music")
          yield* Film.until(played.end)
          return { music }
        }),
      )
      const music = listened.music!
      expect(Cut.level(Cut.fromTiming(layout.timing, fps), music, at(0.5))).toEqual(Option.none())
      expect(Cut.level(cut, Mix.Listening.make("dialogue"), at(0.5))).toEqual(Option.none())
      expect(Cut.level(cut, music, at(1))).toEqual(Option.none())
      expect(Cut.onset(cut, music, at(-0.5))).toEqual(Option.none())
      // Counts are rounded and held to their range, as `Array.makeBy` holds its length.
      expect(Option.map(Cut.spectrum(cut, music, at(0.5), { bands: 0 }), (bands) => bands.length)).toEqual(
        Option.some(1),
      )
      expect(Option.map(Cut.spectrum(cut, music, at(0.5), { bands: 99.4 }), (bands) => bands.length)).toEqual(
        Option.some(64),
      )
      expect(
        Option.map(Cut.waveform(cut, music, at(0.5), { over: "1 second", points: 2.6 }), (slices) => slices.length),
      ).toEqual(Option.some(3))
      expect(() => Cut.waveform(cut, music, at(0.5), { over: "0 seconds", points: 2 })).toThrow("above 0")
      // What's heard is checked where it's decoded: bytes that aren't what the film writes aren't a cut's.
      const heard = cut.heard?.[music]
      expect(heard).toBeDefined()
      const decode = Schema.decodeUnknownExit(Cut.Shape)
      expect(Exit.isSuccess(decode({ ...cut, heard: { [music]: { ...heard, spectrum: new Uint8Array(1) } } }))).toBe(
        false,
      )
      // A cut whose sound is shorter than its film reads none past it, not silence.
      const short = {
        ...cut,
        heard: {
          [music]: { ...heard!, levels: heard!.levels.subarray(0, 2), spectrum: heard!.spectrum.subarray(0, 128) },
        },
      }
      expect(Cut.level(short, music, at(0.5))).toEqual(Option.none())
      // Dual, as `Cut.beat` is.
      expect(Cut.level(music, at(0.5))(cut)).toEqual(Cut.level(cut, music, at(0.5)))
    }),
  )

  it.effect("refuses what it can't listen to, and a range that isn't one", () =>
    Effect.gen(function* () {
      const tone = samples("tone", 1, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))
      const refused = (listen: Effect.Effect<unknown, Film.InvalidValueError, Film.Timeline>) =>
        Effect.flip(Film.layout(Film.shot(Floor, Effect.andThen(listen, Effect.sleep("1 second")))))
      // @ts-expect-error the master has one name for changes and listening
      expect(String(yield* refused(Mix.listen("mix")))).toContain('"master"')
      const change = Effect.scoped(
        Effect.gen(function* () {
          const fade = yield* Mix.fadeScoped("music", { to: 0.5 })
          // @ts-expect-error the change itself is not a playing sound
          return yield* Mix.listen(fade)
        }),
      )
      expect(String(yield* refused(change))).toContain("which no play returned")
      const notPlayed = yield* refused(Effect.flatMap(Sound.play(tone), (played) => Mix.listen({ ...played })))
      expect(String(notPlayed)).toContain("returned: an object with start, end, at, stop")
      const reversed = yield* refused(
        Effect.flatMap(Sound.play(tone), (played) => Mix.listen(played, { hz: { from: 150, to: 30 } })),
      )
      expect(String(reversed)).toContain("isn't a range a film hears")
      const tooLow = yield* refused(
        Effect.flatMap(Sound.play(tone), (played) => played.onsets({ hz: { from: 5, to: 30 } })),
      )
      expect(String(tooLow)).toContain("isn't a range a film hears")
    }),
  )

  it.effect("hears a loop, and reads a level relative to its own range whatever its gain", () =>
    Effect.gen(function* () {
      // Half a second of a tone, half of silence, looped.
      const pulse = samples("pulse", 1, (t) => (t < 0.5 ? 0.5 * Math.sin(2 * Math.PI * 220 * t) : 0))
      const read = (gain: number) =>
        Effect.map(
          laid(
            Effect.gen(function* () {
              const looped = yield* Sound.loop(pulse, { gain })
              const heard = yield* Mix.listen(looped)
              yield* Effect.sleep("3 seconds")
              return { heard }
            }),
          ),
          ({ cut, listened }) => ({
            db: Cut.level(cut, listened.heard!, at(1.25)),
            relative: Cut.level(cut, listened.heard!, at(1.25), { relative: true }),
            gap: Cut.level(cut, listened.heard!, at(1.75), { relative: true }),
            bands: Cut.spectrum(cut, listened.heard!, at(1.25), { bands: 8, relative: true }),
          }),
        )
      const loud = yield* read(1)
      const quiet = yield* read(0.5)
      // In dBFS the gain moves it 6 dB; relative to its own range it doesn't move.
      expect(Option.getOrThrow(loud.db) - Option.getOrThrow(quiet.db)).toBeCloseTo(6, 0)
      expect(loud.relative).toEqual(Option.some(1))
      expect(quiet.relative).toEqual(Option.some(1))
      expect(loud.gap).toEqual(Option.some(0))
      // The band the tone is in is full, the rest below it, the same at either gain.
      const bands = Option.getOrThrow(loud.bands)
      expect(bands.filter((band) => band === 1)).toHaveLength(1)
      expect(bands.every((band) => band >= 0 && band <= 1)).toBe(true)
      const quieter = Option.getOrThrow(quiet.bands)
      // To the step of 0.6 dB the film keeps levels in.
      bands.forEach((band, index) => expect(quieter[index]).toBeCloseTo(band, 1))
    }),
  )

  it.effect("gives the last onset no next one, so the film's length doesn't stretch it", () =>
    Effect.gen(function* () {
      const tap = samples("tap", 0.2, (t) => 0.5 * noise(9)() * Math.exp(-t * 40))
      const lastWith = (tail: Duration.Input) =>
        Effect.map(
          laid(
            Effect.gen(function* () {
              yield* Effect.sleep("0.5 seconds")
              const played = yield* Sound.play(tap)
              const heard = yield* Mix.listen(played)
              yield* Effect.sleep(tail)
              return { heard }
            }),
          ),
          ({ cut, listened }) => Cut.onset(cut, listened.heard!, at(0.6)),
        )
      const short = yield* lastWith("0.5 seconds")
      expect(Option.map(short, (onset) => Math.abs(seconds(onset.from) - 0.5) < 0.011)).toEqual(Option.some(true))
      expect(Option.map(short, (onset) => onset.to)).toEqual(Option.some(undefined))
      expect(yield* lastWith("5 seconds")).toEqual(short)
    }),
  )

  it.effect("hears each placement of a nest apart, two at the same moment too", () =>
    Effect.gen(function* () {
      const tone = samples("tone", 1, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))
      const { cut, listened } = yield* laid(
        Effect.gen(function* () {
          const inside = yield* Film.nest(
            "inside",
            Film.shot(
              Floor,
              Effect.andThen(Sound.play(tone), (played) => Film.until(played.end)),
            ),
            { size: { width: 40, height: 20 } },
          )
          const loud = yield* Footage.play(inside)
          const muted = yield* Footage.play(inside, { gain: 0 })
          const heard = { loud: yield* Mix.listen(loud), muted: yield* Mix.listen(muted) }
          yield* Film.until(loud.end)
          return heard
        }),
      )
      expect([listened.loud, listened.muted]).toEqual(["inside #0", "inside #1"])
      expect(Option.map(Cut.level(cut, listened.loud!, at(0.5)), Math.round)).toEqual(Option.some(-6))
      expect(Cut.level(cut, listened.muted!, at(0.5))).toEqual(Option.some(-120))
    }).pipe(Effect.provide(services)),
  )

  it.effect("reads silence as nothing, a plateau as itself, and any span of a waveform at once", () =>
    Effect.gen(function* () {
      // A square wave at ±0.5, 10 ms a side, on effects: the music is silent.
      const square = samples("square", 1, (t) => (Math.floor(t * 100) % 2 === 0 ? 0.5 : -0.5), "effects")
      const { cut, listened } = yield* laid(
        Effect.gen(function* () {
          const played = yield* Sound.play(square)
          const music = yield* Mix.listen("music")
          const effects = yield* Mix.listen(played)
          yield* Film.until(played.end)
          return { music, effects }
        }),
      )
      const silent = Option.getOrThrow(Cut.spectrum(cut, listened.music!, at(0.5), { bands: 8, relative: true }))
      expect(silent).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
      expect(Cut.level(cut, listened.music!, at(0.5), { relative: true })).toEqual(Option.some(0))
      // The frame at 0.5 s ends at 0.5333 s, in the side from 0.53 s, the 54th, low: −0.5 to −0.5,
      // with no 0 it never reaches.
      const [slice] = Option.getOrThrow(Cut.waveform(cut, listened.effects!, at(0.5), { over: "2 millis", points: 1 }))
      expect(slice?.min).toBeCloseTo(-0.5, 1)
      expect(slice?.max).toBeCloseTo(-0.5, 1)
      // An `over` far longer than the film reads what's kept and the silence round it, at once.
      const started = performance.now()
      const [all] = Option.getOrThrow(
        Cut.waveform(cut, listened.effects!, at(0.5), { over: "1000000 seconds", points: 1 }),
      )
      expect(performance.now() - started).toBeLessThan(100)
      expect(all?.min).toBeCloseTo(-0.5, 1)
      expect(all?.max).toBeCloseTo(0.5, 1)
    }),
  )

  it.effect("keeps each thing listened to apart by what it is, however its id reads", () =>
    Effect.gen(function* () {
      class Low extends Speech.Voice<Low>()("film/Low") {}
      class Named extends Speech.Voice<Named>()("film/Low 30–150 Hz") {}
      const { listened } = yield* laid(
        Effect.gen(function* () {
          yield* Effect.sleep("1 second")
          const banded = yield* Mix.listen(Low, { hz: { from: 30, to: 150 } })
          const again = yield* Mix.listen(Low, { hz: { from: 30, to: 150 } })
          const alike = yield* Mix.listen(Named)
          return { banded, again, alike }
        }),
      )
      expect(listened.again).toBe(listened.banded)
      expect(listened.alike).not.toBe(listened.banded)
      expect(listened.alike).toBe("voice film/Low 30–150 Hz (2)")
    }),
  )

  it.effect("keeps a role's level summed past full scale, and a short frame's hit in its spectrum", () =>
    Effect.gen(function* () {
      // Four full-scale sines in phase: +12 dBFS before the limiter, as the role goes into the mix.
      const sine = samples("sine", 1, (t) => Math.sin(2 * Math.PI * 440 * t))
      const loud = yield* laid(
        Effect.gen(function* () {
          for (let copy = 0; copy < 4; copy++) yield* Sound.play(sine)
          const music = yield* Mix.listen("music")
          yield* Effect.sleep("1 second")
          return { music }
        }),
      )
      expect(Option.getOrThrow(Cut.level(loud.cut, loud.listened.music!, at(0.5)))).toBeCloseTo(12, 0)
      // At 10 fps a frame is 100 ms, 4800 samples: what its level and its bands' total read, in the
      // second frame, of a sound.
      const read = (name: string, at: (second: number) => number) =>
        Effect.gen(function* () {
          let listening = Mix.Listening.make("none")
          const layout = yield* Film.layout(
            Film.shot(
              Floor,
              Effect.gen(function* () {
                const played = yield* Sound.play(samples(name, 0.3, at))
                listening = yield* Mix.listen(played)
                yield* Film.until(played.end)
              }),
            ),
          )
          const cut = Cut.fromLayout(layout, Moment.FrameRate.make(10))
          const moment = Moment.makeUnsafe("0.1 seconds")
          const bands = Option.getOrThrow(Cut.spectrum(cut, listening, moment, { bands: 64 }))
          return {
            level: Option.getOrThrow(Cut.level(cut, listening, moment)),
            total: 10 * Math.log10(bands.reduce((sum, db) => sum + 10 ** (db / 10), 0)),
          }
        })
      // A steady sine: its bands add up to its level.
      const steady = yield* read("steady", (t) => 0.5 * Math.sin(2 * Math.PI * 1000 * t))
      expect(Math.abs(steady.total - steady.level)).toBeLessThan(0.7)
      // A 5 ms burst reads the same wherever it falls in the frame, near its start, middle or end.
      const totals = yield* Effect.forEach([680, 1480, 2400, 3900], (offset) =>
        Effect.map(
          read(`burst ${offset}`, (t) => {
            const age = t - (4800 + offset) / rate
            return age >= 0 && age < 0.005 ? 0.5 * Math.sin(2 * Math.PI * 1000 * age) : 0
          }),
          ({ total }) => total,
        ),
      )
      expect(Math.max(...totals) - Math.min(...totals)).toBeLessThan(1)
    }),
  )

  it.effect("hears a nest's own sound in the nest's time, and keeps the film's out of it", () =>
    Effect.gen(function* () {
      const tone = samples("tone", 1, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))
      const Meter = Video.view({
        name: "Meter",
        props: Schema.Struct({ heard: Schema.Array(Mix.Listening) }),
        reads: { time: Video.Time, cut: Cut.Cut },
        view: (h) => {
          const { heard } = h.props
          return h.group.children(
            heard.map((listening) =>
              h.label.children(
                Option.match(Cut.level(h.reads.cut, listening, h.reads.time.at), {
                  onNone: () => "none",
                  onSome: (db) => (db > -10 ? "loud" : "quiet"),
                }),
              ),
            ),
          )
        },
      })
      let ids: ReadonlyArray<string> = []
      const Screen = Video.view({
        name: "Screen",
        props: Schema.Struct({ clip: Footage.Clip }),
        reads: { time: Video.Time },
        view: (h) => {
          const { clip } = h.props
          return h.video.clip(clip, h.reads.time).geometry({ width: 40, height: 20 })
        },
      })
      const prepared = yield* Film.prepare(
        Film.make({
          video: { width: 40, height: 20, fps: 10 },
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              // The film's mix, its handle handed to the nest, which listens to its own mix too.
              const film = yield* Mix.listen("master")
              // Its tone half a second into its own time, played from a second into the film.
              const inside = yield* Film.nest(
                "inside",
                Film.shot(
                  Meter,
                  Effect.gen(function* () {
                    yield* Effect.sleep("0.5 seconds")
                    const played = yield* Sound.play(tone)
                    const heard = [yield* Mix.listen(played), yield* Mix.listen("master"), film]
                    ids = [film, ...heard]
                    yield* Film.until(played.end)
                    return { heard }
                  }),
                ),
                { size: { width: 40, height: 20 } },
              )
              yield* Film.shot(
                Screen,
                Effect.gen(function* () {
                  yield* Effect.sleep("1 second")
                  const clip = yield* Footage.play(inside)
                  yield* Film.until(clip.end)
                  return { clip }
                }),
              )
            }),
        }),
      )
      const texts = (node: Scene.Node): ReadonlyArray<string> =>
        node._tag === "Group" ? node.children.flatMap(texts) : node._tag === "Text" ? [node.text] : []
      const frame = (index: number) =>
        Effect.map(prepared.sceneAt(Film.FrameIndex.make(index)), ({ root }) => texts(root))
      // A second in, the nest is at its own 0: quiet until its tone, at 1.5 s of the film. The film's
      // mix, read in the nest's cut, is nothing there, though the nest's own mix has the same name.
      expect(ids).toEqual(["master", "inside: tone #0", "inside: master", "master"])
      expect(yield* frame(12)).toEqual(["quiet", "quiet", "none"])
      expect(yield* frame(18)).toEqual(["loud", "loud", "none"])
    }).pipe(Effect.provide(services)),
  )

  it.effect("gives a prepared film's views what it heard, in a still too", () =>
    Effect.gen(function* () {
      const band = Mix.group("Band", { role: "music" })
      const tone = samples("tone", 1, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))
      const Meter = Video.view({
        name: "Meter",
        props: Schema.Struct({ heard: Mix.Listening }),
        reads: { time: Video.Time, cut: Cut.Cut },
        view: (h) => {
          const { heard } = h.props
          return h.label.children(
            Option.match(Cut.level(h.reads.cut, heard, h.reads.time.at), {
              onNone: () => "none",
              onSome: (db) => `${Math.round(db)}`,
            }),
          )
        },
      })
      const prepared = yield* Film.prepare(
        Film.make({
          video: { width: 40, height: 20, fps: 10 },
          defaultFont,
          timeline: () =>
            Film.shot(
              Meter,
              Effect.gen(function* () {
                yield* Effect.sleep("0.5 seconds")
                const played = yield* Sound.play(tone, { through: band })
                const heard = yield* Mix.listen(band)
                yield* Film.until(played.end)
                return { heard }
              }),
            ),
        }),
      )
      const still = yield* Film.still(prepared, Meter, { at: "1 second" })
      expect(still.root._tag === "Group" ? still.root.children.length : 0).toBeGreaterThan(0)
      const text = JSON.stringify(still.root)
      expect(text).toContain('"text":"-6"')
      const early = yield* Film.still(prepared, Meter, { at: "0.2 seconds" })
      expect(JSON.stringify(early.root)).toContain('"text":"-120"')
      // `corte listen` says how loud it runs and where it starts, for a view's mapping to be chosen.
      const { listened } = yield* Movie.listen(prepared)
      expect(listened.map(({ id, onsets }) => ({ id, onsets }))).toEqual([{ id: "group Band", onsets: [5] }])
      const cut = Cut.fromLayout(prepared.layout, prepared.video.fps)
      expect(Option.getOrThrow(Cut.level(cut, listened[0]!.id, at(1)))).toBeCloseTo(-6, 0)
      expect(listened[0]?.quiet).toBeCloseTo(-6, 0)
      expect(listened[0]?.loud).toBeCloseTo(-6, 0)
      // A span lists its own onsets, and the range a view reads, which no span changes.
      const before = yield* Movie.listen(prepared, { span: { startFrame: 0, durationInFrames: 3 } })
      expect(before.listened).toEqual([{ ...listened[0], onsets: [] }])
    }).pipe(Effect.provide(services)),
  )
})

describe("Movie.listen of a nest", () => {
  it.effect("lists what the nest listens to once, and none of what its siblings do", () =>
    Effect.gen(function* () {
      const tone = samples("tone", 1, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))
      const listening = (name: string) =>
        Film.nest(
          name,
          Film.shot(
            Floor,
            Effect.gen(function* () {
              yield* Effect.sleep("0.2 seconds")
              yield* Mix.listen(yield* Sound.play(tone))
              yield* Effect.sleep("1 second")
            }),
          ),
          { size: { width: 20, height: 20 } },
        )
      const prepared = yield* Film.prepare(
        Film.make({
          video: { width: 40, height: 20, fps: 10 },
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const one = yield* listening("one")
              const two = yield* listening("two")
              yield* Film.shot(
                Floor,
                Effect.gen(function* () {
                  const first = yield* Footage.play(one)
                  yield* Footage.play(two)
                  yield* Film.until(first.end)
                }),
              )
            }),
        }),
      )
      const whole = yield* Movie.listen(prepared)
      expect(whole.listened.map(({ id, nest }) => [id, nest])).toEqual([
        ["one: tone #0", "one"],
        ["two: tone #0", "two"],
      ])
      const alone = yield* Film.nestOf(prepared, "one")
      for (const options of [{}, { span: { startFrame: 0, durationInFrames: 5 } }]) {
        const { listened } = yield* Movie.listen(alone, options)
        expect(listened.map(({ id, nest, onsets }) => [id, nest, onsets])).toEqual([["one: tone #0", undefined, [2]]])
      }
    }).pipe(Effect.provide(services)),
  )
})

describe("a nest's dialogue recording", () => {
  it.effect("is told silent from what its placement plays, within what's listened to", () =>
    Effect.gen(function* () {
      // Speech for a second, then a second of silence.
      const spoken = Sound.synth("spoken", {
        length: "2 seconds",
        role: "dialogue",
        render: (t) => (t < 1 ? 0.3 * Math.sin(2 * Math.PI * 220 * t) : 0),
      })
      const film = (from: "0 seconds" | "1 second") =>
        Film.prepare(
          Film.make({
            video: { width: 40, height: 20, fps: 10 },
            defaultFont,
            timeline: () =>
              Effect.gen(function* () {
                const said = yield* Film.nest(
                  "said",
                  Film.shot(Floor, Effect.andThen(Sound.play(spoken), Effect.sleep("2 seconds"))),
                  { size: { width: 20, height: 20 } },
                )
                yield* Film.shot(
                  Floor,
                  Effect.gen(function* () {
                    const clip = yield* Footage.play(said, { from })
                    yield* Film.until(clip.end)
                  }),
                )
              }),
          }),
        )
      const whole = yield* film("0 seconds")
      const layout = whole.layout ?? (yield* Effect.die("no layout"))
      expect(recordingsHeard(layout, whole.video.fps).map(({ name }) => name)).toEqual(["spoken"])
      // Its silent second alone, listened to.
      expect(recordingsHeard(layout, whole.video.fps, { start: 10, end: 20 })).toEqual([])
      // Placed from its silent second.
      const late = yield* film("1 second")
      expect(recordingsHeard(late.layout ?? (yield* Effect.die("no layout")), late.video.fps)).toEqual([])
    }).pipe(Effect.provide(services)),
  )
})

it.effect("hears the bass under the kick in isolation, keeping its key and excluding the key's sound", () =>
  Effect.gen(function* () {
    const Bass = Mix.group("Bass", { role: "music" })
    const Kick = Mix.group("Kick", { role: "music" })
    const { cut, listened, layout } = yield* laid(
      Effect.gen(function* () {
        const bass = yield* Mix.listen(Bass)
        const kick = yield* Mix.listen(Kick)
        yield* Sound.play(
          samples("bass", 3, (t) => 0.1 * Math.sin(2 * Math.PI * 100 * t)),
          { through: Bass },
        )
        yield* Sound.play(
          samples("kick", 3, (t) => 0.5 * Math.sin(2 * Math.PI * 60 * t)),
          { through: Kick },
        )
        yield* Effect.sleep("2 seconds").pipe(
          Mix.insert(
            Bass,
            Mix.compress({
              sidechain: Kick,
              threshold: -30,
              ratio: [
                ["start", 1],
                ["1 second", 5],
              ],
              knee: 0,
            }),
          ),
        )
        yield* Effect.sleep("1 second")
        return { bass, kick }
      }),
    )
    expect(layout.timing.changes).toMatchObject([
      { _tag: "Insert", target: { name: "Bass" }, filters: [{ _tag: "Sidechain", sidechain: { name: "Kick" } }] },
    ])
    const level = (id: Mix.Listening, t: number) => Option.getOrThrow(Cut.level(cut, id, at(t)))
    expect(level(listened.bass!, 1.5)).toBeLessThan(level(listened.bass!, 2.5) - 12)
    expect(level(listened.bass!, 1.5)).toBeLessThan(level(listened.bass!, 0.1) - 6)
    expect(level(listened.kick!, 1.5)).toBeCloseTo(level(listened.kick!, 2.5), 1)
  }),
)
