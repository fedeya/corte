import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Layer, Schema } from "effect"
import { Easing, Film, Footage, Moment, Sound, Speech, Video } from "corte-video"
import { soundtrack } from "../src/audio/placements.ts"
import { GainSchema, panRange, PanSchema, valueAt } from "../src/audio/level.ts"
import { mix } from "../src/audio/soundtrack.ts"
import { sampleRate } from "@corte/audio/Signal"
import { services } from "../../../tests/support.ts"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"

// Where a sound is placed in the mix, as a film says it: its pan, its gain and pan moving over time,
// its fades at its edges, the role it goes out as and how fast it plays; and a nest's clip, its own
// gain and pan after its sounds'.

const video = { width: 20, height: 20, fps: 10 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })

// A nest's clip, drawn.
const Show = Video.view({
  name: "Show",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { clip } = h.props
    return h.video.clip(clip, h.reads.time).geometry({ width: 20, height: 20 })
  },
})

// A steady sound, so what's heard at a moment is what the mix did to it there: a synth's samples go
// through a soft clipper, so 0.2 is heard as its tanh.
const level = Math.tanh(0.2)
const steady = (name: string, seconds = 2) =>
  Sound.synth(name, { length: `${seconds} seconds`, points: { hit: "1 second" }, render: () => 0.2 })
const short = (name: string, seconds: number) => Sound.synth(name, { length: `${seconds} seconds`, render: () => 0.2 })

/** The film's mix of what `program` plays in a two-second shot, and its left and right at a second. */
const heard = <E>(program: Effect.Effect<unknown, E, Film.Timeline>, seconds = 2) =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(
      Film.make({
        video,
        timeline: () => Film.shot(Black, Effect.andThen(program, Effect.sleep(`${seconds} seconds`))),
      }),
      undefined,
    )
    const layout = prepared.layout
    const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
    const at = (second: number) => {
      const index = Math.round(second * sampleRate)
      return [audio[0]?.[index] ?? 0, audio[1]?.[index] ?? 0] as const
    }
    return { at, timing: layout.timing }
  }).pipe(Effect.provide(services))

const middle = level * Math.SQRT1_2

describe("a sound's place in the mix", () => {
  it.effect("keeps the film length at different rates and stops mixing at the out point", () =>
    Effect.gen(function* () {
      for (const rate of [0.5, 2]) {
        const { at, timing } = yield* heard(
          Sound.play(steady("short"), {
            from: "0.5 seconds",
            length: "0.5 seconds",
            rate,
            pan: [
              ["start", -1],
              ["end", 1],
            ],
          }),
        )
        const sound = timing.sounds[0]
        expect(sound?.end).toEqual(Moment.makeUnsafe("0.5 seconds"))
        expect(at(0.25)[0]).toBeCloseTo(middle)
        expect(at(0.5)).toEqual([0, 0])
      }
    }),
  )

  it.effect(
    "pans one channel by the constant-power law: all of it in one ear at a side, as much in each in the middle",
    () =>
      Effect.gen(function* () {
        const left = yield* heard(Sound.play(steady("left"), { pan: -1 }))
        expect(left.at(0.5)[0]).toBeCloseTo(level, 6)
        expect(left.at(0.5)[1]).toBeCloseTo(0, 6)
        const centre = yield* heard(Sound.play(steady("centre")))
        expect(centre.at(0.5)[0]).toBeCloseTo(middle, 6)
        expect(centre.at(0.5)[1]).toBe(centre.at(0.5)[0])
        const halfway = yield* heard(Sound.play(steady("halfway"), { pan: 0.5 }))
        expect(halfway.at(0.5)[0]).toBeCloseTo(level * Math.cos((3 * Math.PI) / 8), 6)
        expect(halfway.at(0.5)[1]).toBeCloseTo(level * Math.sin((3 * Math.PI) / 8), 6)
      }),
  )

  it.effect("moves a pan along its points, counted from where the sound starts", () =>
    Effect.gen(function* () {
      const { at } = yield* heard(
        Effect.andThen(
          Effect.sleep("0.5 seconds"),
          Sound.play(steady("by"), {
            pan: [
              ["0 seconds", -1],
              ["1 second", 1],
            ],
          }),
        ),
      )
      // Half a second into the sound, the middle; a second in, the right, and held there.
      expect(at(1)[0]).toBeCloseTo(middle, 3)
      expect(at(1)[1]).toBeCloseTo(middle, 3)
      expect(at(1.6)[0]).toBeCloseTo(0, 6)
      expect(at(1.6)[1]).toBeCloseTo(level, 6)
    }),
  )

  it("reads envelope jumps and holds when samples are requested out of order", () => {
    const at = valueAt(
      [
        [Duration.seconds(0.5), -1],
        [Duration.seconds(1), 0, Easing.steps(2)],
        [Duration.seconds(1), 1],
        [Duration.seconds(2), 0],
      ],
      panRange,
      "linear",
    )
    expect([2.5, 0.1, 1, 0.74, 1.5, 0.75, 0.99, 2].map(at)).toEqual([0, -1, 1, -1, 0.5, -0.5, -0.5, 0])
  })

  it.effect("moves a gain in decibels, so halfway from 1 to 0.01 is 0.1", () =>
    Effect.gen(function* () {
      const { at } = yield* heard(
        Sound.play(steady("down"), {
          gain: [
            ["0 seconds", 1],
            ["1 second", 0.01],
          ],
        }),
      )
      expect(at(0.5)[0]).toBeCloseTo(middle * 0.1, 5)
      expect(at(1.5)[0]).toBeCloseTo(middle * 0.01, 6)
    }),
  )

  it.effect("keeps samples finite when a gain envelope overshoots the mixer's headroom", () =>
    Effect.gen(function* () {
      const sound = Sound.synth("rest", { length: "2 seconds", render: (age) => (age > 0.92 && age < 1.08 ? 0 : 0.2) })
      const easing = Easing.piecewise([
        [0, 0],
        [0.5, 120],
        [1, 1],
      ])
      const { at } = yield* heard(
        Sound.play(sound, {
          gain: [
            ["start", 0],
            ["end", 1, easing],
          ],
        }),
      )
      expect(at(1)).toEqual([0, 0])
      expect(at(0.9)[0]).toBeGreaterThan(0)
      expect(at(0.9)[0]).toBeLessThanOrEqual(1)
    }),
  )

  it.effect("fades in from silence and out to it in decibels, eased as it says", () =>
    Effect.gen(function* () {
      const { at } = yield* heard(Sound.play(short("edges", 1), { fadeIn: "0.5 seconds", fadeOut: "0.5 seconds" }))
      expect(at(0)[0]).toBe(0)
      // A quarter of a second into the fade in, halfway from -60 dB: -30 dB.
      expect(at(0.25)[0]).toBeCloseTo(middle * 10 ** (-30 / 20), 6)
      expect(at(0.5)[0]).toBeCloseTo(middle, 6)
      expect(at(0.75)[0]).toBeCloseTo(middle * 10 ** (-30 / 20), 6)
      const easing = Easing.piecewise([
        [0, 0],
        [0.5, 0.75],
        [1, 1],
      ])
      const fade = { over: "0.5 seconds", easing } as const
      const eased = yield* heard(Sound.play(short("eased", 1), { fadeIn: fade, fadeOut: fade }))
      expect(eased.at(0.25)[0]).toBeCloseTo(middle * 10 ** (-15 / 20), 6)
      expect(eased.at(0.75)[0]).toBeCloseTo(middle * 10 ** (-45 / 20), 6)
    }),
  )

  it.effect("rings past a stop for as long as its fade out, from where it's stopped", () =>
    Effect.gen(function* () {
      const { at, timing } = yield* heard(
        Effect.gen(function* () {
          const track = yield* Sound.play(steady("cut"), { fadeOut: "0.4 seconds" })
          yield* Effect.sleep("0.5 seconds")
          yield* track.stop
        }),
      )
      // It ends at the stop, and its fade rings on past it.
      expect(Moment.toSeconds(timing.sounds[0]?.end ?? Moment.zero)).toBe(0.5)
      expect(at(0.45)[0]).toBeCloseTo(middle, 6)
      expect(at(0.7)[0]).toBeCloseTo(middle * 10 ** (-30 / 20), 6)
      expect(at(0.95)[0]).toBe(0)
    }),
  )

  it.effect("plays nothing when stopped before it starts, whatever its fade out", () =>
    Effect.gen(function* () {
      const { at, timing } = yield* heard(
        Effect.gen(function* () {
          const track = yield* Sound.play(steady("later"), { offset: "1 second", fadeOut: "0.4 seconds" })
          yield* track.stop
        }),
      )
      expect(timing.sounds[0]?.ringsTo).toBeUndefined()
      for (const second of [1, 1.2, 1.39]) expect(at(second)).toEqual([0, 0])
    }),
  )

  it.effect("fades a loop out where its Scope closes, ringing past it", () =>
    Effect.gen(function* () {
      const { at } = yield* heard(
        Effect.scoped(
          Effect.andThen(Sound.loop(short("bed", 0.3), { fadeOut: "0.5 seconds" }), Effect.sleep("1 second")),
        ),
      )
      expect(at(0.9)[0]).toBeCloseTo(middle, 6)
      expect(at(1.25)[0]).toBeCloseTo(middle * 10 ** (-30 / 20), 6)
      expect(at(1.6)[0]).toBe(0)
    }),
  )

  it.effect("plays at a rate, its points and trim in its own time and its end in the film's", () =>
    Effect.gen(function* () {
      const { timing } = yield* heard(
        Effect.gen(function* () {
          const track = yield* Sound.play(steady("fast"), { rate: 2, from: "0.5 seconds" })
          expect(Moment.toSeconds(track.at("hit"))).toBe(0.25)
          expect(Moment.toSeconds(track.end)).toBe(0.75)
        }),
      )
      expect(timing.sounds[0]).toMatchObject({ rate: 2, from: Duration.seconds(0.5) })
    }),
  )

  it.effect("puts a point on one of the sound's own by name, where it plays at its rate and trim", () =>
    Effect.gen(function* () {
      // Its hit, a second in, trimmed by half a second and played twice as fast: a quarter second in.
      const { at, timing } = yield* heard(
        Sound.play(steady("fast"), {
          rate: 2,
          from: "0.5 seconds",
          pan: [
            ["start", -1],
            ["hit", 1],
          ],
        }),
      )
      const pan = timing.sounds[0]?.pan
      expect(typeof pan === "number" ? pan : pan?.map(([time, value]) => [Duration.toSeconds(time), value])).toEqual([
        [0, -1],
        [0.25, 1],
      ])
      expect(at(0.5)[0]).toBeCloseTo(0, 6)
      expect(at(0.5)[1]).toBeCloseTo(level, 6)
      // Its end follows its length: a longer sound's end is later.
      const long = yield* heard(
        Sound.play(steady("long", 3), {
          gain: [
            ["start", 1],
            ["end", 0.5],
          ],
        }),
        3,
      )
      const gain = long.timing.sounds[0]?.gain
      expect(typeof gain === "number" ? gain : gain?.map(([time]) => Duration.toSeconds(time))).toEqual([0, 3])
    }),
  )

  it.effect("fades out by the film's end a loop that plays to it", () =>
    Effect.gen(function* () {
      // The shot, and the film, end two seconds in, where the loop's Scope closes.
      const { at } = yield* heard(
        Effect.scoped(
          Effect.andThen(Sound.loop(short("bed", 0.3), { fadeOut: "1 second" }), Effect.sleep("2 seconds")),
        ),
        0,
      )
      expect(at(0.9)[0]).toBeCloseTo(middle, 6)
      expect(at(1.5)[0]).toBeCloseTo(middle * 10 ** (-30 / 20), 6)
    }),
  )

  it.effect("loops at a rate", () =>
    Effect.gen(function* () {
      const { timing } = yield* heard(Effect.scoped(Sound.loop(short("bed", 0.3), { rate: 2 })))
      expect(timing.sounds[0]).toMatchObject({ loop: true, rate: 2 })
    }),
  )

  it("keeps in the timing a gain from 0 up and a pan from -1 to 1, their points in order", () => {
    expect(Schema.is(GainSchema)(-1)).toBe(false)
    expect(Schema.is(PanSchema)(1.5)).toBe(false)
    expect(
      Schema.is(GainSchema)([
        [Duration.seconds(1), 1],
        [Duration.seconds(0.5), 0],
      ]),
    ).toBe(false)
    expect(
      Schema.is(PanSchema)([
        [Duration.zero, -1],
        [Duration.seconds(1), 1, Easing.easeIn],
      ]),
    ).toBe(true)
  })

  it("takes a Duration in words, not a bare number, and eases the way to a point, not to the first", () => {
    const options: ReadonlyArray<Sound.PlayOptions<"hit">> = [
      // @ts-expect-error: a bare number is milliseconds
      { pan: [[0, -1]] },
      // @ts-expect-error: a bare number is milliseconds
      { fadeIn: 2 },
      // @ts-expect-error: nothing comes before the first point to ease from
      { gain: [["start", 0, Easing.easeIn]] },
      {
        pan: [
          ["start", -1],
          ["1 second", 1, Easing.easeOut],
        ],
        fadeOut: { over: "0.5 seconds", easing: Easing.easeIn },
      },
    ]
    expect(options).toHaveLength(4)
  })

  it.effect("goes out as the role it's given, over its own", () =>
    Effect.gen(function* () {
      const { timing } = yield* heard(Sound.play(steady("sting"), { role: "music" }))
      expect(timing.sounds[0]?.role).toBe("music")
    }),
  )

  it.effect.each<{ readonly options: Sound.PlayOptions<"hit">; readonly detail: string }>([
    {
      options: { to: "0.5 seconds", sync: "hit" },
      detail: '"bad" plays on "hit", 1s into it, outside the selected range from 0 to 500ms',
    },
    {
      options: { to: "0.5 seconds", gain: [["hit", 1]] },
      detail: '"bad" plays at a gain with a point at "hit", 1s into it, outside the selected range from 0 to 500ms',
    },
    {
      options: { from: "1 second", length: "1 second", rate: 2 },
      detail:
        '"bad" plays for 1 second at a rate of 2 from 1s: that\'s 2s of it, past its end, 2s. Play it for 500ms at most, or from earlier',
    },
    { options: { pan: 1.5 }, detail: '"bad" plays at a pan of 1.5: a pan is from -1, left, to 1, right' },
    {
      options: {
        gain: [
          ["1 second", 1],
          ["0.5 seconds", 0],
        ] as const,
      },
      detail: '"bad" plays at a gain with a point at 500ms after one at 1s: points go in order',
    },
    {
      options: { gain: [["0 seconds", -1]] as const },
      detail: '"bad" plays at a gain with a point of -1: a gain is a number from 0 up',
    },
    {
      options: { fadeIn: Duration.infinity },
      detail: '"bad" plays with a fade in over Infinity: a fade takes a finite Duration from 0 up, as "1 second"',
    },
    {
      options: { from: "1.5 seconds", pan: [["hit", 1]] },
      detail: '"bad" plays at a pan with a point at "hit", 1s into it, outside the selected range from 1s 500ms to 2s',
    },
    {
      options: {
        pan: [
          ["end", -1],
          ["hit", 1],
        ],
      },
      detail: '"bad" plays at a pan with a point at "hit" (1s) after one at "end" (2s): points go in order',
    },
    {
      // @ts-expect-error: "peek" isn't one of its points
      options: { pan: [["peek", 1]] },
      detail:
        '"bad" plays at a pan with a point at "peek": a point\'s time is a Duration from 0 up, as "1 second", or a point by name: "start", "end", "hit"',
    },
  ])("refuses $detail", ({ options, detail }) =>
    Effect.gen(function* () {
      const recorded = yield* Effect.flip(
        Film.layout(Film.shot(Black, Sound.play(steady("bad"), options))).pipe(Effect.provide(services)),
      )
      expect(recorded.reason).toMatchObject({ _tag: "InvalidValueError", detail })
    }),
  )
})

class Caller extends Speech.Voice<Caller>()("film/Caller") {}

// A voice whose every take is a second of a steady 0.25 in both channels, at 24 kHz.
const steadyVoice: Speech.Voice.Implementation = {
  speak: (lines) =>
    Effect.sync(() =>
      lines.map(() => {
        const take = stereoPcm16(24_000, 24_000)
        for (let index = 0; index < 24_000; index++) take.write(index, 8192, 8192)
        return take.bytes
      }),
    ),
}

// A voice whose every take is two seconds of silence, longer than any guess of a short line.
const longVoice: Speech.Voice.Implementation = {
  speak: (lines) => Effect.sync(() => lines.map(() => stereoPcm16(24_000, 48_000).bytes)),
}

describe("a line's place in the mix", () => {
  it.effect("pans a line and fades it in, as a sound", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          timeline: () => Film.shot(Black, Caller.say("Are you there?", { pan: 1, fadeIn: "0.5 seconds" })),
        }).pipe(Film.provide(Caller.toLayer(steadyVoice))),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      const at = (second: number) => [audio[0]?.[second * sampleRate] ?? 0, audio[1]?.[second * sampleRate] ?? 0]
      // A take is heard as one channel, 3 dB down in the middle: panned right, all of it in the right.
      expect(at(0.75)[0]).toBeCloseTo(0, 6)
      expect(at(0.75)[1]).toBeCloseTo(8192 / 32_767, 3)
      expect(at(0.25)[1]).toBeCloseTo((8192 / 32_767) * 10 ** (-30 / 20), 3)
    }),
  )

  it.effect("checks a line's points against its take, not the guess before it", () =>
    Effect.gen(function* () {
      // Guessed shorter than a second, "Hi" is said over two: its end comes after its point at 1 s.
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Caller.say("Hi", {
            gain: [
              ["0 seconds", 0],
              ["1 second", 1],
              ["end", 0],
            ],
          }),
        ),
      ).pipe(Effect.provide(Layer.merge(Caller.toLayer(longVoice), services)))
      const gain = layout.timing.lines[0]?.gain
      expect(typeof gain === "number" ? gain : gain?.map(([time]) => Duration.toSeconds(time))).toEqual([0, 1, 2])
    }),
  )

  it.effect("puts a point at a line's end, which follows its take", () =>
    Effect.gen(function* () {
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Caller.say("Are you there?", {
            pan: [
              ["start", -1],
              ["end", 1],
            ],
          }),
        ),
      ).pipe(Effect.provide(Layer.merge(Caller.toLayer(steadyVoice), services)))
      const pan = layout.timing.lines[0]?.pan
      // Its take lasts a second.
      expect(typeof pan === "number" ? pan : pan?.map(([time]) => Duration.toSeconds(time))).toEqual([0, 1])
    }),
  )
})

describe("a nest's clip in the mix", () => {
  it.effect("turns and pans what the nest plays after its own place, its gain moving from the clip's start", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const bed = yield* Film.nest(
                "bed",
                Film.shot(Black, Effect.andThen(Sound.play(steady("hum"), { gain: 0.5 }), Effect.sleep("2 seconds"))),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Show,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(bed, {
                    pan: -1,
                    gain: [
                      ["0 seconds", 1],
                      ["1 second", 0.1],
                    ],
                  })
                  yield* Film.until(clip.end)
                  return { clip }
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      const at = (second: number) => [audio[0]?.[second * sampleRate] ?? 0, audio[1]?.[second * sampleRate] ?? 0]
      // Its own half, one channel in the middle of the nest's mix, which is two, as a film's is; then
      // the clip's pan all the way left, by the law for two, the right folded into the left; and the
      // clip's gain falling 20 dB over its first second.
      for (const second of [0.1, 0.5]) {
        expect(at(second)[0]).toBeCloseTo(level * Math.SQRT2 * 0.5 * 10 ** ((-20 * second) / 20), 6)
        expect(at(second)[1]).toBeCloseTo(0, 6)
      }
      expect(layout.timing.nests).toHaveLength(1)
      expect(layout.timing.sounds).toHaveLength(0)
    }),
  )

  // A nest of one two-second shot, played by `clip` in the film: its sounds and lines mixed.
  const nested = <E>(inside: Effect.Effect<unknown, E, Film.Timeline>, clip: Footage.NestPlayOptions) =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const bed = yield* Film.nest("bed", Film.shot(Black, Effect.andThen(inside, Effect.sleep("2 seconds"))), {
                size: { width: 20, height: 20 },
              })
              yield* Film.shot(
                Show,
                Effect.gen(function* () {
                  const played = yield* Footage.play(bed, clip)
                  yield* Film.until(played.end)
                  return { clip: played }
                }),
              )
              // The film goes on past the clip, so its end ends no fade.
              yield* Film.shot(Black, Effect.sleep("1 second"))
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      return (second: number) => [
        audio[0]?.[Math.round(second * sampleRate)] ?? 0,
        audio[1]?.[Math.round(second * sampleRate)] ?? 0,
      ]
    })

  it.effect("keeps a sound's fade out where the nest has it when its clip cuts the nest sooner", () =>
    Effect.gen(function* () {
      // A two-second sound fading out over its last half second, of which the clip plays the first.
      const at = yield* nested(Sound.play(steady("hum"), { fadeOut: "0.5 seconds" }), { to: "1 second" })
      for (const second of [0.6, 0.9]) expect(at(second)[0]).toBeCloseTo(middle, 6)
    }),
  )

  it.effect("plays a sound's ring past a stop when its clip starts in it", () =>
    Effect.gen(function* () {
      // Stopped half a second in, ringing to a second; the clip plays from 0.75 s.
      const at = yield* nested(
        Effect.gen(function* () {
          const track = yield* Sound.play(steady("hum"), { fadeOut: "0.5 seconds" })
          yield* Effect.sleep("0.5 seconds")
          yield* track.stop
        }),
        { from: "0.75 seconds" },
      )
      // Halfway through its fade, 30 dB down (just past the 4 ms cut-in ramp at 0.005 s,
      // which is 0.755 s into the nest -> 51% through the 0.5 s -60 dB fade), and silent past it.
      expect(at(0.0)[0]).toBe(0)
      expect(at(0.005)[0]).toBeCloseTo(middle * 10 ** ((-60 * (0.255 / 0.5)) / 20), 4)
      expect(at(0.3)[0]).toBe(0)
    }),
  )

  it.effect("fades a clip of a nest inside another by that one's end, wherever the film plays it", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest(
                "inner",
                Film.shot(Black, Effect.andThen(Sound.play(steady("hum")), Effect.sleep("2 seconds"))),
                { size: { width: 20, height: 20 } },
              )
              // A second long: the inner clip, two, is cut at its end, and fades out by it.
              const outer = yield* Film.nest(
                "outer",
                Film.shot(
                  Show,
                  Effect.gen(function* () {
                    const clip = yield* Footage.play(inner, { fadeOut: "1 second" })
                    yield* Effect.sleep("1 second")
                    return { clip }
                  }),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Show,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(outer)
                  yield* Film.until(clip.end)
                  return { clip }
                }),
              )
              yield* Film.shot(Black, Effect.sleep("1 second"))
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      // Halfway through its fade, 30 dB down, as in the nest alone.
      expect(audio[0]?.[Math.round(0.5 * sampleRate)]).toBeCloseTo(middle * 10 ** (-30 / 20), 6)
    }),
  )

  it.effect("puts a point at a clip's end", () =>
    Effect.gen(function* () {
      // A clip of the first second of the nest, its pan from the left at its start to the right at
      // its end: the middle halfway.
      const at = yield* nested(Sound.play(steady("hum")), {
        to: "1 second",
        pan: [
          ["start", -1],
          ["end", 1],
        ],
      })
      expect(at(0.5)[0]).toBeCloseTo(at(0.5)[1] ?? 0, 6)
    }),
  )

  it.effect("pans the nest's mix the same through its clip whether a sound's pan is a number or still points", () =>
    Effect.gen(function* () {
      const still = yield* nested(Sound.play(steady("hum"), { pan: [["0 seconds", 0]] }), { pan: -1 })
      const number = yield* nested(Sound.play(steady("hum"), { pan: 0 }), { pan: -1 })
      expect(still(0.5)[0]).toBeCloseTo(number(0.5)[0] ?? 0, 9)
      // The nest's mix is two channels, the sound in the middle of it: all the way left, the right
      // folded into the left.
      expect(number(0.5)[0]).toBeCloseTo(level * Math.SQRT2, 6)
    }),
  )
})
