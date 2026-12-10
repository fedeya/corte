import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Exit, Scope } from "effect"
import { Easing, Composition, Film, Footage, Futz, Mix, Moment, Sound, Video } from "corte-video"
import { curveOf, gainScale, panScale } from "../packages/core/src/internal/changes.ts"
import { soundtrack } from "../packages/core/src/internal/film-sound.ts"
import { integrated, kWeighted } from "../packages/core/src/internal/loudness.ts"
import { mix, sampleRate } from "../packages/core/src/render/soundtrack.ts"
import { services } from "./support.ts"

// The changes a film's timeline makes to the mix: a fade, a pan or an insert on a role or on the
// master, lasting while an effect runs or until a Scope closes, the latest lasting winning, as a
// fader's automation does; and what the mix makes of them, on each role's sum.

const video = { width: 20, height: 20, fps: 10 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })
const seconds = (moment: Moment.Moment) => Moment.toSeconds(moment)

/** A steady sine, quiet enough that the film's limiter leaves it alone. */
const tone = (name: string, frequency: number, role: "effects" | "music" | "dialogue" = "effects") =>
  Sound.synth(name, { length: "4 seconds", role, render: (t) => 0.1 * Math.sin(2 * Math.PI * frequency * t) })

/** A film of one shot of `program`, `length` seconds long: its timing, and its mix at a second. */
const mixed = <E>(program: Effect.Effect<unknown, E, Film.Timeline | Scope.Scope>, length = 4) =>
  Effect.gen(function* () {
    const prepared = yield* Composition.prepare(
      Film.composition({
        video,
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              const start = yield* Film.now
              yield* program
              yield* Film.until(Moment.add(start, Duration.seconds(length)))
            }),
          ),
      }),
      undefined,
    )
    const layout = prepared.layout ?? (yield* Effect.die("no layout"))
    const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
    // The level of a channel from one second to another, as the root of its mean square.
    const level = (from: number, to: number, channel = 0) => {
      const samples = audio[channel] ?? new Float32Array(0)
      let sum = 0
      const [first, last] = [Math.round(from * sampleRate), Math.round(to * sampleRate)]
      for (let index = first; index < last; index++) sum += (samples[index] ?? 0) ** 2
      return Math.sqrt(sum / (last - first))
    }
    return { timing: layout.timing, warnings: prepared.warnings, audio, level }
  }).pipe(Effect.provide(services))

describe("a change's value over time", () => {
  const ramp = (start: number, end: number, to: number, more: { over?: number; release?: number } = {}) => ({
    start,
    end,
    to,
    over: more.over ?? 0,
    release: more.release ?? 0,
  })

  it("is the latest change's still lasting, and what's in force once it ends", () => {
    const { curve } = curveOf([ramp(0, 10, 0.5), ramp(2, 4, 0.1)], gainScale)
    expect([1, 3, 5, 11].map((second) => curve?.(second))).toEqual([0.5, 0.1, 0.5, 1])
  })

  it("returns over its release from what's heard, in decibels, to what's in force then", () => {
    const { curve } = curveOf([ramp(0, 10, 0.5), ramp(2, 4, 0.1, { release: 1 })], gainScale)
    // Halfway from -20 dB to -6 dB: -13 dB.
    expect(curve?.(4.5)).toBeCloseTo(10 ** (-13.0103 / 20), 4)
    expect(curve?.(5)).toBeCloseTo(0.5, 10)
  })

  it("ramps from what's heard where it starts, a return still under way included", () => {
    const { curve } = curveOf([ramp(0, 1, 0, { release: 2 }), ramp(2, 4, 1, { over: 1 })], panScale)
    // Halfway back to the middle from the left when the next starts at 2, it ramps on from there.
    expect(curve?.(0.5)).toBe(0)
    expect(curve?.(2)).toBeCloseTo(0, 10)
  })

  it("hands over to a change that starts as it ends, without returning first: a triangle", () => {
    const { curve } = curveOf([ramp(0, 1, 1, { over: 1 }), ramp(1, 2, -1, { over: 1 })], panScale)
    expect([0, 0.5, 1, 1.5, 2].map((second) => curve?.(second))).toEqual([0, 0.5, 1, 0, 0])
  })

  it("finds the changes that change nothing: lasting no time, or setting what's in force", () => {
    const { idle } = curveOf([ramp(1, 1, 0.5), ramp(2, 3, 1), ramp(4, 5, 0.5), ramp(4.5, 4.8, 0.5)], gainScale)
    expect([...idle]).toEqual([0, 1, 3])
  })

  it("keeps a pan that covers a brief move in the curve beneath it", () => {
    const easing = Easing.piecewise([
      [0, 0],
      [0.15, 1],
      [0.39, 1],
      [0.4, 0],
      [0.45, 1],
      [1, 1],
    ])
    const out = { ...ramp(0, 1, 1, { over: 1 }), easing }
    const hold = ramp(0.25, 0.75, 1)
    expect(curveOf([out], panScale).curve?.(0.4)).toBe(0)
    const withHold = curveOf([out, hold], panScale)
    expect(withHold.curve?.(0.4)).toBe(1)
    expect(withHold.idle.has(1)).toBe(false)
  })
})

describe("Mix.fade, Mix.pan and Mix.insert", () => {
  it.effect("last while the effect piped into them runs, and record what they set", () =>
    Effect.gen(function* () {
      const { timing } = yield* mixed(
        Effect.gen(function* () {
          yield* Effect.sleep("1 second")
          yield* Effect.sleep("2 seconds").pipe(
            Mix.fade("music", { to: 0.3, over: "0.2 seconds", easing: Easing.easeOut, release: "0.5 seconds" }),
            Mix.pan("music", { to: -0.5 }),
          )
        }),
      )
      expect(
        timing.changes.map((change) => ({
          kind: change._tag,
          target: change.target,
          from: seconds(change.start),
          to: seconds(change.end),
        })),
      ).toEqual([
        { kind: "Pan", target: "music", from: 1, to: 3 },
        { kind: "Fade", target: "music", from: 1, to: 3 },
      ])
      const fade = timing.changes.find((change) => change._tag === "Fade")
      expect(fade).toMatchObject({ to: 0.3, easing: Easing.easeOut })
      expect(
        fade?._tag === "Fade" ? [Duration.toSeconds(fade.over), Duration.toSeconds(fade.release.over)] : [],
      ).toEqual([0.2, 0.5])
    }),
  )

  it.effect("in their scoped form, last until the Scope closes, or until their stop", () =>
    Effect.gen(function* () {
      const { timing } = yield* mixed(
        Effect.gen(function* () {
          yield* Mix.fadeScoped("effects", { to: 0.5 })
          const panned = yield* Mix.panScoped("effects", { to: 1 })
          yield* Effect.sleep("1 second")
          yield* panned.stop
          // Stopped again, nothing changes.
          yield* Effect.sleep("1 second")
          yield* panned.stop
        }),
        3,
      )
      expect(timing.changes.map((change) => [change._tag, seconds(change.start), seconds(change.end)])).toEqual([
        ["Fade", 0, 3],
        ["Pan", 0, 1],
      ])
    }),
  )

  it.effect("end in a later shot when made in a Scope that shot closes", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(
        Effect.gen(function* () {
          const silence = yield* Scope.fork(yield* Effect.scope)
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Effect.sleep("2 seconds")
              yield* Mix.fadeScoped("music", { to: 0, over: "1 second" }).pipe(Scope.provide(silence))
              yield* Effect.sleep("2 seconds")
            }),
            { key: "out" },
          )
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Effect.sleep("1 second")
              yield* Scope.close(silence, Exit.void)
              yield* Effect.sleep("2 seconds")
            }),
            { key: "back" },
          )
        }),
      ).pipe(Effect.provide(services))
      expect(timing.changes.map((change) => [seconds(change.start), seconds(change.end)])).toEqual([[2, 5]])
    }),
  )

  it.effect("turn a role's sum after its sounds' filters, and leave the other roles alone", () =>
    Effect.gen(function* () {
      const plain = yield* mixed(Effect.all([Sound.play(tone("a", 440)), Sound.play(tone("m", 660, "music"))]))
      const faded = yield* mixed(
        Effect.gen(function* () {
          yield* Sound.play(tone("a", 440))
          yield* Sound.play(tone("m", 660, "music"))
          yield* Effect.sleep("1 second")
          yield* Effect.sleep("2 seconds").pipe(Mix.fade("effects", { to: 0 }))
        }),
      )
      // Before and after the fade, as without it; while it lasts, only the music.
      expect(faded.level(0.2, 0.9)).toBeCloseTo(plain.level(0.2, 0.9), 6)
      expect(faded.level(3.2, 3.9)).toBeCloseTo(plain.level(3.2, 3.9), 6)
      const music = yield* mixed(Sound.play(tone("m", 660, "music")))
      expect(faded.level(1.2, 2.8)).toBeCloseTo(music.level(1.2, 2.8), 6)
    }),
  )

  it.effect("set a role left to right, its sum's two channels by the stereo pan", () =>
    Effect.gen(function* () {
      const right = yield* mixed(
        Effect.gen(function* () {
          yield* Sound.play(tone("a", 440))
          yield* Effect.sleep("4 seconds").pipe(Mix.pan("effects", { to: 1 }))
        }),
      )
      expect(right.level(0.5, 3.5, 0)).toBeLessThan(1e-6)
      expect(right.level(0.5, 3.5, 1)).toBeGreaterThan(0.05)
    }),
  )

  it.effect("put filters on a role's sum, not on each of its sounds, while they last", () =>
    Effect.gen(function* () {
      const both = Effect.all([Sound.play(tone("a", 440)), Sound.play(tone("b", 550))])
      const { audio, level } = yield* mixed(
        Effect.gen(function* () {
          yield* both
          yield* Effect.sleep("1 second")
          yield* Effect.sleep("2 seconds").pipe(Mix.insert("effects", Mix.loudness(-30)))
        }),
      )
      const plain = yield* mixed(both)
      // Outside it, as it was; inside it, the sum of both at -30 LUFS, which each at -30 isn't.
      expect(level(0.2, 0.9)).toBeCloseTo(plain.level(0.2, 0.9), 6)
      expect(level(3.2, 3.9)).toBeCloseTo(plain.level(3.2, 3.9), 6)
      const inside = audio.map((samples) => samples.slice(Math.round(1.1 * sampleRate), Math.round(2.9 * sampleRate)))
      expect(integrated(inside.map(kWeighted))).toBeCloseTo(-30, 0)
    }),
  )

  it.effect("count an insert's points from where it starts, and stack inserts in the order they were made", () =>
    Effect.gen(function* () {
      const { timing } = yield* mixed(
        Effect.gen(function* () {
          yield* Effect.sleep("1 second")
          yield* Effect.sleep("2 seconds").pipe(
            Mix.insert("music", [
              Mix.lowpass([
                ["start", 300],
                ["2 seconds", 16_000, Easing.easeIn],
              ]),
            ]),
            Mix.insert("music", Futz.radio()),
          )
        }),
      )
      const [radio, sweep] = timing.changes
      expect(radio?._tag === "Insert" ? radio.filters.map(({ _tag }) => _tag) : []).toEqual(
        Futz.radio().map(({ _tag }) => _tag),
      )
      expect(
        sweep?._tag === "Insert" &&
          sweep.filters[0]?._tag === "Lowpass" &&
          typeof sweep.filters[0].frequency !== "number"
          ? sweep.filters[0].frequency.map(([at, value]) => [Duration.toSeconds(at), value])
          : [],
      ).toEqual([
        [0, 300],
        [2, 16_000],
      ])
    }),
  )

  it.effect("change the master: every role, the dialogue too", () =>
    Effect.gen(function* () {
      const plain = yield* mixed(Effect.all([Sound.play(tone("a", 440)), Sound.play(tone("v", 330, "dialogue"))]))
      const { level, audio } = yield* mixed(
        Effect.gen(function* () {
          yield* Sound.play(tone("a", 440))
          yield* Sound.play(tone("v", 330, "dialogue"))
          yield* Mix.insertScoped("master", Mix.width(0))
          yield* Effect.sleep("4 seconds").pipe(Mix.fade("master", { to: 0.5 }))
        }),
      )
      expect(level(0.5, 3.5)).toBeCloseTo(plain.level(0.5, 3.5) * 0.5, 3)
      // Both ears the same, as one channel.
      const at = Math.round(2 * sampleRate)
      expect(audio[0]?.[at]).toBeCloseTo(audio[1]?.[at] ?? 0, 6)
    }),
  )

  it.effect("act on a nest's own roles, in its time, wherever the film plays it", () =>
    Effect.gen(function* () {
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const quiet = yield* Film.nest(
                "quiet",
                Film.shot(
                  Black,
                  Effect.gen(function* () {
                    yield* Sound.play(tone("n", 440))
                    yield* Effect.sleep("1 second")
                    yield* Effect.sleep("1 second").pipe(Mix.fade("effects", { to: 0 }))
                  }),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(quiet, { rate: 2 })
                  yield* Film.until(clip.end)
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout ?? (yield* Effect.die("no layout"))
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      const peak = (from: number, to: number) =>
        Math.max(...(audio[0] ?? new Float32Array(0)).slice(from * sampleRate, to * sampleRate).map(Math.abs))
      // Its second 1 is the film's 0.5, at twice its speed: heard before, silent after, but for the
      // millisecond its mix, sped up as a recording is, rings over the edge as it's resampled.
      expect(peak(0, 0.5)).toBeGreaterThan(0.05)
      expect(peak(0.501, 1)).toBe(0)
      expect(layout.timing.changes).toEqual([])
    }),
  )

  it.effect("warn of a change that changes nothing, and say why", () =>
    Effect.gen(function* () {
      const { timing, warnings } = yield* mixed(
        Effect.gen(function* () {
          yield* Effect.void.pipe(Mix.fade("music", { to: 0.5 }))
          yield* Effect.sleep("1 second")
          yield* Effect.sleep("1 second").pipe(Mix.fade("music", { to: 1 }))
          yield* Effect.sleep("1 second").pipe(Mix.insert("music", []))
        }),
      )
      expect(
        timing.problems.map((problem) =>
          problem._tag === "ChangeChangesNothing"
            ? [problem.change, seconds(problem.at), problem.because]
            : problem._tag,
        ),
      ).toEqual([
        ["Fade", 0, "lastsNoTime"],
        ["Fade", 1, "setsWhatIsInForce"],
        ["Insert", 2, "noFilter"],
      ])
      expect(warnings.map(({ message }) => message)).toContain(
        "Mix.fade on the music at 0 s changes nothing: it lasts no time, as around an effect that takes none. Wrap it around the effect it's for, or end its Scope later",
      )
    }),
  )

  it.effect("refuse what a mix can't keep, naming what it's made to", () =>
    Effect.gen(function* () {
      const refused = <A>(change: Effect.Effect<A, Film.InvalidValueError, Film.Timeline | Scope.Scope>) =>
        Film.layout(Film.shot(Black, Effect.andThen(change, Effect.sleep("1 second")))).pipe(
          Effect.provide(services),
          Effect.flip,
          Effect.map((error) => (error.reason._tag === "InvalidValueError" ? error.reason.detail : error.message)),
        )
      expect(yield* refused(Mix.panScoped("music", { to: 2 }))).toBe(
        "A pan of the music to 2: a pan is from -1, left, to 1, right",
      )
      expect(
        yield* refused(
          // @ts-expect-error: easing is a curve value
          Mix.fadeScoped("effects", { to: 0.5, easing: "wobbly", over: "1 second" }),
        ),
      ).toContain("A fade of the effects needs an Easing curve, such as Easing.easeOut")
      expect(yield* refused(Mix.insertScoped("master", Mix.lowpass(5)))).toMatch(/^the master goes through a lowpass/)
    }),
  )
})

describe("the types of a change", () => {
  it("say to pipe the effect into one that wraps it, and ask for a Scope for one that lasts it", () => {
    const refused = [
      // @ts-expect-error: Mix.fade wraps the effect it lasts for; yielding it says so
      Effect.gen(function* () {
        yield* Mix.fade("music", { to: 0 })
        yield* Effect.sleep("1 second")
      }),
      // @ts-expect-error: a change that lasts until its Scope closes needs one
      Mix.fadeScoped("music", { to: 0 }) satisfies Effect.Effect<Mix.Lasting, Film.InvalidValueError, Film.Timeline>,
      // @ts-expect-error: an insert's points count from where it starts, and it has no end to name
      Mix.insert("music", Mix.lowpass([["end", 300]])),
      // @ts-expect-error: a role, or the master
      Mix.fadeScoped("voices", { to: 0 }),
    ]
    expect(refused).toHaveLength(4)
    expect(() => Mix.fade("music", { to: 0 })[Symbol.iterator]()).toThrow(
      /wrap the effect they last for: pipe it into them/,
    )
  })
})

describe("what the mix makes of a nest, the master and a release", () => {
  /** The loudness of a film's mix from one second to another. */
  const lufsOf = (audio: ReadonlyArray<Float32Array>, from: number, to: number) =>
    integrated(
      audio.map((samples) => samples.slice(Math.round(from * sampleRate), Math.round(to * sampleRate))).map(kWeighted),
    )

  /** A film playing `program` in a nest, laid out and mixed: its clip placed with `filters`. */
  const nested = (
    program: Effect.Effect<unknown, Film.InvalidValueError, Film.Timeline | Scope.Scope>,
    filters: ReadonlyArray<Mix.Filter<"start" | "end">> = [],
  ) =>
    Effect.gen(function* () {
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest(
                "inner",
                Film.shot(Black, Effect.andThen(program, Effect.sleep("4 seconds"))),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(inner, { filters })
                  yield* Film.until(clip.end)
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout ?? (yield* Effect.die("no layout"))
      return mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
    })
  const both = Effect.all([Sound.play(tone("a", 440)), Sound.play(tone("b", 550))])

  it.effect("puts a nest's insert on the sum of its role, as the film's own", () =>
    Effect.gen(function* () {
      const loud = Effect.andThen(both, Mix.insertScoped("effects", Mix.loudness(-30)))
      const inFilm = yield* mixed(loud)
      const inNest = yield* nested(loud)
      expect(lufsOf(inFilm.audio, 0.5, 3.5)).toBeCloseTo(-30, 1)
      expect(lufsOf(inNest, 0.5, 3.5)).toBeCloseTo(-30, 1)
    }),
  )

  it.effect("filters a nest's clip on what of each role goes out through it, summed", () =>
    Effect.gen(function* () {
      const audio = yield* nested(both, [Mix.loudness(-30)])
      expect(lufsOf(audio, 0.5, 3.5)).toBeCloseTo(-30, 1)
    }),
  )

  it.effect("keeps a master's insert to where it lasts, the rest as it was", () =>
    Effect.gen(function* () {
      const plain = yield* mixed(both)
      const { audio, level } = yield* mixed(
        Effect.gen(function* () {
          yield* both
          yield* Effect.sleep("1 second")
          yield* Effect.sleep("2 seconds").pipe(Mix.insert("master", Mix.loudness(-30)))
        }),
      )
      expect(level(0.2, 0.9)).toBeCloseTo(plain.level(0.2, 0.9), 6)
      expect(level(3.2, 3.9)).toBeCloseTo(plain.level(3.2, 3.9), 6)
      expect(lufsOf(audio, 1.1, 2.9)).toBeCloseTo(-30, 0)
    }),
  )

  it("eases a release as it's told", () => {
    const { curve } = curveOf(
      [{ start: 0, end: 1, to: -1, over: 0, release: 2, releaseEasing: Easing.easeIn }],
      panScale,
    )
    // Halfway back from the left, eased in: less than halfway there.
    expect(curve?.(2)).toBeLessThan(-0.5)
    expect(curve?.(3)).toBe(0)
  })

  it.effect("refuses a pan's length as a pan's", () =>
    Effect.gen(function* () {
      const error = yield* Film.layout(
        Film.shot(
          Black,
          Effect.andThen(Mix.panScoped("music", { to: 0.5, release: "-1 second" }), Effect.sleep("1 second")),
        ),
      ).pipe(Effect.provide(services), Effect.flip)
      expect(error.reason._tag === "InvalidValueError" ? error.reason.what : error.message).toBe("pan")
    }),
  )
})

describe("a change that sets what's in force", () => {
  it("changes something when it outlasts what's under it", () => {
    const ramp = (start: number, end: number) => ({ start, end, to: 0.5, over: 0, release: 0 })
    const { curve, idle } = curveOf([ramp(0, 3), ramp(1, 5)], gainScale)
    expect([...idle]).toEqual([])
    expect(curve?.(4)).toBe(0.5)
    // Inside it, it does nothing.
    expect([...curveOf([ramp(0, 5), ramp(1, 3)], gainScale).idle]).toEqual([1])
  })
})

describe("a nest's master", () => {
  it.effect("puts its inserts on every role of the nest together, as the film's master does", () =>
    Effect.gen(function* () {
      const roles = Effect.all([Sound.play(tone("a", 440)), Sound.play(tone("m", 550, "music"))])
      const loud = Effect.andThen(roles, Mix.insertScoped("master", Mix.loudness(-30)))
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest(
                "inner",
                Film.shot(Black, Effect.andThen(loud, Effect.sleep("4 seconds"))),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(inner)
                  yield* Film.until(clip.end)
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout ?? (yield* Effect.die("no layout"))
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      const inside = audio.map((samples) => samples.slice(Math.round(0.5 * sampleRate), Math.round(3.5 * sampleRate)))
      expect(integrated(inside.map(kWeighted))).toBeCloseTo(-30, 1)
    }),
  )
})

describe("a return under way, and a nest's pan", () => {
  it("goes on returning when what's under a return ends before it's back", () => {
    const { curve } = curveOf(
      [
        { start: 0, end: 3, to: -0.5, over: 0, release: 0 },
        { start: 1, end: 2, to: -1, over: 0, release: 4 },
      ],
      panScale,
    )
    // Past the outer's end it still returns, now to the middle, until second 6.
    expect(curve?.(3.5)).toBeLessThan(-0.1)
    expect(curve?.(6)).toBeCloseTo(0, 10)
  })

  it.effect("pans a nest's role of one channel by the film's law", () =>
    Effect.gen(function* () {
      const program = Effect.andThen(Sound.play(tone("a", 440)), Mix.panScoped("effects", { to: 1 }))
      const film = yield* mixed(program)
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest(
                "inner",
                Film.shot(Black, Effect.andThen(program, Effect.sleep("4 seconds"))),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(inner)
                  yield* Film.until(clip.end)
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout ?? (yield* Effect.die("no layout"))
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      const rms = (samples: Float32Array | undefined) => {
        const part = (samples ?? new Float32Array(0)).slice(sampleRate, 3 * sampleRate)
        return Math.sqrt(part.reduce((sum, sample) => sum + sample * sample, 0) / part.length)
      }
      expect(rms(audio[1])).toBeCloseTo(film.level(1, 3, 1), 4)
    }),
  )
})

describe("a nest's master insert after a role's", () => {
  it.effect("keeps the tail the role's insert left", () =>
    Effect.gen(function* () {
      const blip = Sound.synth("blip", { length: "1 second", render: (t) => 0.1 * Math.sin(2 * Math.PI * 440 * t) })
      const program = Effect.gen(function* () {
        yield* Sound.play(blip)
        yield* Mix.insertScoped("effects", Mix.echo({ delay: "0.5 seconds", decay: 0.5 }))
        yield* Mix.insertScoped("master", Mix.width(1))
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest(
                "inner",
                Film.shot(Black, Effect.andThen(program, Effect.sleep("4 seconds"))),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(inner)
                  yield* Film.until(clip.end)
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout ?? (yield* Effect.die("no layout"))
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      const echoed = (audio[0] ?? new Float32Array(0)).slice(Math.round(1.1 * sampleRate), Math.round(1.4 * sampleRate))
      expect(echoed.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)).toBeGreaterThan(0.01)
    }),
  )
})

describe("a nest played from partway", () => {
  it.effect("rings on with what its inserts left of what played before its clip", () =>
    Effect.gen(function* () {
      const blip = Sound.synth("blip", { length: "1 second", render: (t) => 0.1 * Math.sin(2 * Math.PI * 440 * t) })
      const program = Effect.gen(function* () {
        yield* Sound.play(blip)
        yield* Mix.insertScoped("effects", Mix.echo({ delay: "0.5 seconds", decay: 0.5 }))
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest(
                "inner",
                Film.shot(Black, Effect.andThen(program, Effect.sleep("4 seconds"))),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(inner, { from: "1 second" })
                  yield* Film.until(clip.end)
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout ?? (yield* Effect.die("no layout"))
      // The blip itself isn't heard: it's over before the clip starts.
      expect(layout.timing.sounds).toEqual([])
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      const peak = (from: number, to: number) =>
        (audio[0] ?? new Float32Array(0))
          .slice(Math.round(from * sampleRate), Math.round(to * sampleRate))
          .reduce((loudest, sample) => Math.max(loudest, Math.abs(sample)), 0)
      // Its echoes, from the nest's second 1 on, are the film's from 0.
      expect(peak(0.05, 0.45)).toBeGreaterThan(0.01)
    }),
  )
})

describe("a nest's inserts, as the film's", () => {
  /** `program` in a four-second nest, played from the film's start in a shot of `after`, and mixed. */
  const nestedIn = (
    program: Effect.Effect<unknown, Film.InvalidValueError, Film.Timeline | Scope.Scope>,
    after: Effect.Effect<unknown, Film.InvalidValueError, Film.Timeline | Scope.Scope> = Effect.void,
  ) =>
    Effect.gen(function* () {
      const prepared = yield* Composition.prepare(
        Film.composition({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest(
                "inner",
                Film.shot(Black, Effect.andThen(program, Effect.sleep("4 seconds"))),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  yield* after
                  const clip = yield* Footage.play(inner)
                  yield* Film.until(clip.end)
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout ?? (yield* Effect.die("no layout"))
      return mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
    })
  const rms = (audio: ReadonlyArray<Float32Array>, from: number, to: number) => {
    const part = (audio[0] ?? new Float32Array(0)).slice(Math.round(from * sampleRate), Math.round(to * sampleRate))
    return Math.sqrt(part.reduce((sum, sample) => sum + sample * sample, 0) / part.length)
  }

  it.effect("leave each role its own when the nest's master insert changes nothing", () =>
    Effect.gen(function* () {
      const roles = Effect.all([Sound.play(tone("a", 440)), Sound.play(tone("m", 660, "music"))])
      // The film's music muted: what's left is the nest's effects, as without the master's insert.
      const muted = Mix.fadeScoped("music", { to: 0 })
      const plain = yield* nestedIn(roles, muted)
      const inserted = yield* nestedIn(Effect.andThen(roles, Mix.insertScoped("master", Mix.width(1))), muted)
      expect(rms(inserted, 0.5, 3.5)).toBeCloseTo(rms(plain, 0.5, 3.5), 4)
    }),
  )

  it.effect("ring on through the insert's window after the nest's sound ends, as the film's own do", () =>
    Effect.gen(function* () {
      // A 5 ms burst at 20 Hz through a 20 Hz low-pass that lasts a second: it rings on after the burst.
      const burst = Sound.synth("burst", { length: "5 millis", render: (t) => Math.sin(2 * Math.PI * 20 * t) })
      const short = Effect.gen(function* () {
        yield* Effect.sleep("0.1 seconds")
        yield* Effect.all([Sound.play(burst), Effect.sleep("0.9 seconds")], { concurrency: "unbounded" }).pipe(
          Mix.insert("effects", [Mix.lowpass(20)]),
        )
      })
      const inFilm = yield* mixed(short)
      const inNest = yield* nestedIn(short)
      expect(inFilm.level(0.15, 0.9)).toBeGreaterThan(1e-5)
      expect(rms(inNest, 0.15, 0.9) / inFilm.level(0.15, 0.9)).toBeCloseTo(1, 2)
    }),
  )

  it.effect("swing from where the insert starts, not from where the nest's first sound does", () =>
    Effect.gen(function* () {
      const late = Effect.gen(function* () {
        yield* Mix.insertScoped("effects", Mix.tremolo({ frequency: 1, depth: 1 }))
        yield* Effect.sleep("0.5 seconds")
        yield* Sound.play(tone("a", 440))
      })
      const inFilm = yield* mixed(late)
      const inNest = yield* nestedIn(late)
      expect(rms(inNest, 0.51, 0.6)).toBeCloseTo(inFilm.level(0.51, 0.6), 3)
    }),
  )
})

describe("a change after one that overshoots", () => {
  it("ramps from what's heard, inside the range", () => {
    const { curve } = curveOf(
      [
        { start: 0, end: 5, to: 1, over: 1, easing: Easing.backOut, release: 0 },
        { start: 0.6, end: 5, to: 0, over: 1, release: 0 },
      ],
      panScale,
    )
    expect(curve?.(0.7)).toBeCloseTo(0.9, 6)
  })
})
