import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Equal, Exit, Option, Random, Schema, Stream } from "effect"
import { Atom } from "effect/reactivity"
import { Component, UiAtom } from "effect/ui"
import { Cut, Film, Mix, Moment, Sound, Tempo, Video } from "corte-video"

// A film's timeline laid out, without drawing: when every shot and sound starts and ends.

const at = (seconds: number) => Moment.makeUnsafe(Duration.seconds(seconds))
const seconds = (moment: Moment.Moment) => Moment.toSeconds(moment)

const Ball = Video.view({
  name: "Ball",
  props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
  view: (h) => h.group(),
})
const Title = Video.view({ name: "Title", props: Schema.Struct({ text: Schema.String }), view: (h) => h.group() })
const Black = Video.view({ name: "Black", view: (h) => h.group() })

const thud = Sound.synth("thud", { length: "0.4 seconds", points: { hit: "100 millis" }, render: () => 0 })
const bed = Sound.synth("bed", { length: "8 seconds", role: "music", render: () => 0 })
const kick = Sound.synth("kick", { length: "100 millis", render: () => 0 })

const fall = Film.shot(
  Ball,
  Effect.gen(function* () {
    yield* Effect.sleep("1 second")
    const drop = yield* Film.now
    yield* Effect.sleep("0.6 seconds")
    const land = yield* Film.now
    yield* Sound.play(thud, { sync: "hit" })
    yield* Effect.sleep("1 second")
    return { drop, land }
  }),
)

describe("Film.layout", () => {
  it.effect("places a shot as long as its program, with what it returned as its view's props", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(Effect.asVoid(fall))
      expect(seconds(timing.end)).toBe(2.6)
      const [shot] = timing.shots
      expect(shot).toMatchObject({ _tag: "Props", key: "Ball", view: "Ball" })
      expect(seconds(shot!.start)).toBe(0)
      expect(seconds(shot!.end)).toBe(2.6)
      // Recorded encoded, with the view's Schema: moments as their flicks.
      expect(shot?._tag === "Props" && shot.props).toEqual({ drop: at(1).flicks, land: at(1.6).flicks })
      // The thud's hit lands when the ball does.
      const [sound] = timing.sounds
      expect(sound).toMatchObject({ sound: "thud", role: "effects", loop: false })
      expect(seconds(sound!.start)).toBe(1.5)
      expect(seconds(sound!.end)).toBe(1.9)
      // It runs on film time's clock, whatever the test's is: `it.effect` brings a TestClock.
    }),
  )

  it.effect("chains shots, and gives a later one a moment from an earlier one", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(
        Effect.gen(function* () {
          yield* Sound.loop(bed, { gain: 0.4 })
          yield* Film.shot(Title, Effect.as(Effect.sleep("0.8 seconds"), { text: "Una pelota" }))
          const { land } = yield* fall
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              // One clock: a moment from another shot is the same film moment here.
              expect(Moment.isLessThan(land, yield* Film.now)).toBe(true)
              yield* Effect.sleep("0.5 seconds")
            }),
            { enter: { kind: "fade", over: Duration.millis(400) } },
          )
        }),
      )
      expect(timing.shots.map((shot) => [shot.key, seconds(shot.start), seconds(shot.end)])).toEqual([
        ["Title", 0, 0.8],
        ["Ball", 0.8, 3.4],
        ["Black", 3.4, 3.9],
      ])
      expect(timing.shots[2]?.enter?.kind).toBe("fade")
      // The bed, started outside every shot, plays until the film ends.
      const looped = timing.sounds.find((sound) => sound.sound === "bed")
      expect(looped).toMatchObject({ loop: true, gain: 0.4 })
      expect(seconds(looped!.end)).toBe(3.9)
      expect(timing.problems).toEqual([])
    }),
  )

  it.effect("shares a shot's value under an Effect UI key, with a view that takes no props", () =>
    Effect.gen(function* () {
      const Fall = Component.sharedKey({ name: "FallProvider", schema: Schema.Struct({ land: Moment.Moment }) })
      const Shadow = Video.view({ name: "Shadow", reads: { fall: Fall }, view: (h) => h.group() })
      const Stage = Video.view({ name: "Stage", view: (h) => Shadow(h, {}) })
      const { timing } = yield* Film.layout(
        Effect.asVoid(Film.shot(Stage, Effect.as(Effect.sleep("1 second"), { land: at(0.5) }), { shares: Fall })),
      )
      expect(timing.shots[0]).toMatchObject({ _tag: "Shares", view: "Stage", shares: "FallProvider" })
      expect(timing.shots[0]?._tag === "Shares" && timing.shots[0].value).toEqual({ land: at(0.5).flicks })
      // Its view is found as any other, with no props.
      expect(
        Option.map(Cut.find(Cut.fromTiming(timing, Moment.FrameRate.make(30)), Stage), ({ key, props }) => [
          key,
          props,
        ]),
      ).toEqual(Option.some(["Stage", {}]))
      const Mood = Component.sharedKey({ name: "MoodProvider", schema: Schema.Struct({ hue: Schema.Finite }) })
      const Moody = Video.view({ name: "Moody", reads: { mood: Mood }, view: (h) => h.group() })
      // An atom's key is read with no owner above it, from a registry no shot has.
      const count = UiAtom.share(Atom.make(0), { name: "Count", schema: Schema.Finite })
      const Counted = Video.view({ name: "Counted", reads: { count }, view: (h) => h.group() })
      const misuses = [
        // @ts-expect-error A shot that shares draws a view without props.
        Film.shot(Title, Effect.succeed({ land: at(0) }), { shares: Fall }),
        // @ts-expect-error A view that reads a key needs a shot that shares it.
        Film.shot(Shadow, Effect.void),
        // @ts-expect-error A shot's view reads only the key its shot shares.
        Film.shot(Moody, Effect.succeed({ land: at(0) }), { shares: Fall }),
        // @ts-expect-error A view that reads an atom needs a registry, which no shot has.
        Film.shot(Counted, Effect.void),
      ]
      expect(misuses).toHaveLength(4)
    }),
  )

  it.effect("puts a sound's point where it's asked, and waits for one", () =>
    Effect.gen(function* () {
      const drop = Sound.synth("drop", {
        length: "6 seconds",
        role: "music",
        points: { drop: "4 seconds" },
        render: () => 0,
      })
      const { timing } = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            const track = yield* Sound.play(drop)
            yield* Film.until(track.at("drop"))
            expect(seconds(yield* Film.now)).toBe(4)
            const late = yield* Sound.play(thud, { offset: "-200 millis" })
            yield* Effect.sleep("0.1 seconds")
            yield* late.stop
            yield* Effect.sleep("0.5 seconds")
          }),
        ),
      )
      expect(timing.sounds.map((sound) => [sound.sound, seconds(sound.start), seconds(sound.end)])).toEqual([
        ["drop", 0, 6],
        ["thud", 3.8, 4.1],
      ])
      // A music bed longer than the film is cut without a word; an effect past it would be reported.
      expect(timing.problems).toEqual([])
      // @ts-expect-error A point the sound doesn't name.
      const chorus = Sound.play(drop, { sync: "chorus" })
      expect(Effect.isEffect(chorus)).toBe(true)
      // @ts-expect-error `start` and `end` are every sound's own.
      Sound.synth("bad", { length: "1 second", points: { end: "1 second" }, render: () => 0 })
    }),
  )

  it.effect("stops a loop when its shot ends, and when it's told", () =>
    Effect.gen(function* () {
      const hum = Sound.synth("hum", { length: "1 second", role: "ambience", render: () => 0 })
      const { timing } = yield* Film.layout(
        Effect.gen(function* () {
          yield* Film.shot(Black, Effect.andThen(Sound.loop(hum), Effect.sleep("2 seconds")), { key: "one" })
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              const looping = yield* Sound.loop(hum)
              yield* Effect.sleep("0.5 seconds")
              yield* looping.stop
              yield* Effect.sleep("1 second")
            }),
            { key: "two" },
          )
        }),
      )
      expect(timing.sounds.map((sound) => [seconds(sound.start), seconds(sound.end)])).toEqual([
        [0, 2],
        [2, 2.5],
      ])
    }),
  )

  it.effect("keeps a tempo as a service: beats, bars, changes, and the lines of its grid", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            expect(Duration.toSeconds(yield* Tempo.beats(1))).toBe(0.5)
            expect(Duration.toSeconds(yield* Tempo.bars(1))).toBe(2)
            yield* Effect.sleep("0.3 seconds")
            yield* Tempo.next("beat")
            expect(seconds(yield* Film.now)).toBe(0.5)
            yield* Tempo.lines("beat", { orNow: true }).pipe(
              Stream.take(4),
              Stream.runForEach(() => Sound.play(kick)),
            )
            yield* Tempo.set({ bpm: 60 })
            // From a line, the next is the one after it: a bar at 60 bpm.
            yield* Tempo.next("bar")
            yield* Effect.sleep("1 second").pipe(Mix.fade("music", { to: 0.2, over: "1 second" }))
          }),
        ).pipe(Effect.provide(Tempo.layer({ bpm: 120 }))),
      )
      expect(timing.sounds.map((sound) => seconds(sound.start))).toEqual([0.5, 1, 1.5, 2])
      expect(timing.tempo.map(({ at, bpm }) => [seconds(at), bpm])).toEqual([
        [0, 120],
        [2, 60],
      ])
      expect(
        timing.changes.map((change) => [
          change._tag,
          change.target,
          seconds(change.start),
          seconds(change.end),
          change._tag === "Fade" ? change.to : undefined,
        ]),
      ).toEqual([["Fade", "music", 6, 7, 0.2]])
    }),
  )

  it.effect("cuts on the beat: a shot that waits for the next bar lasts a bar, from a downbeat too", () =>
    Effect.gen(function* () {
      const onTheBar = (key: string) => Film.shot(Black, Tempo.next("bar"), { key })
      const { timing } = yield* Film.layout(
        Effect.gen(function* () {
          yield* onTheBar("a")
          yield* onTheBar("b")
          yield* Film.shot(
            Black,
            // A kick on every beat until the shot's bar is over: waiting for a line never stalls on one.
            Effect.race(Effect.forever(Effect.andThen(Tempo.next("beat"), Sound.play(kick))), Tempo.next("bar")),
            { key: "c" },
          )
        }).pipe(Effect.provide(Tempo.layer({ bpm: 97 }))),
      )
      // 97 bpm puts its lines between flicks: each is at its nearest.
      const beat = (index: number) => Math.round((index * 60 * Moment.flicksPerSecond) / 97)
      expect(timing.shots.map((shot) => [shot.key, shot.start.flicks, shot.end.flicks])).toEqual([
        ["a", 0, beat(4)],
        ["b", beat(4), beat(8)],
        ["c", beat(8), beat(12)],
      ])
      expect(timing.sounds.map((sound) => sound.start.flicks)).toEqual([beat(9), beat(10), beat(11)])
    }),
  )

  it.effect("waits for the line it's on with orNow: at once on one, and otherwise for the next", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(
        Effect.gen(function* () {
          // On the film's first downbeat: no wait, then a bar.
          yield* Film.shot(
            Black,
            Effect.andThen(Tempo.next("bar", { orNow: true }), Effect.sleep(yield* Tempo.bars(1))),
            { key: "a" },
          )
          // On a downbeat again, after a bar: no wait, so it lasts a beat.
          yield* Film.shot(
            Black,
            Effect.andThen(Tempo.next("bar", { orNow: true }), Effect.sleep(yield* Tempo.beats(1))),
            { key: "b" },
          )
          // A beat past it: until the next downbeat, as without.
          yield* Film.shot(Black, Tempo.next("bar", { orNow: true }), { key: "c" })
        }).pipe(Effect.provide(Tempo.layer({ bpm: 97 }))),
      )
      const beat = (index: number) => Math.round((index * 60 * Moment.flicksPerSecond) / 97)
      expect(timing.shots.map((shot) => [shot.key, shot.start.flicks, shot.end.flicks])).toEqual([
        ["a", 0, beat(4)],
        ["b", beat(4), beat(5)],
        ["c", beat(5), beat(8)],
      ])
    }),
  )

  it.effect("takes a moment that slept whole bars from a line as on a line, at any tempo", () =>
    Effect.gen(function* () {
      // At 137 bpm a bar is 1.75... s: sleeping it lands a flick from where the line rounds to.
      const after = (wait: Effect.Effect<void, Film.InvalidValueError, Tempo.Tempo | Film.Timeline>) =>
        Effect.map(
          Film.layout(
            Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Effect.sleep(yield* Tempo.bars(1))
                yield* wait
              }),
            ),
          ).pipe(Effect.provide(Tempo.layer({ bpm: 137 }))),
          ({ timing }) => Math.round((Moment.toSeconds(timing.end) * 137) / 240),
        )
      expect(yield* after(Tempo.next("bar", { orNow: true }))).toBe(1)
      expect(yield* after(Tempo.next("bar"))).toBe(2)
    }),
  )

  it.effect("follows a change of tempo made while it waits, from another part of the timeline", () =>
    Effect.gen(function* () {
      let woke = Moment.zero
      const { timing } = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Effect.all(
              [
                Effect.repeat(Effect.andThen(Tempo.next("beat"), Sound.play(kick)), { times: 2 }),
                Effect.gen(function* () {
                  yield* Tempo.next("bar")
                  woke = yield* Film.now
                }),
                // At 60 bpm from 0.25 s: its downbeat is there, and the beats a second apart.
                Effect.andThen(Effect.sleep("0.25 seconds"), Tempo.set({ bpm: 60 })),
              ],
              { concurrency: 3 },
            )
            yield* Effect.sleep("0.5 seconds")
          }),
        ).pipe(Effect.provide(Tempo.layer({ bpm: 120 }))),
      )
      // The first beat after 0 was due at 0.5, and came at the change.
      expect(timing.sounds.map((sound) => seconds(sound.start))).toEqual([0.25, 1.25, 2.25])
      expect(seconds(woke)).toBe(0.25)
    }),
  )

  it.effect("keeps one tempo a film, and only one a film can keep", () =>
    Effect.gen(function* () {
      const reason = <R>(timeline: Effect.Effect<void, Film.InvalidValueError, R>) =>
        Effect.map(Effect.flip(Film.layout(timeline)), (error) => [error.reason._tag, error.message])
      // One it can't keep fails where it's provided: its Layer doesn't build.
      const beat = Film.shot(Black, Effect.andThen(Tempo.next("beat"), Tempo.next("beat")))
      const provided = (bpm: number, beatsPerBar?: number) =>
        Effect.map(Effect.flip(Film.layout(beat).pipe(Effect.provide(Tempo.layer({ bpm, beatsPerBar })))), (error) => [
          error._tag,
          error.message,
        ])
      expect(yield* provided(0)).toEqual([
        "InvalidValueError",
        "A tempo of 0 bpm and 4 beats a bar isn't one a film can keep",
      ])
      expect(yield* provided(90, 3.5)).toEqual([
        "InvalidValueError",
        "A tempo of 90 bpm and 3.5 beats a bar isn't one a film can keep",
      ])
      const changed = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Tempo.next("beat")
          yield* Tempo.set({ bpm: Number.POSITIVE_INFINITY })
          yield* Tempo.next("beat")
        }),
      )
      expect((yield* reason(changed.pipe(Effect.provide(Tempo.layer({ bpm: 120 })))))[0]).toBe("InvalidValueError")
      // Another tempo provided further in isn't a change of tempo: `Tempo.set` is.
      const nested = Film.shot(
        Black,
        Effect.andThen(Tempo.next("beat"), Effect.provide(Tempo.next("beat"), Tempo.layer({ bpm: 90 }))),
      )
      expect(yield* reason(nested.pipe(Effect.provide(Tempo.layer({ bpm: 120 }))))).toEqual([
        "InvalidValueError",
        'A film keeps one tempo: it started at 120 bpm and 4 beats a bar, and a part of it is provided 90 bpm and 4 beats a bar. Provide it once, and change it with Tempo.set (in the shot "Black", at 0.5 s)',
      ])
    }),
  )

  it.effect("lays out the same film the same way, random included", () =>
    Effect.gen(function* () {
      const random = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Effect.sleep(Duration.millis(Math.round((yield* Random.next) * 1000) + 1))
        }),
      )
      const first = yield* Film.layout(random)
      const second = yield* Film.layout(random)
      expect(Equal.equals(first.timing.end, second.timing.end)).toBe(true)
    }),
  )

  it.effect("fails with the reason a film can't be laid out", () =>
    Effect.gen(function* () {
      const reason = <R>(timeline: Effect.Effect<void, Film.InvalidValueError, R>) =>
        Effect.map(Effect.flip(Film.layout(timeline)), (error) => error.reason._tag)
      const second = Film.shot(Black, Effect.sleep("1 second"), { key: "second" })
      expect(yield* reason(Effect.andThen(Effect.sleep("1 second"), second))).toBe("NoPictureError")
      expect(
        yield* reason(
          Effect.asVoid(Effect.all([Film.shot(Black, Effect.sleep("1 second")), second], { concurrency: 2 })),
        ),
      ).toBe("ShotsOverlapError")
      expect(yield* reason(Film.shot(Black, Effect.void))).toBe("EmptyShotError")
      expect(
        yield* reason(
          Effect.andThen(Film.shot(Black, Effect.sleep("1 second")), Film.shot(Black, Effect.sleep("1 second"))),
        ),
      ).toBe("DuplicateShotError")
      const Other = Video.view({ name: "Black", view: (h) => h.group() })
      expect(
        yield* reason(
          Effect.andThen(
            Film.shot(Black, Effect.sleep("1 second")),
            Film.shot(Other, Effect.sleep("1 second"), { key: "x" }),
          ),
        ),
      ).toBe("DuplicateNameError")
      expect(
        yield* reason(
          Film.shot(Black, Effect.sleep("1 second"), { enter: { kind: "fade", over: Duration.millis(200) } }),
        ),
      ).toBe("NothingToTransitionFromError")
      expect(
        yield* reason(
          Effect.andThen(
            Film.shot(Black, Effect.sleep("1 second")),
            Film.shot(Black, Effect.sleep("1 second"), {
              key: "b",
              enter: { kind: "wipe", over: Duration.seconds(5) },
            }),
          ),
        ),
      ).toBe("TransitionTooLongError")
      expect(
        yield* reason(
          Effect.asVoid(
            Effect.race(
              Film.shot(Title, Effect.as(Effect.sleep("2 seconds"), { text: "never" })),
              Effect.sleep("1 second"),
            ),
          ),
        ),
      ).toBe("ShotCutShortError")
      expect(yield* reason(Film.shot(Black, Effect.never))).toBe("WaitsOutsideError")
      expect(yield* reason(Film.shot(Black, Effect.sleep(Duration.infinity)))).toBe("WaitsForeverError")
      expect(yield* reason(Film.shot(Black, Effect.sleep("7 hours")))).toBe("TooLongError")
      expect(yield* reason(Film.shot(Black, Effect.forever(Effect.void)))).toBe("StuckError")
      expect(yield* reason(Effect.andThen(Film.shot(Black, Effect.sleep("1 second")), Effect.interrupt))).toBe(
        "InterruptedError",
      )
      expect(
        yield* reason(
          Effect.andThen(Film.shot(Black, Effect.sleep("1 second")), Sound.play(thud, { gain: -1 })).pipe(
            Effect.asVoid,
          ),
        ),
      ).toBe("InvalidValueError")
      expect(
        yield* reason(Film.shot(Black, Effect.sleep("1 second").pipe(Mix.fade("music", { to: Number.NaN })))),
      ).toBe("InvalidValueError")
    }),
  )

  it.effect("ends a shot however its program does, and fails a film whose view lost its props", () =>
    Effect.gen(function* () {
      const reason = <R>(timeline: Effect.Effect<void, Film.InvalidValueError, R>) =>
        Effect.map(Effect.flip(Film.layout(timeline)), (error) => error.reason._tag)
      const spans = <R>(timeline: Effect.Effect<void, Film.InvalidValueError, R>) =>
        Effect.map(Film.layout(timeline), ({ timing }) =>
          timing.shots.map((shot) => [shot.key, seconds(shot.start), seconds(shot.end)]),
        )
      const late = (error: string) => Effect.andThen(Effect.sleep("1 second"), Effect.fail(error))
      // A view without props draws a shot cut short by a race or a timeout, or one whose program failed
      // and was recovered, until it ended.
      expect(
        yield* spans(Effect.asVoid(Effect.race(Film.shot(Black, Effect.sleep("2 seconds")), Effect.sleep("1 second")))),
      ).toEqual([["Black", 0, 1]])
      expect(
        yield* spans(Effect.asVoid(Effect.timeoutOption(Film.shot(Black, Effect.sleep("2 seconds")), "1 second"))),
      ).toEqual([["Black", 0, 1]])
      expect(yield* spans(Effect.ignore(Film.shot(Black, late("boom"))))).toEqual([["Black", 0, 1]])
      // A view with props has none to draw.
      expect(yield* reason(Effect.ignore(Film.shot(Title, Effect.as(late("boom"), { text: "never" }))))).toBe(
        "ShotFailedError",
      )
      // A shot left running when the timeline returns.
      expect(
        yield* reason(
          Effect.gen(function* () {
            yield* Effect.forkDetach(Film.shot(Black, Effect.sleep("2 seconds")))
            yield* Effect.sleep("1 second")
          }),
        ),
      ).toBe("ShotUnfinishedError")
      // A value its view's Schema doesn't encode is an error, even where the timeline looks away.
      const Count = Video.view({ name: "Count", props: Schema.Struct({ n: Schema.Int }), view: (h) => h.group() })
      expect(
        yield* reason(Effect.asVoid(Effect.exit(Film.shot(Count, Effect.as(Effect.sleep("1 second"), { n: 1.5 }))))),
      ).toBe("InvalidValueError")
    }),
  )

  it.effect("stops a timeline that can't finish, and runs its finalizers, the film's and its shots'", () =>
    Effect.gen(function* () {
      const failures = [
        ["WaitsOutsideError", Effect.never],
        ["WaitsForeverError", Effect.sleep(Duration.infinity)],
        ["TooLongError", Effect.sleep("7 hours")],
        ["StuckError", Effect.forever(Effect.void)],
      ] as const
      for (const [expected, wait] of failures) {
        const released: Array<string> = []
        const release = (what: string) =>
          Effect.addFinalizer(() =>
            Effect.sync(() => {
              released.push(what)
            }),
          )
        const timeline = Effect.gen(function* () {
          yield* release("film")
          yield* Film.shot(Black, Effect.andThen(release("shot"), wait))
        })
        const error = yield* Effect.flip(Film.layout(timeline))
        expect([error.reason._tag, released]).toEqual([expected, ["shot", "film"]])
      }
    }),
  )

  it.effect("tells the film's finalizers how the timeline ended", () =>
    Effect.gen(function* () {
      const ended: Array<string> = []
      const timeline = Effect.gen(function* () {
        yield* Effect.addFinalizer((exit) =>
          Effect.sync(() => {
            ended.push(Exit.isSuccess(exit) ? "returned" : Exit.hasInterrupts(exit) ? "interrupted" : "failed")
          }),
        )
        yield* Film.shot(Black, Effect.sleep("1 second"))
      })
      yield* Film.layout(timeline)
      yield* Effect.flip(Film.layout(Effect.andThen(timeline, Effect.fail("boom"))))
      yield* Effect.flip(Film.layout(Effect.andThen(timeline, Effect.never)))
      expect(ended).toEqual(["returned", "failed", "interrupted"])
    }),
  )

  it.effect("fails a sharing shot cut short before its program returned the value it shares", () =>
    Effect.gen(function* () {
      const Fall = Component.sharedKey({ name: "FallProvider", schema: Schema.Struct({ land: Moment.Moment }) })
      const Stage = Video.view({ name: "Stage", view: (h) => h.group() })
      const shared = Film.shot(Stage, Effect.as(Effect.sleep("2 seconds"), { land: at(0) }), { shares: Fall })
      const error = yield* Effect.flip(Film.layout(Effect.asVoid(Effect.race(shared, Effect.sleep("1 second")))))
      expect(error.reason._tag).toBe("ShotCutShortError")
    }),
  )

  it.effect("names what the film's names stand for, for the renderer and the mix", () =>
    Effect.gen(function* () {
      const Fall = Component.sharedKey({ name: "FallProvider", schema: Schema.Struct({ land: Moment.Moment }) })
      const layout = yield* Film.layout(
        Effect.andThen(fall, Film.shot(Black, Effect.as(Effect.sleep("1 second"), { land: at(0) }), { shares: Fall })),
      )
      expect(layout.views.get("Ball")).toBe(Ball)
      expect(layout.views.get("Black")).toBe(Black)
      expect(layout.keys.get("FallProvider")).toBe(Fall)
      expect(layout.sounds.get("thud")).toBe(thud)
    }),
  )

  it.effect("finds a shot of the cut by its view and key, with its props decoded", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(
        Effect.andThen(Film.shot(Title, Effect.as(Effect.sleep("1 second"), { text: "Hola" })), fall),
      )
      const cut = Cut.fromTiming(timing, Moment.FrameRate.make(30))
      const found = Option.getOrThrow(Cut.find(cut, Ball))
      expect(seconds(found.props.land)).toBe(2.6)
      expect(Option.map(Cut.find(cut, Title), (title) => title.props)).toEqual(Option.some({ text: "Hola" }))
      expect(Cut.find(cut, Black)).toEqual(Option.none())
      // Found where it's on screen, in the same shape.
      expect(Option.map(Cut.at(cut, at(1.5)), ({ key, view }) => [key, view])).toEqual(Option.some(["Ball", "Ball"]))
      expect(Cut.at(cut, at(10))).toEqual(Option.none())
    }),
  )
})
