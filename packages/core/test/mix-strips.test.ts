import { describe, expect, it } from "@effect/vitest"
import { Effect, Exit, Option, type Scope } from "effect"
import { Film, Footage, Mix, Moment, Sound, Speech, Video } from "corte-video"
import { soundtrack } from "../src/audio/placements.ts"
import { integrated } from "@corte/audio/Loudness"
import { mix, mixApart } from "../src/audio/soundtrack.ts"
import { sampleRate } from "@corte/audio/Signal"
import { services } from "../../../tests/support.ts"

// Groups and voices as strips: what goes through a group summed on it, through its filters, gain and
// pan, and out as its role; a voice's lines summed on its strip the same way, out through its group
// or as dialogue; and the changes the timeline makes to either, from their own.

const video = { width: 20, height: 20, fps: 10 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })

/** A steady sine, quiet enough that the film's limiter leaves it alone. */
const tone = (name: string, frequency: number, role: "effects" | "music" | "dialogue" = "effects") =>
  Sound.synth(name, { length: "4 seconds", role, render: (t) => 0.1 * Math.sin(2 * Math.PI * frequency * t) })

/** A voice that says anything as a steady sine, `seconds` long. */
const saying = (seconds = 1) => ({
  speak: (lines: ReadonlyArray<Speech.Voice.Line>) =>
    Effect.succeed(
      lines.map(() =>
        Speech.wav({
          sampleRate: 48_000,
          channels: [
            Float32Array.from(
              { length: Math.round(48_000 * seconds) },
              (_, index) => 0.1 * Math.sin((2 * Math.PI * 300 * index) / 48_000),
            ),
          ],
        }),
      ),
    ),
})

class Narrator extends Speech.Voice<Narrator>()("strips/Narrator") {}
class Quiet extends Speech.Voice<Quiet>()("strips/Quiet", { gain: 0.5 }) {}
class Left extends Speech.Voice<Left>()("strips/Left", { pan: -1 }) {}

/** The root of the mean square of `samples` from one second to another. */
const rms = (samples: Float32Array | undefined, from: number, to: number) => {
  const [first, last] = [Math.round(from * sampleRate), Math.round(to * sampleRate)]
  let sum = 0
  for (let index = first; index < last; index++) sum += (samples?.[index] ?? 0) ** 2
  return Math.sqrt(sum / (last - first))
}

/** The loudness of a mix from one second to another. */
const lufsOf = (audio: ReadonlyArray<Float32Array>, from: number, to: number) =>
  integrated(audio.map((samples) => samples.slice(Math.round(from * sampleRate), Math.round(to * sampleRate))))

/** A film of one shot of `program`, four seconds long, laid out and mixed, and apart. */
const mixed = <E>(program: Effect.Effect<unknown, E, Film.Timeline | Scope.Scope | Narrator | Quiet | Left>) =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(
      Film.make({
        video,
        captions: { linger: "0 seconds" },
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* program
              yield* Film.until(Moment.makeUnsafe("4 seconds"))
            }),
          ),
      }).pipe(Film.provide([Narrator.toLayer(saying(3)), Quiet.toLayer(saying(3)), Left.toLayer(saying(3))])),
      undefined,
    )
    const layout = prepared.layout ?? (yield* Effect.die("no layout"))
    const made = soundtrack(layout, prepared.video.fps)
    const audio = mix({ ...made, video: prepared.video })
    const apart = mixApart({ ...made, video: prepared.video })
    return { timing: layout.timing, warnings: prepared.warnings, captions: prepared.captions, audio, apart }
  }).pipe(Effect.provide(services))

const failure = <A, E>(exit: Exit.Exit<A, E>) => (Exit.isFailure(exit) ? String(exit.cause) : "succeeded")

describe("a group", () => {
  it.effect("sums what goes through it, through its filters, and out as its role", () =>
    Effect.gen(function* () {
      const Loud = Mix.group("Loud", { role: "music", filters: [Mix.loudness(-30)] })
      const both = Effect.all([
        Sound.play(tone("a", 440), { through: Loud }),
        Sound.play(tone("b", 550), { through: Loud }),
      ])
      const { timing, audio } = yield* mixed(both)
      // Brought to -30 LUFS together, not each: both at -30 would be 3 dB louder.
      expect(lufsOf(audio, 0.5, 3.5)).toBeCloseTo(-30, 1)
      expect(timing.sounds.map(({ role, group }) => [role, group])).toEqual([
        ["music", "Loud"],
        ["music", "Loud"],
      ])
      expect(timing.strips).toEqual([
        { _tag: "Group", name: "Loud", role: "music", gain: 1, pan: 0, filters: [{ _tag: "Loudness", lufs: -30 }] },
      ])
    }),
  )

  it.effect("turns and pans the sum by its own gain and pan", () =>
    Effect.gen(function* () {
      const plain = yield* mixed(Sound.play(tone("a", 440)))
      const Half = Mix.group("Half", { role: "effects", gain: 0.5, pan: 1 })
      const { audio } = yield* mixed(Sound.play(tone("a", 440), { through: Half }))
      const [left, right] = audio
      // All of it to the right, by the stereo law a role's sum is panned by, at half.
      expect(rms(left, 0.5, 3.5)).toBeCloseTo(0, 6)
      expect(rms(right, 0.5, 3.5)).toBeCloseTo(plain.audio[0] === undefined ? 0 : rms(plain.audio[0], 0.5, 3.5), 4)
    }),
  )

  it.effect("sends an effect through a dialogue group to the dialogue stem", () =>
    Effect.gen(function* () {
      const Room = Mix.group("Room", { role: "dialogue" })
      const { apart } = yield* mixed(Sound.play(tone("a", 440, "effects"), { through: Room }))
      expect(rms(apart.voice[0], 0.5, 3.5)).toBeGreaterThan(0.01)
      expect(rms(apart.under[0], 0.5, 3.5)).toBeCloseTo(0, 6)
    }),
  )

  it.effect("is changed as a role is, from its own gain, and back to it", () =>
    Effect.gen(function* () {
      const Half = Mix.group("Half", { role: "effects", gain: 0.5 })
      const { audio, timing } = yield* mixed(
        Effect.gen(function* () {
          yield* Sound.play(tone("a", 440), { through: Half })
          yield* Effect.sleep("1 second").pipe(Mix.fade(Half, { to: 0 }))
        }),
      )
      expect(timing.changes.map(({ target }) => target)).toEqual([{ _tag: "Group", name: "Half" }])
      expect(rms(audio[0], 0.1, 0.9)).toBeCloseTo(0, 6)
      const plain = yield* mixed(Sound.play(tone("a", 440)))
      expect(rms(audio[0], 1.5, 3.5) / rms(plain.audio[0], 1.5, 3.5)).toBeCloseTo(0.5, 3)
    }),
  )

  it.effect("warns of a change to its own gain, which changes nothing", () =>
    Effect.gen(function* () {
      const Half = Mix.group("Half", { role: "effects", gain: 0.5 })
      const { timing, warnings } = yield* mixed(
        Effect.gen(function* () {
          yield* Sound.play(tone("a", 440), { through: Half })
          yield* Effect.sleep("1 second").pipe(Mix.fade(Half, { to: 0.5 }))
        }),
      )
      expect(timing.problems).toContainEqual(
        expect.objectContaining({
          _tag: "ChangeChangesNothing",
          target: { _tag: "Group", name: "Half" },
          because: "setsWhatIsInForce",
        }),
      )
      expect(warnings.map(({ message }) => message).join("\n")).toContain(`Mix.fade on the group "Half"`)
    }),
  )

  it.effect("is one a name: two of one name fail the layout", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        mixed(
          Effect.all([
            Sound.play(tone("a", 440), { through: Mix.group("Hall", { role: "effects" }) }),
            Sound.play(tone("b", 550), { through: Mix.group("Hall", { role: "effects" }) }),
          ]),
        ),
      )
      expect(failure(exit)).toContain(`Two different groups are named "Hall"`)
    }),
  )

  it.effect("refuses its own filter whose knob moves, its gain below 0, and a role with it", () =>
    Effect.gen(function* () {
      const moving = Mix.group("Sweep", {
        role: "music",
        filters: [
          Mix.lowpass([
            ["0 seconds", 400],
            ["1 second", 800],
          ]),
        ],
      })
      const sweep = yield* Effect.flip(mixed(Sound.play(tone("a", 440), { through: moving })))
      expect(String(sweep)).toContain(`The group "Sweep" has a filter whose knob moves`)
      const below = yield* Effect.flip(
        mixed(Sound.play(tone("a", 440), { through: Mix.group("Below", { role: "music", gain: -1 }) })),
      )
      expect(String(below)).toContain(`The group "Below" at a gain of -1`)
      const both = yield* Effect.flip(
        mixed(
          // @ts-expect-error a role or a group, not both
          Sound.play(tone("a", 440), { role: "music", through: Mix.group("Both", { role: "effects" }) }),
        ),
      )
      expect(String(both)).toContain(`as music and through a group: it goes out as the group's role`)
    }),
  )
})

describe("a voice as a strip", () => {
  it.effect("turns and pans its lines by its own gain and pan", () =>
    Effect.gen(function* () {
      const plain = yield* mixed(Narrator.say("Hi."))
      const quiet = yield* mixed(Quiet.say("Hi."))
      expect(rms(quiet.audio[0], 0.5, 2.5) / rms(plain.audio[0], 0.5, 2.5)).toBeCloseTo(0.5, 3)
      // All to the left by the stereo law its sum is panned by, as a role's and a group's: both ears' in one.
      const left = yield* mixed(Left.say("Hi."))
      expect(rms(left.audio[1], 0.5, 2.5)).toBeCloseTo(0, 6)
      expect(rms(left.audio[0], 0.5, 2.5)).toBeCloseTo(2 * rms(plain.audio[0], 0.5, 2.5), 3)
      expect(quiet.timing.strips).toEqual([{ _tag: "Voice", voice: "strips/Quiet", gain: 0.5, pan: 0, filters: [] }])
    }),
  )

  it.effect("keeps a line as it was when another line of its voice is panned on its own", () =>
    Effect.gen(function* () {
      const alone = yield* mixed(Left.say("One."))
      const revised = yield* mixed(
        Effect.gen(function* () {
          yield* Left.say("One.", { wait: false })
          yield* Effect.sleep("3.2 seconds")
          yield* Left.say("Two.", { pan: 0.5, wait: false })
        }),
      )
      expect(rms(revised.audio[0], 0.5, 2.5)).toBeCloseTo(rms(alone.audio[0], 0.5, 2.5), 6)
    }),
  )

  it.effect("is changed while an effect runs, every line it says, and back to its own", () =>
    Effect.gen(function* () {
      const { audio, timing } = yield* mixed(
        Effect.gen(function* () {
          yield* Quiet.say("Hi.", { wait: false })
          yield* Effect.sleep("1 second").pipe(Mix.fade(Quiet, { to: 0 }))
        }),
      )
      expect(timing.changes.map(({ target }) => target)).toEqual([{ _tag: "Voice", voice: "strips/Quiet" }])
      expect(rms(audio[0], 0.1, 0.9)).toBeCloseTo(0, 6)
      const plain = yield* mixed(Narrator.say("Hi."))
      expect(rms(audio[0], 1.2, 2.8) / rms(plain.audio[0], 1.2, 2.8)).toBeCloseTo(0.5, 3)
    }),
  )

  it.effect("goes through its group, or a line's own, and stays dialogue", () =>
    Effect.gen(function* () {
      const Radio = Mix.group("Radio", { role: "dialogue", filters: [Mix.highpass(1000)] })
      class Pilot extends Speech.Voice<Pilot>()("strips/Pilot", { through: Radio }) {}
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          timeline: () =>
            Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Pilot.say("Over.")
                yield* Narrator.say("Copy.", { through: Radio })
              }),
            ),
        }).pipe(Film.provide([Pilot.toLayer(saying()), Narrator.toLayer(saying())])),
        undefined,
      ).pipe(Effect.provide(services))
      const timing = prepared.layout.timing
      expect(timing.lines.map(({ voice, group }) => [voice, group])).toEqual([
        ["strips/Pilot", "Radio"],
        ["strips/Narrator", "Radio"],
      ])
      // A 300 Hz voice through a highpass at 1,000 Hz is all but gone.
      const layout = prepared.layout ?? (yield* Effect.die("no layout"))
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      expect(rms(audio[0], 0.2, 0.8)).toBeLessThan(0.01)
    }),
  )

  it.effect("refuses a line through a group that isn't dialogue", () =>
    Effect.gen(function* () {
      const Band = Mix.group("Band", { role: "music" })
      // @ts-expect-error a voice goes through dialogue groups only
      const error = yield* Effect.flip(mixed(Narrator.say("Hi.", { through: Band })))
      expect(String(error)).toContain(`through the group "Band", which goes out as music`)
    }),
  )
})

describe("a strip in a nest", () => {
  it.effect("is the nest's: its changes in the nest's time, its own place wherever it's played", () =>
    Effect.gen(function* () {
      const Half = Mix.group("Half", { role: "effects", gain: 0.5 })
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest(
                "inner",
                Film.shot(
                  Black,
                  Effect.gen(function* () {
                    yield* Sound.play(tone("a", 440), { through: Half })
                    yield* Effect.sleep("2 seconds").pipe(Mix.fade(Half, { to: 0 }))
                    yield* Effect.sleep("2 seconds")
                  }),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  // Twice as fast: the nest's first two seconds are the film's first.
                  const clip = yield* Footage.play(inner, { rate: 2 })
                  yield* Film.until(clip.end)
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const layout = prepared.layout ?? (yield* Effect.die("no layout"))
      const inner = layout.nests.get("inner")?.timing
      expect(inner?.sounds[0]?.group).toBe("Half")
      expect(layout.timing.nests[0]?.rate).toBe(2)
      expect(inner?.strips).toEqual([{ _tag: "Group", name: "Half", role: "effects", gain: 0.5, pan: 0, filters: [] }])
      const audio = mix({ ...soundtrack(layout, prepared.video.fps), video: prepared.video })
      expect(rms(audio[0], 0.1, 0.9)).toBeCloseTo(0, 6)
      expect(rms(audio[0], 1.1, 1.9)).toBeGreaterThan(0.01)
    }),
  )
})

describe("a change nothing goes through", () => {
  it.effect("is warned of on a group, and on a voice whose lines are said in a nest", () =>
    Effect.gen(function* () {
      const Hall = Mix.group("Hall", { role: "effects" })
      const { timing, warnings } = yield* mixed(
        Effect.gen(function* () {
          yield* Sound.play(tone("a", 440))
          yield* Effect.sleep("1 second").pipe(Mix.fade(Hall, { to: 0 }))
          yield* Effect.sleep("1 second").pipe(Mix.fade(Narrator, { to: 0 }))
        }),
      )
      expect(
        timing.problems.flatMap((problem) =>
          problem._tag === "ChangeChangesNothing" ? [[problem.target, problem.because]] : [],
        ),
      ).toEqual([
        [{ _tag: "Group", name: "Hall" }, "nothingGoesThrough"],
        [{ _tag: "Voice", voice: "strips/Narrator" }, "nothingGoesThrough"],
      ])
      expect(warnings.map(({ message }) => message).join("\n")).toContain("change it inside the nest")
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest("inner", Film.shot(Black, Narrator.say("Inside.")), {
                size: { width: 20, height: 20 },
              })
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  yield* Mix.fadeScoped(Narrator, { to: 0 })
                  const clip = yield* Footage.play(inner)
                  yield* Film.until(clip.end)
                }),
              )
            }),
        }).pipe(Film.provide([Narrator.toLayer(saying())])),
        undefined,
      ).pipe(Effect.provide(services))
      expect(prepared.layout.timing.problems).toContainEqual(
        expect.objectContaining({ _tag: "ChangeChangesNothing", because: "nothingGoesThrough" }),
      )
    }),
  )

  it.effect("isn't warned of while what went through it rings on, in its echo or reverb", () =>
    Effect.gen(function* () {
      const Hall = Mix.group("Hall", { role: "effects", filters: [Mix.echo({ delay: "0.3 seconds", decay: 0.5 })] })
      const Dry = Mix.group("Dry", { role: "effects" })
      const blip = Sound.synth("blip", { length: "0.1 seconds", render: (t) => 0.1 * Math.sin(2 * Math.PI * 440 * t) })
      const { timing } = yield* mixed(
        Effect.gen(function* () {
          yield* Sound.play(blip, { through: Hall })
          yield* Sound.play(blip, { through: Dry })
          yield* Effect.sleep("0.4 seconds")
          yield* Effect.sleep("0.3 seconds").pipe(Mix.fade(Hall, { to: 0 }), Mix.fade(Dry, { to: 0 }))
        }),
      )
      expect(
        timing.problems.flatMap((problem) => (problem._tag === "ChangeChangesNothing" ? [problem.target] : [])),
      ).toEqual([{ _tag: "Group", name: "Dry" }])
    }),
  )

  it.effect("reports an abrupt return instead of an idle change while a source is playing", () =>
    Effect.gen(function* () {
      const Hall = Mix.group("Hall", { role: "effects" })
      const { timing } = yield* mixed(
        Effect.gen(function* () {
          yield* Sound.play(tone("a", 440), { through: Hall })
          yield* Effect.sleep("1 second").pipe(Mix.fade(Hall, { to: 0 }))
        }),
      )
      expect(timing.problems).toEqual([
        {
          _tag: "MuteReleased",
          target: { _tag: "Group", name: "Hall" },
          start: Moment.zero,
          at: Moment.makeUnsafe("1 second"),
          until: Moment.makeUnsafe("4 seconds"),
          source: { _tag: "Sound", index: 0 },
        },
      ])
    }),
  )
})

describe("Mix.stop", () => {
  const Hall = Mix.group("Hall", { role: "music" })
  const bell = Sound.synth("bell", {
    length: "3 seconds",
    points: { strike: "2 seconds" },
    render: (t) => 0.1 * Math.sin(2 * Math.PI * 440 * t),
  })

  it.effect(
    "cuts playing sounds, loops and an existing fade without moving it earlier or cancelling future starts",
    () =>
      Effect.gen(function* () {
        const { timing, audio } = yield* mixed(
          Effect.gen(function* () {
            const first = yield* Sound.play(bell, { through: Hall, fadeOut: "1 second" })
            const loop = yield* Sound.loop(bell, { through: Hall, fadeOut: "1 second" })
            yield* Sound.play(bell, { through: Hall, offset: "2 seconds", length: "1 second" })
            yield* Effect.sleep("0.5 seconds")
            yield* loop.stop
            yield* Effect.forkScoped(Effect.andThen(Effect.sleep("0.5 seconds"), Mix.stop(Hall)))
            expect(Option.isNone(yield* first.heard("strike"))).toBe(true)
            expect(yield* Film.now).toEqual(Moment.makeUnsafe("1 second"))
            expect(yield* first.ended).toEqual(yield* Film.now)
            yield* first.stop
            yield* Mix.stop(Hall)
          }),
        )
        expect(timing.sounds.map((s) => [Moment.toSeconds(s.end), s.ringsTo && Moment.toSeconds(s.ringsTo)])).toEqual([
          [1, undefined],
          [0.5, 1],
          [3, undefined],
        ])
        expect(rms(audio[0], 0.9, 1)).toBeGreaterThan(rms(audio[0], 2.1, 2.9))
        expect(rms(audio[0], 1, 2)).toBe(0)
        expect(rms(audio[0], 2.1, 2.9)).toBeGreaterThan(0.04)
      }),
  )

  it.effect(
    "cuts previous echoes, including from finished sources, and preserves the same instant's next play and fader",
    () =>
      Effect.gen(function* () {
        const Room = Mix.group("Room", { role: "music", filters: [Mix.echo({ delay: "0.5 seconds", decay: 0.5 })] })
        const { audio } = yield* mixed(
          Effect.gen(function* () {
            yield* Mix.fadeScoped(Room, { to: 0.5 })
            yield* Sound.play(bell, { through: Room, length: "0.1 seconds" })
            yield* Effect.sleep("0.25 seconds")
            yield* Sound.play(bell, { through: Room })
            yield* Mix.stop(Room)
            yield* Sound.play(bell, { through: Room, length: "0.1 seconds" })
          }),
        )
        const dry = rms(audio[0], 0, 0.1)
        expect(dry).toBeGreaterThan(0.02)
        expect(rms(audio[0], 0.25, 0.35)).toBeCloseTo(dry, 5)
        expect(rms(audio[0], 0.5, 0.6)).toBe(0)
        expect(rms(audio[0], 0.75, 0.85)).toBeCloseTo(dry * 0.5, 5)
      }),
  )

  it.effect("wakes a speaking voice and ends its caption at the stop", () =>
    Effect.gen(function* () {
      const Radio = Mix.group("Radio", { role: "dialogue" })
      const { timing, captions, audio } = yield* mixed(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.andThen(Effect.sleep("0.5 seconds"), Mix.stop(Radio)))
          const line = yield* Narrator.say("One two three", { through: Radio, fadeOut: "1 second" })
          expect(yield* Film.now).toEqual(Moment.makeUnsafe("0.5 seconds"))
          expect(yield* line.ended).toEqual(yield* Film.now)
        }),
      )
      expect(timing.lines[0]?.end).toEqual(Moment.makeUnsafe("0.5 seconds"))
      expect(captions[0]?.endFrame).toBe(5)
      expect(rms(audio[0], 0.2, 0.4)).toBeCloseTo(0.05, 4)
      expect(rms(audio[0], 0.5, 3)).toBe(0)
    }),
  )

  it.effect("leaves a nest's group alone and identifies the nest when its role comes back", () =>
    Effect.gen(function* () {
      const { timing, audio } = yield* mixed(
        Effect.gen(function* () {
          const inner = yield* Film.nest(
            "recording",
            Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Sound.play(bell, { through: Hall })
                yield* Effect.sleep("2 seconds")
                yield* Mix.stop(Hall)
                yield* Effect.sleep("1 second")
              }),
            ),
            { size: video },
          )
          yield* Sound.play(bell, { through: Hall })
          yield* Footage.play(inner, { rate: 2 })
          yield* Effect.sleep("0.25 seconds")
          yield* Mix.stop(Hall)
          yield* Effect.sleep("0.25 seconds").pipe(Mix.fade("music", { to: 0 }))
        }),
      )
      expect(timing.problems).toContainEqual({
        _tag: "MuteReleased",
        target: "music",
        source: { _tag: "Nest", index: 0 },
        start: Moment.makeUnsafe("0.25 seconds"),
        at: Moment.makeUnsafe("0.5 seconds"),
        until: Moment.makeUnsafe("1 second"),
      })
      expect(rms(audio[0], 0.6, 0.9)).toBeGreaterThan(0.01)
      expect(rms(audio[0], 1.1, 1.5)).toBe(0)
    }),
  )

  it.effect("identifies repeated placements and ignores stopped, still muted and gradually released sources", () =>
    Effect.gen(function* () {
      const { timing, warnings } = yield* mixed(
        Effect.gen(function* () {
          yield* Sound.play(bell, { through: Hall })
          yield* Effect.sleep("0.25 seconds")
          const mute = yield* Mix.fadeScoped(Hall, { to: 0 })
          yield* Sound.play(bell, { through: Hall })
          yield* Effect.sleep("0.25 seconds")
          yield* mute.stop
          yield* Effect.sleep("0.1 seconds")
          yield* Effect.sleep("0.25 seconds").pipe(Mix.fade(Hall, { to: 0, release: "0.2 seconds" }))
          yield* Mix.fadeScoped("master", { to: 0 })
          yield* Effect.sleep("0.5 seconds").pipe(Mix.fade(Hall, { to: 0 }))
          yield* Effect.gen(function* () {
            yield* Effect.sleep("0.2 seconds")
            yield* Mix.stop(Hall)
          }).pipe(Mix.fade(Hall, { to: 0 }))
        }),
      )
      expect(
        timing.problems.flatMap((p) =>
          p._tag === "MuteReleased" ? [[p.source.index, Moment.toSeconds(p.at), Moment.toSeconds(p.until)]] : [],
        ),
      ).toEqual([
        [0, 0.5, 1.55],
        [1, 0.5, 1.55],
      ])
      expect(warnings.some(({ message }) => message.includes('Sound #1 "bell"') && message.includes("Mix.stop"))).toBe(
        true,
      )
    }),
  )
})

describe("the types of a strip", () => {
  it("take a group or a voice where a change goes, and keep a nest's clip out of groups", () => {
    const Hall = Mix.group("Hall", { role: "music" })
    const targets: ReadonlyArray<Mix.Target> = ["music", "master", Hall, Narrator]
    expect(targets).toHaveLength(4)
    // @ts-expect-error a role cannot be stopped
    expect(Effect.isEffect(Mix.stop("music"))).toBe(true)
    // @ts-expect-error a voice class cannot be stopped
    expect(Effect.isEffect(Mix.stop(Narrator))).toBe(true)
    // @ts-expect-error a nest goes out as the roles inside it
    const through: Footage.NestPlayOptions = { through: Hall }
    expect(through).toBeDefined()
  })
})

describe("sidechain compression", () => {
  it("keeps sidechains on strips and separates their controls from the ordinary compressor", () => {
    const options = { sidechain: "dialogue", amount: 0.5 } as const
    // @ts-expect-error the amount belongs to the ordinary compressor
    Mix.compress(options)
    // @ts-expect-error the master is downstream of every strip
    Mix.compress({ sidechain: "master" })
    // @ts-expect-error a clip filter cannot depend on another strip
    const filter: Mix.Filter = Mix.compress({ sidechain: "music" })
    expect(filter).toBeDefined()
  })

  it.effect("processes a sidechain in order with the other filters in a scoped insert", () =>
    Effect.gen(function* () {
      const scene = Effect.gen(function* () {
        yield* Sound.play(tone("bed", 220, "music"))
        yield* Sound.play(tone("key", 440, "dialogue"))
        yield* Effect.sleep("1 second")
        const insert = yield* Mix.insertScoped("music", [
          Mix.highpass(60),
          Mix.compress({ sidechain: "dialogue", threshold: -40 }),
          Mix.lowpass(1200),
        ])
        yield* Effect.sleep("2 seconds")
        yield* insert.stop
        yield* Effect.sleep("1 second")
      })
      const { apart } = yield* mixed(scene)
      const bed = rms(apart.under[0], 0.25, 0.75)
      expect(rms(apart.under[0], 1.5, 2.5)).toBeLessThan(bed * 0.5)
      expect(rms(apart.under[0], 3.25, 3.75)).toBeCloseTo(bed, 5)
    }),
  )

  it.effect("leaves the music alone by default and follows only the named voice", () =>
    Effect.gen(function* () {
      const scene = Effect.gen(function* () {
        yield* Sound.play(tone("bed", 220, "music"))
        yield* Narrator.say("Key")
        yield* Effect.sleep("1 second")
      })
      const plain = yield* mixed(scene)
      const bed = rms(plain.apart.under[0], 1, 2)
      expect(bed).toBeCloseTo(rms(plain.apart.under[0], 3.5, 3.9), 5)
      const other = yield* mixed(scene.pipe(Mix.insert("music", Mix.compress({ sidechain: Quiet, threshold: -40 }))))
      expect(rms(other.apart.under[0], 1, 2)).toBeCloseTo(bed, 5)
      const keyed = yield* mixed(scene.pipe(Mix.insert("music", Mix.compress({ sidechain: Narrator, threshold: -40 }))))
      expect(rms(keyed.apart.under[0], 1, 2)).toBeLessThan(bed * 0.5)
      expect(rms(keyed.apart.voice[0], 1, 2)).toBeCloseTo(rms(plain.apart.voice[0], 1, 2), 5)
    }),
  )
  it.effect("reads the key after its fader and bypasses the other sidechain on reciprocal routes", () =>
    Effect.gen(function* () {
      const scene = Effect.gen(function* () {
        yield* Sound.play(tone("bed", 220, "music"))
        yield* Sound.play(tone("voice", 440, "dialogue"))
        yield* Effect.sleep("2 seconds")
        yield* Effect.sleep("2 seconds").pipe(Mix.fade("dialogue", { to: 0 }))
      })
      const compressor = Mix.compress({ sidechain: "dialogue", threshold: -40, ratio: 5 })
      const one = yield* mixed(scene.pipe(Mix.insert("music", compressor)))
      const both = yield* mixed(
        scene.pipe(
          Mix.insert("music", compressor),
          Mix.insert("dialogue", Mix.compress({ sidechain: "music", threshold: -40 })),
        ),
      )
      expect(rms(both.apart.under[0], 1, 1.9)).toBeCloseTo(rms(one.apart.under[0], 1, 1.9), 5)
      expect(rms(both.apart.voice[0], 1, 1.9)).toBeLessThan(rms(one.apart.voice[0], 1, 1.9) * 0.5)
      expect(rms(one.apart.under[0], 1, 1.9)).toBeLessThan(rms(one.apart.under[0], 3.5, 3.9) * 0.5)
    }),
  )
  it.effect("validates controls during layout and keeps the same checks on scoped inserts", () =>
    Effect.gen(function* () {
      for (const bad of [
        { ratio: 0.5 },
        { threshold: 1 },
        { knee: -1 },
        { release: "0 seconds" },
        { attack: "-5 millis" },
      ] as const) {
        const exit = yield* Effect.exit(
          mixed(Mix.insertScoped("music", Mix.compress({ sidechain: "dialogue", ...bad }))),
        )
        expect(failure(exit)).toContain(Object.keys(bad)[0]!)
      }
    }),
  )
})
