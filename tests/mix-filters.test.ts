import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { Easing, Composition, Film, Footage, Mix, Moment, Sound, Speech, Video } from "corte-video"
import { chorus, phaser } from "../packages/core/src/internal/dsp/modulation.ts"
import { gate, loudness } from "../packages/core/src/internal/dsp/dynamics.ts"
import { echo, lowpass, shelf, width, crush } from "../packages/core/src/internal/dsp/filters.ts"
import { pitch } from "../packages/core/src/internal/dsp/pitch.ts"
import { soundtrack } from "../packages/core/src/internal/film-sound.ts"
import type { Kept } from "../packages/core/src/internal/mix-filter.ts"
import { integrated, kWeighted, truePeak } from "../packages/core/src/internal/loudness.ts"
import { mix, sampleRate } from "../packages/core/src/render/soundtrack.ts"
import { stereoPcm16 } from "./fixtures/wav.ts"
import { services } from "./support.ts"

// What a sound goes through before it's mixed: the filters new to the mix, each by what it does to a
// sine or a steady level, and every filter's knobs moving along points, as a gain does, their points
// at the sound's own by name.

const video = { width: 20, height: 20, fps: 10 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })

const Show = Video.view({
  name: "Show",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { clip } = h.props
    return h.video.clip(clip, h.reads.time).geometry({ width: 20, height: 20 })
  },
})

/** `seconds` of a sine at `frequency`, `amplitude` at its peak, in one channel. */
const sine = (frequency: number, seconds = 1, amplitude = 0.5) =>
  Float32Array.from(
    { length: Math.round(seconds * sampleRate) },
    (_, index) => amplitude * Math.sin((2 * Math.PI * frequency * index) / sampleRate),
  )

/** The level of `samples` from `from` to `to` seconds, as the root of their mean square. */
const rms = (samples: Float32Array | undefined, from = 0.25, to = 0.75) => {
  const [start, end] = [Math.round(from * sampleRate), Math.round(to * sampleRate)]
  let sum = 0
  for (let index = start; index < end; index++) sum += (samples?.[index] ?? 0) ** 2
  return Math.sqrt(sum / (end - start))
}

const decibels = (ratio: number) => 20 * Math.log10(ratio)

/** How many times `samples` crosses zero upward each second, from `from` to `to` seconds: a sine's frequency. */
const frequencyOf = (samples: Float32Array | undefined, from: number, to: number) => {
  let crossings = 0
  for (let index = Math.round(from * sampleRate) + 1; index < Math.round(to * sampleRate); index++) {
    if ((samples?.[index - 1] ?? 0) < 0 && (samples?.[index] ?? 0) >= 0) crossings++
  }
  return crossings / (to - from)
}

describe("the filters new to the mix", () => {
  it("raise or lower what's below or above a shelf's frequency, and leave the other side", () => {
    const low = (frequency: number) =>
      decibels(
        rms(shelf([sine(frequency)], sampleRate, { frequency: 200, gain: 12, high: false })[0]) / rms(sine(frequency)),
      )
    expect(low(40)).toBeCloseTo(12, 0)
    expect(low(5000)).toBeCloseTo(0, 1)
    const high = (frequency: number) =>
      decibels(
        rms(shelf([sine(frequency)], sampleRate, { frequency: 4000, gain: -12, high: true })[0]) / rms(sine(frequency)),
      )
    expect(high(15_000)).toBeCloseTo(-12, 0)
    expect(high(100)).toBeCloseTo(0, 1)
  })

  it("cancels a phaser's notch, and lets what's far from it through", () => {
    // At a depth of 0, its allpasses stay at 1 kHz, where six of them turn a sine half a cycle.
    const through = (frequency: number) =>
      decibels(rms(phaser([sine(frequency)], sampleRate, { depth: 0, frequency: 0.5 })[0]) / rms(sine(frequency)))
    expect(through(1000)).toBeLessThan(-40)
    expect(through(60)).toBeGreaterThan(-1)
  })

  it("gates what's quieter than its threshold, after its release, and lets what's louder through", () => {
    const quiet = gate([sine(220, 1, 0.01)], sampleRate, { threshold: -30, release: 0.05 })[0]
    expect(rms(quiet)).toBe(0)
    const loud = gate([sine(220, 1, 0.1)], sampleRate, { threshold: -30, release: 0.05 })[0]
    expect(rms(loud)).toBeCloseTo(rms(sine(220, 1, 0.1)), 6)
  })

  it("holds a sound's peaks, between samples too, under a limit's ceiling", () => {
    const loud = sine(997, 1, 1)
    expect(Mix.limit(-12)).toEqual({ _tag: "Limit", ceiling: -12 })
    const heard = mixed([loud], [{ _tag: "Limit", ceiling: -12 }])
    expect(truePeak(heard)).toBeLessThanOrEqual(-12 + 0.05)
    expect(truePeak(heard)).toBeGreaterThan(-13)
  })

  it("brings a sound to a loudness, measured as BS.1770 measures it", () => {
    const quiet = sine(1000, 2, 0.05)
    expect(Mix.loudness(-20)).toEqual({ _tag: "Loudness", lufs: -20 })
    const heard = mixed([quiet], [{ _tag: "Loudness", lufs: -20 }])
    expect(integrated(heard.map(kWeighted))).toBeCloseTo(-20, 1)
    // Silence stays silent.
    expect(loudness([new Float32Array(sampleRate)], -20)[0]?.every((sample) => sample === 0)).toBe(true)
  })

  it("narrows two channels to one at a width of 0 and widens their sides at 2", () => {
    const [left, right] = [sine(300), sine(300, 1, 0.1)]
    const [narrowLeft, narrowRight] = width([left, right], 0)
    expect(narrowLeft).toEqual(narrowRight)
    const [wideLeft, wideRight] = width([left, right], 2)
    const index = 1000
    const [middle, side] = [
      ((left[index] ?? 0) + (right[index] ?? 0)) / 2,
      ((left[index] ?? 0) - (right[index] ?? 0)) / 2,
    ]
    expect(wideLeft?.[index]).toBeCloseTo(middle + 2 * side, 6)
    expect(wideRight?.[index]).toBeCloseTo(middle - 2 * side, 6)
    // One channel has no width to change.
    expect(width([left], 2)).toEqual([left])
  })

  it("makes two channels of one with a chorus, its copies swaying apart", () => {
    const [left, right] = chorus([sine(440)], sampleRate, { depth: 1, frequency: 0.8, wet: 0.5 })
    expect(left).toBeDefined()
    expect(right).toBeDefined()
    expect(rms(left)).toBeGreaterThan(0.1)
    expect(left).not.toEqual(right)
  })

  it("throws an echo's repeats left and right in turn with its spread, the first to the left", () => {
    const click = new Float32Array(sampleRate)
    click[0] = 1
    const [left, right] = echo([click], sampleRate, { delay: 0.1, decay: 0.5, repeats: 4, level: 0.9, spread: 1 })
    const step = 0.1 * sampleRate
    // The sound itself in the middle, as much in each ear; then left, right, left.
    expect(left?.[0]).toBeCloseTo(right?.[0] ?? 0, 9)
    expect(left?.[step]).toBeCloseTo(0.9 * 0.5 * Math.SQRT2, 6)
    expect(right?.[step]).toBeCloseTo(0, 6)
    expect(left?.[2 * step]).toBeCloseTo(0, 6)
    expect(right?.[2 * step]).toBeCloseTo(0.9 * 0.25 * Math.SQRT2, 6)
    // With no spread and all wet, the echo it always was.
    const [plain] = echo([click], sampleRate, { delay: 0.1, decay: 0.5, repeats: 4, level: 0.9 })
    expect(plain?.[step]).toBeCloseTo(0.45, 6)
  })
})

/** `channels` through `filters`, as the timing keeps them, in the mix of a film as long as they are. */
const mixed = (channels: ReadonlyArray<Float32Array>, filters: ReadonlyArray<Kept>) => {
  const length = channels[0]?.length ?? 0
  const [left = new Float32Array(0), right = left] = mix({
    clips: [{ channels, sampleRate, name: "sine", startFrame: 0, role: "effects", gain: 1, filters }],
    video: {
      width: 20,
      height: 20,
      fps: Moment.FrameRate.make(10),
      durationInFrames: Math.ceil((length / sampleRate) * 10),
    },
  })
  return [left, right]
}

describe("a filter's knobs moving", () => {
  it("sweeps a lowpass's frequency along its points, a frequency moving by octaves", () => {
    // From 400 Hz to 12 kHz over a second: a 5 kHz sine is cut early on and through by the end.
    const swept = lowpass([sine(5000, 1)], sampleRate, (index) => 400 * 30 ** (index / sampleRate))
    expect(decibels(rms(swept[0], 0.05, 0.15) / rms(sine(5000)))).toBeLessThan(-20)
    expect(decibels(rms(swept[0], 0.9, 1) / rms(sine(5000)))).toBeGreaterThan(-1)
  })

  it("steps a crush's bits from one whole number to the next", () => {
    const ramp = Float32Array.from({ length: 100 }, (_, index) => index / 100)
    const [stepped] = crush([ramp], { bits: (index) => (index < 50 ? 2 : 3.4), hold: 1 })
    expect(new Set(stepped?.slice(0, 50)).size).toBeLessThanOrEqual(3)
    // 3.4 bits are 3: steps of a quarter.
    expect([...(stepped?.slice(50) ?? [])].every((sample) => (sample * 4) % 1 === 0)).toBe(true)
  })

  it("slides a pitch along its points and keeps the sound as long", () => {
    const sound = sine(440, 2)
    const [slid] = pitch([sound], (index) => (index < sampleRate ? 0 : 12), sampleRate)
    expect(slid?.length).toBe(sound.length)
    expect(frequencyOf(slid, 0.2, 0.8)).toBeCloseTo(440, -1)
    expect(frequencyOf(slid, 1.2, 1.8)).toBeCloseTo(880, -1)
  })

  it.effect("moves a knob in the film from where the sound starts, its points at the sound's own", () =>
    Effect.gen(function* () {
      // A tremolo once a second, deepening from none at its start to all of it at its hit, a second in.
      const steady = Sound.synth("steady", { length: "2 seconds", points: { hit: "1 second" }, render: () => 0.2 })
      const at = yield* heard(
        Effect.andThen(
          Effect.sleep("0.5 seconds"),
          Sound.play(steady, {
            filters: [
              Mix.tremolo({
                frequency: 1,
                depth: [
                  ["start", 0],
                  ["hit", 1],
                ],
              }),
            ],
          }),
        ),
        3,
      )
      // Half a second in, at the dip of its cycle, half deep: half as loud.
      const middle = Math.tanh(0.2) * Math.SQRT1_2
      expect(at(1)[0]).toBeCloseTo(middle * 0.5, 4)
      expect(at(0.5)[0]).toBeCloseTo(middle, 6)
    }),
  )

  it.effect("keeps a filter's points at the times of the names it gives them", () =>
    Effect.gen(function* () {
      const steady = Sound.synth("named", { length: "2 seconds", points: { hit: "1 second" }, render: () => 0.2 })
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Effect.andThen(
            Sound.play(steady, {
              rate: 2,
              filters: [
                Mix.lowpass([
                  ["start", 400],
                  ["hit", 8000, Easing.easeIn],
                ]),
              ],
            }),
            Effect.sleep("1 second"),
          ),
        ),
      ).pipe(Effect.provide(services))
      const [filter] = layout.timing.sounds[0]?.filters ?? []
      expect(filter?._tag).toBe("Lowpass")
      const frequency = filter?._tag === "Lowpass" ? filter.frequency : undefined
      expect(
        typeof frequency === "number"
          ? frequency
          : frequency?.map(([time, value, easing]) => [Duration.toSeconds(time), value, easing]),
      ).toEqual([
        [0, 400, undefined],
        [0.5, 8000, Easing.easeIn],
      ])
    }),
  )

  it.effect("plays a nest's sound's filters faster when its clip plays faster: points, lengths and LFOs", () =>
    Effect.gen(function* () {
      const steady = Sound.synth("nested", { length: "2 seconds", render: () => 0.2 })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const bed = yield* Film.nest(
                "bed",
                Film.shot(
                  Black,
                  Effect.andThen(
                    Sound.play(steady, {
                      filters: [
                        Mix.reverb({
                          tail: "1 second",
                          wet: [
                            ["0 seconds", 0],
                            ["1 second", 1],
                          ],
                        }),
                        Mix.echo({ delay: "300 millis", decay: 0.5 }),
                        Mix.tremolo({
                          frequency: [
                            ["0 seconds", 4],
                            ["1 second", 8],
                          ],
                          depth: 0.5,
                        }),
                      ],
                    }),
                    Effect.sleep("2 seconds"),
                  ),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Show,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(bed, { rate: 2 })
                  yield* Film.until(clip.end)
                  return { clip }
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const alone = yield* Film.nestOf(prepared, "bed")
      const mixOf = (of: typeof prepared) => {
        const layout = of.layout
        return layout === undefined ? [] : mix({ ...soundtrack(layout, of.video.fps), video: of.video })
      }
      const [film, nest] = [mixOf(prepared)[0], mixOf(alone)[0]]
      // The nest's mix, its filters in its own time, played twice as fast: the film's second is the
      // nest's two, its reverb's swell, its echo and its tremolo with them, as a recording sped up.
      for (const second of [0.1, 0.23, 0.37, 0.5, 0.64, 0.81, 0.95]) {
        const [inFilm, inNest] = [film?.[Math.round(second * sampleRate)], nest?.[Math.round(second * 2 * sampleRate)]]
        expect(inFilm).toBeCloseTo(inNest ?? Number.NaN, 2)
      }
    }),
  )
})

describe("a nest's mix", () => {
  it.effect("is made once, its master's inserts on all of it, and played whole by each placement", () =>
    Effect.gen(function* () {
      const quiet = Sound.synth("quiet", { length: "1 second", render: (t) => 0.05 * Math.sin(2 * Math.PI * 337 * t) })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              // An echo on the nest's master, over all it plays: what rings past its sound is the nest's.
              const echoed = yield* Film.nest(
                "echoed",
                Film.shot(
                  Black,
                  Effect.andThen(
                    Sound.play(quiet),
                    Effect.sleep("2 seconds").pipe(
                      Mix.insert("master", [Mix.echo({ delay: "250 millis", decay: 0.5 })]),
                    ),
                  ),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Show,
                Effect.gen(function* () {
                  // Twice at once, the second from a second in: each plays the nest's mix whole.
                  const clip = yield* Footage.play(echoed)
                  yield* Footage.play(echoed, { from: "1 second" })
                  yield* Film.until(clip.end)
                  return { clip }
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const alone = yield* Film.nestOf(prepared, "echoed")
      const mixOf = (of: typeof prepared) => {
        const layout = of.layout
        return layout === undefined ? [] : mix({ ...soundtrack(layout, of.video.fps), video: of.video })
      }
      const [film, nest] = [mixOf(prepared)[0], mixOf(alone)[0]]
      const at = (channel: Float32Array | undefined, second: number) => channel?.[Math.round(second * sampleRate)] ?? 0
      // The first placement's echo past its sound, and the second's from a second in, summed.
      const seconds = [0.13, 0.42, 0.61, 0.88, 1.1, 1.27, 1.6]
      for (const second of seconds) {
        expect(at(film, second)).toBeCloseTo(at(nest, second) + (second < 1 ? at(nest, second + 1) : 0), 3)
      }
      // The echo rings past the sound's end, in the nest and through the placement.
      expect(
        Math.max(...seconds.flatMap((second) => (second > 1 ? [Math.abs(at(nest, second))] : []))),
      ).toBeGreaterThan(0.001)
    }),
  )

  it.effect("goes through its clip's filters together, as a video's sound does", () =>
    Effect.gen(function* () {
      // Music under the gate's threshold alone, under a hit over it: the sum opens the gate.
      const bed = Sound.synth("bed", {
        length: "1 second",
        role: "music",
        render: (t) => 0.01 * Math.sin(2 * Math.PI * 337 * t),
      })
      const hit = Sound.synth("hit", { length: "1 second", render: (t) => 0.3 * Math.sin(2 * Math.PI * 440 * t) })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const scene = yield* Film.nest(
                "scene",
                Film.shot(
                  Black,
                  Effect.andThen(Effect.all([Sound.play(bed), Sound.play(hit)]), Effect.sleep("1 second")),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Show,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(scene, { filters: [Mix.gate({ threshold: -30 })] })
                  yield* Film.until(clip.end)
                  return { clip }
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const alone = yield* Film.nestOf(prepared, "scene")
      const mixOf = (of: typeof prepared) => {
        const layout = of.layout
        return layout === undefined ? [] : mix({ ...soundtrack(layout, of.video.fps), video: of.video })
      }
      const [film, nest] = [mixOf(prepared)[0], mixOf(alone)[0]]
      const at = (channel: Float32Array | undefined, second: number) => channel?.[Math.round(second * sampleRate)] ?? 0
      // The gate open all along: the music comes through with the hit, as in the nest.
      for (const second of [0.21, 0.43, 0.67, 0.89]) expect(at(film, second)).toBeCloseTo(at(nest, second), 3)
    }),
  )
})

/** The film's mix of what `program` plays in a shot, and its left and right at a second. */
const heard = <E>(program: Effect.Effect<unknown, E, Film.Timeline>, seconds = 2) =>
  Effect.gen(function* () {
    const prepared = yield* Composition.prepare(
      Film.composition({
        video,
        timeline: () => Film.shot(Black, Effect.andThen(program, Effect.sleep(`${seconds} seconds`))),
      }),
      undefined,
    )
    const layout = prepared.layout
    if (layout === undefined) return yield* Effect.die("no layout")
    const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
    return (second: number) => {
      const index = Math.round(second * sampleRate)
      return [audio[0]?.[index] ?? 0, audio[1]?.[index] ?? 0] as const
    }
  }).pipe(Effect.provide(services))

const steady = Sound.synth("bad", { length: "2 seconds", points: { hit: "1 second" }, render: () => 0.2 })

describe("a filter the film can't keep", () => {
  it.effect.each<{ readonly filter: Mix.Filter<"start" | "end" | "hit">; readonly detail: string }>([
    {
      filter: Mix.lowpass([
        ["start", 10],
        ["1 second", 900],
      ]),
      detail:
        '"bad" goes through a lowpass, its frequency with a point of 10: a lowpass\'s frequency is from 20 to 20,000 Hz',
    },
    {
      filter: Mix.lowpass([
        ["hit", 900],
        ["start", 400],
      ]),
      detail:
        '"bad" goes through a lowpass, its frequency with a point at "start" (0) after one at "hit" (1s): points go in order',
    },
    {
      filter: Mix.crush({ bits: 4.5 }),
      detail:
        '"bad" goes through a crush to 4.5 bits at 48000 samples a second: a crush keeps 1 to 16 bits, a whole number, at 1,000 to 48,000 samples a second',
    },
    {
      // @ts-expect-error: "soon" isn't a Duration in words
      filter: Mix.echo({ delay: "soon", decay: 0.5 }),
      detail: '"bad" goes through an echo, its delay of soon, which isn\'t a Duration, as "1 second"',
    },
    {
      filter: Mix.echo({ delay: "5 seconds", decay: 0.5 }),
      detail:
        '"bad" goes through an echo 5 seconds apart, decaying by 0.5, spread 0: an echo\'s delay is from 10 milliseconds to 2 seconds and its decay and spread from 0 to 1',
    },
    {
      filter: Mix.gate({ threshold: -40, release: "10 seconds" }),
      detail:
        '"bad" goes through a gate at -40 dB, releasing over 10 seconds: a gate\'s threshold is from -80 to 0 dB and its release from 5 milliseconds to 2 seconds',
    },
    { filter: Mix.loudness(6), detail: '"bad" goes through a loudness of 6 LUFS: a loudness is from -70 to 0 LUFS' },
  ])("refuses $detail", ({ filter, detail }) =>
    Effect.gen(function* () {
      const recorded = yield* Effect.flip(
        Film.layout(Film.shot(Black, Sound.play(steady, { filters: [filter] }))).pipe(Effect.provide(services)),
      )
      expect(recorded.reason).toMatchObject({ _tag: "InvalidValueError", detail })
    }),
  )

  it("names only the points of what it's placed on", () => {
    const refused = [
      // @ts-expect-error: "peek" isn't one of its points
      Sound.play(steady, { filters: [Mix.lowpass([["peek", 900]])] }),
      // @ts-expect-error: a loop's own points repeat, so it names only its start
      Sound.loop(steady, { filters: [Mix.lowpass([["hit", 900]])] }),
      // @ts-expect-error: a bare number isn't a Duration in words
      Mix.lowpass([[1, 900]]),
      // @ts-expect-error: a length of time is words, not a bare number
      Mix.reverb({ tail: 2000 }),
    ]
    expect(refused).toHaveLength(4)
    expect(Sound.play(steady, { filters: [Mix.lowpass([["hit", 900]])] })).toBeDefined()
    // Each constructor makes its own kind of filter, so a mistake in one names that one.
    const tag: "Lowpass" = Mix.lowpass(900)._tag
    expect(tag).toBe("Lowpass")
  })

  it.effect("puts a loop's filter points from its start, by name", () =>
    Effect.gen(function* () {
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Sound.loop(steady, {
              filters: [
                Mix.lowpass([
                  ["start", 400],
                  ["1 second", 4000],
                ]),
              ],
            })
            yield* Effect.sleep("2 seconds")
          }),
        ),
      ).pipe(Effect.provide(services))
      const [filter] = layout.timing.sounds[0]?.filters ?? []
      const frequency = filter?._tag === "Lowpass" ? filter.frequency : undefined
      expect(typeof frequency === "number" ? frequency : frequency?.map(([time]) => Duration.toSeconds(time))).toEqual([
        0, 1,
      ])
    }),
  )

  it.effect("names the knob that's wrong in a filter whose knobs move", () =>
    Effect.gen(function* () {
      const refused = (filter: Mix.Filter<"start" | "end" | "hit">) =>
        Film.layout(Film.shot(Black, Sound.play(steady, { filters: [filter] }))).pipe(
          Effect.provide(services),
          Effect.flip,
          Effect.map((error) => (error.reason._tag === "InvalidValueError" ? error.reason.detail : error.message)),
        )
      expect(
        yield* refused(
          Mix.eq({
            frequency: [
              ["start", 200],
              ["end", 2000],
            ],
            gain: 40,
          }),
        ),
      ).toBe(
        '"bad" goes through an eq, its gain of 40: an eq\'s frequency is from 20 to 20,000 Hz, its gain from -24 to 24 dB and its width from 0.1 to 4 octaves',
      )
      expect(
        yield* refused(
          Mix.crush({
            bits: 8,
            sampleRate: [
              ["start", 8000],
              ["end", 500],
            ],
          }),
        ),
      ).toBe(
        '"bad" goes through a crush, its sample rate with a point of 500: a crush keeps 1 to 16 bits, a whole number, at 1,000 to 48,000 samples a second',
      )
      expect(
        yield* refused(
          Mix.echo({
            delay: "5 seconds",
            decay: [
              ["start", 0.5],
              ["end", 0.2],
            ],
          }),
        ),
      ).toBe(
        '"bad" goes through an echo, its delay of 5s: an echo\'s delay is from 10 milliseconds to 2 seconds and its decay and spread from 0 to 1',
      )
    }),
  )

  it.effect("turns a sound by its role's fades after its filters, so a loudness doesn't hear them", () =>
    Effect.gen(function* () {
      const tone = Sound.synth("tone", { length: "4 seconds", render: (t) => 0.3 * Math.sin(2 * Math.PI * 440 * t) })
      const plain = yield* heard(Sound.play(tone, { filters: [Mix.loudness(-20)] }), 4)
      const faded = yield* heard(
        Effect.gen(function* () {
          yield* Sound.play(tone, { filters: [Mix.loudness(-20)] })
          yield* Effect.sleep("2 seconds")
          yield* Effect.sleep("2 seconds").pipe(Mix.fade("effects", { to: 0.1 }))
        }),
        0,
      )
      // Before the fade, as loud as without it, to the sample; after it, a tenth.
      for (const second of [0.5, 1.2, 1.9]) expect(faded(second)[0]).toBe(plain(second)[0])
      expect(faded(3)[0]).toBeCloseTo((plain(3)[0] ?? 0) * 0.1, 6)
    }),
  )
})

class Caller extends Speech.Voice<Caller>()("film/Caller") {}

// A voice whose every take is two seconds of silence, longer than any guess of a short line.
const longVoice: Speech.Voice.Implementation = {
  speak: (lines) => Effect.sync(() => lines.map(() => stereoPcm16(24_000, 48_000).bytes)),
}

describe("a line's filters", () => {
  it.effect("put a point at its end, which follows its take", () =>
    Effect.gen(function* () {
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Caller.say("Hi.", {
            filters: [
              Mix.reverb({
                tail: "1 second",
                wet: [
                  ["start", 0],
                  ["end", 1],
                ],
              }),
            ],
          }),
        ),
      ).pipe(Effect.provide([Caller.toLayer(longVoice), services]))
      const [filter] = layout.timing.lines[0]?.filters ?? []
      const wet = filter?._tag === "Reverb" ? filter.wet : undefined
      expect(typeof wet === "number" ? wet : wet?.map(([time]) => Duration.toSeconds(time))).toEqual([0, 2])
    }),
  )
})
