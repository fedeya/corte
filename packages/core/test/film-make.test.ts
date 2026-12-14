import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Layer, Option, pipe, Schema } from "effect"
import { Component } from "effect/ui"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Cut, Film, Mix, Moment, Sound, Tempo, Transition, Video } from "corte-video"
import { services, skiaOver } from "../../../tests/support.ts"
import { clipsOf, stripsOf } from "../../../tests/fixtures/mix.ts"

// A film drawn and heard from its timeline: frames from the shot on screen, transitions centred on
// the cut, sounds from the sample they start on.

const video = { width: 40, height: 20, fps: 10 }
const at = (seconds: number) => Moment.makeUnsafe(Duration.seconds(seconds))

// A ground and, along the bottom, a white bar as wide as the shot's frame, plus one.
const Red = Video.view({
  name: "Red",
  reads: { time: Video.Time },
  view: (h) =>
    h.group(
      h.rect.geometry({ at: { x: 0, y: 0 }, width: 40, height: 20 }).style({ fill: "#800000" }),
      h.rect
        .geometry({ at: { x: 0, y: 18 }, width: Math.max(0, Video.frame(h.reads.time) + 1), height: 2 })
        .style({ fill: "#FFFFFF" }),
    ),
})
// The same, its bar as wide as the film's frame, plus one, read from the moment.
const Blue = Video.view({
  name: "Blue",
  reads: { time: Video.Time },
  view: (h) =>
    h.group(
      h.rect.geometry({ at: { x: 0, y: 0 }, width: 40, height: 20 }).style({ fill: "#000080" }),
      h.rect
        .geometry({ at: { x: 0, y: 18 }, width: Moment.toFrame(h.reads.time.at, h.reads.time.fps) + 1, height: 2 })
        .style({ fill: "#FFFFFF" }),
    ),
})

const prepare = <E>(film: Film.Film<Film.NoProps, E>) => Film.prepare(film)

describe("Film.make", () => {
  it.effect("draws each frame from the shot on screen, blending two over a transition centred on their cut", () =>
    Effect.gen(function* () {
      const film = Film.make({
        video,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            yield* Film.shot(Red, Effect.sleep("1 second"))
            yield* Film.shot(Blue, Effect.sleep("1 second"), { transition: Transition.fade("0.4 seconds") })
          }),
      })
      const prepared = yield* prepare(film)
      expect(prepared.video).toEqual({ ...video, durationInFrames: 20 })
      // Each shot by its key and its view, where it is in film time and the frames it's on screen.
      expect(prepared.shots).toBe(prepared.layout.timing.shots)
      expect(prepared.shots).toMatchObject([
        { key: "Red", view: "Red", start: Moment.zero, end: at(1), startFrame: 0, durationInFrames: 10 },
        {
          key: "Blue",
          view: "Blue",
          start: at(1),
          end: at(2),
          startFrame: 10,
          durationInFrames: 10,
          transition: { name: "fade", startFrame: 8, durationInFrames: 4 },
        },
      ])
      const { look } = yield* skiaOver(prepared.assets)
      const frame = Effect.fnUntraced(function* (index: number) {
        return yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(index)))
      })
      // Before the transition: the red shot, at its own frame.
      const five = yield* frame(5)
      expect(five.at(20, 5)).toEqual([128, 0, 0])
      expect(five.inkColumns()).toHaveLength(6)
      // From 0.8 to 1.2 seconds, half on each side of the cut at 1: both, the blue one fading in.
      for (const index of [8, 9, 10, 11]) {
        const [red = 0, , blue = 0] = (yield* frame(index)).at(20, 5)
        expect(red).toBeGreaterThan(0)
        expect(blue).toBeGreaterThan(0)
      }
      const [redEarly = 0] = (yield* frame(8)).at(20, 5)
      const [redLate = 0] = (yield* frame(11)).at(20, 5)
      expect(redEarly).toBeGreaterThan(redLate)
      // After it: the blue shot, whose moment is the film's frame.
      const twelve = yield* frame(12)
      expect(twelve.at(20, 5)).toEqual([0, 0, 128])
      expect(twelve.inkColumns()).toHaveLength(13)

      const past = yield* Effect.flip(prepared.sceneAt(Film.FrameIndex.make(20)))
      expect(past._tag === "FrameError" && past.reason._tag).toBe("FrameOutOfRangeError")
    }).pipe(Effect.provide(services)),
  )

  it.effect("cuts at the start of the frame a shot starts in, where what starts with it is heard", () =>
    Effect.gen(function* () {
      const tick = Sound.synth("tick", { length: "50 millis", render: () => 0.5 })
      const prepared = yield* prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Red, Effect.sleep("1.05 seconds"))
              yield* Film.shot(
                Blue,
                Effect.gen(function* () {
                  yield* Sound.play(tick)
                  yield* Effect.sleep("1 second")
                }),
                { transition: Transition.fade("0.4 seconds") },
              )
            }),
        }),
      )
      const cut = Cut.fromLayout(prepared.layout, prepared.video.fps)
      expect(cut.shots).toBe(prepared.shots)
      const revised = Cut.fromLayout(prepared.layout, Moment.FrameRate.make(20))
      expect(revised.shots[1]).toMatchObject({ startFrame: 21, durationInFrames: 20 })
      const blueShot = Option.getOrThrow(Cut.find(cut, Blue))
      expect(blueShot.transition).toBe(cut.shots[1]?.transition)
      expect(blueShot.props).toEqual({})
      expect(Schema.is(Cut.Shape)(cut)).toBe(true)
      const shifted = cut.shots.map((shot) =>
        shot.transition === undefined
          ? shot
          : { ...shot, transition: { ...shot.transition, startFrame: Film.FrameIndex.make(9) } },
      )
      expect(Schema.is(Cut.Shape)({ ...cut, shots: shifted })).toBe(false)
      // Blue starts at 1.05 s, in frame 10: it's on screen from there, its fade centred on 1 s.
      expect(prepared.shots).toBe(prepared.layout.timing.shots)
      expect(prepared.shots).toMatchObject([
        { key: "Red", view: "Red", start: Moment.zero, end: at(1.05), startFrame: 0, durationInFrames: 10 },
        {
          key: "Blue",
          view: "Blue",
          start: at(1.05),
          end: at(2.05),
          startFrame: 10,
          durationInFrames: 11,
          transition: { name: "fade", startFrame: 8, durationInFrames: 4 },
        },
      ])
      const { look } = yield* skiaOver(prepared.assets)
      const [, , blue = 0] = (yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(12)))).at(20, 5)
      expect(blue).toBe(128)
      // The tick it plays as it starts is heard in frame 10, 0.05 s in.
      const timing = prepared.layout.timing
      expect(timing.sounds.map(({ start }) => Moment.toFrame(start, prepared.video.fps))).toEqual([10])
    }).pipe(Effect.provide(services)),
  )

  it.effect("lasts until its picture's last frame starts, wherever a shot ends between two", () =>
    Effect.gen(function* () {
      const prepared = yield* prepare(
        Film.make({ video, defaultFont, timeline: () => Effect.asVoid(Film.shot(Red, Effect.sleep("1.01 seconds"))) }),
      )
      // Frame 10 starts at 1 s, before the shot ends.
      expect(prepared.video.durationInFrames).toBe(11)
    }).pipe(Effect.provide(services)),
  )

  it.effect("shares a shot's value with every component inside it, and the cut with every shot", () =>
    Effect.gen(function* () {
      const Width = Component.sharedKey({ name: "WidthProvider", schema: Schema.Struct({ width: Schema.Finite }) })
      const Bar = Video.view({
        name: "Bar",
        reads: { bar: Width, cut: Cut.Cut },
        view: (h) =>
          h.group(
            h.rect.geometry({ at: { x: 0, y: 0 }, width: h.reads.bar.width, height: 10 }).style({ fill: "#FFFFFF" }),
            // As many columns below as the film has shots.
            h.rect
              .geometry({ at: { x: 0, y: 10 }, width: h.reads.cut.shots.length, height: 10 })
              .style({ fill: "#FFFFFF" }),
          ),
      })
      const Stage = Video.view({ name: "Stage", view: (h) => h.group(Bar(h, {})) })
      const prepared = yield* prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Stage, Effect.as(Effect.sleep("1 second"), { width: 7 }), { shares: Width })
              yield* Film.shot(Red, Effect.sleep("1 second"))
            }),
        }),
      )
      const { look } = yield* skiaOver(prepared.assets)
      const first = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(3)))
      expect(first.at(6, 5)).toEqual([255, 255, 255])
      expect(first.at(7, 5)).toEqual([0, 0, 0])
      expect(first.at(1, 15)).toEqual([255, 255, 255])
      expect(first.at(2, 15)).toEqual([0, 0, 0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("plays its sounds from the sample they start on, with their gain, and fades their role's sum", () =>
    Effect.gen(function* () {
      const tick = Sound.synth("tick", { length: "50 millis", render: () => 0.5 })
      const bed = Sound.synth("bed", { length: "0.25 seconds", role: "music", render: () => 0.5 })
      const prepared = yield* prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              yield* Sound.loop(bed, { gain: 0.8 })
              yield* Film.shot(
                Red,
                Effect.gen(function* () {
                  yield* Effect.sleep("0.33 seconds")
                  yield* Sound.play(tick)
                  yield* Effect.sleep("0.17 seconds")
                  yield* Effect.sleep("0.5 seconds").pipe(Mix.fade("music", { to: 0.5 }))
                }),
              )
            }),
        }),
      )
      const [loop, click] = clipsOf(prepared)
      const samples = (clip: typeof loop) => {
        const bytes = clip?.wav ?? new Uint8Array()
        const view = new DataView(bytes.buffer, bytes.byteOffset + 44, bytes.byteLength - 44)
        return (index: number) => view.getInt16(index * 2, true) / 32_767
      }
      const full = Math.tanh(0.5)
      // The tick starts at 0.33 s: on frame 3, 0.03 s into it, so 1,440 samples of silence lead it.
      expect(click).toMatchObject({ startFrame: 3, gain: 1, name: "tick", role: "effects" })
      const tickAt = samples(click)
      expect(tickAt(1439)).toBe(0)
      expect(tickAt(1440)).toBeCloseTo(full, 3)
      expect(tickAt(1440 + 2399)).toBeCloseTo(full, 3)
      // The bed loops to the film's end, as music, at its own gain; the music's sum halves where the
      // music fades, after every sound's filters, as a fader's automation does.
      expect(loop).toMatchObject({ startFrame: 0, role: "music", name: "bed", gain: 0.8 })
      const bedAt = samples(loop)
      expect(bedAt(23_999)).toBeCloseTo(full, 3)
      // Only the film cut fades the loop. It stays full up to the final 4 ms (192 samples).
      expect(bedAt(48_000 - 192 - 1)).toBeCloseTo(full, 3)
      expect(bedAt(48_000 - 96 - 1)).toBeCloseTo(full / 2, 3)
      expect(bedAt(47_999)).toBe(0)
      const gain = stripsOf(prepared).music?.gain
      if (gain === undefined) return expect.fail("the music's fade moves its gain")
      expect([gain(0.49), gain(0.5), gain(0.99)]).toEqual([1, 0.5, 0.5])
    }).pipe(Effect.provide(services)),
  )

  it.effect("reports the sounds the film can't play whole, at the frame where it happens", () =>
    Effect.gen(function* () {
      const swoosh = Sound.synth("swoosh", { length: "0.5 seconds", render: () => 0.2 })
      const ring = Sound.synth("ring", { length: "3 seconds", render: () => 0.2 })
      const prepared = yield* prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Film.shot(
              Red,
              Effect.gen(function* () {
                yield* Sound.play(swoosh, { offset: "-1 second" })
                yield* Effect.sleep("1 second")
                yield* Sound.play(ring)
              }),
            ),
        }),
      )
      expect(prepared.warnings).toEqual([
        {
          frame: 0,
          message: `"swoosh" starts 1 second before the film: what plays before the film starts isn't heard`,
        },
        {
          frame: 9,
          message: `"ring" ends 3 seconds past the film's end, and what's past it isn't heard: end it sooner, or let a shot run until it's done`,
        },
      ])
    }).pipe(Effect.provide(services)),
  )

  it.effect("fails a film whose timeline puts no shot on screen, or a shot no frame shows", () =>
    Effect.gen(function* () {
      const empty = yield* Effect.flip(prepare(Film.make({ video, defaultFont, timeline: () => Effect.void })))
      expect(empty._tag === "LayoutError" && empty.reason._tag).toBe("NoShotsError")
      expect((yield* Effect.flip(Film.layout(Effect.void))).reason._tag).toBe("NoShotsError")
      const between = yield* Effect.flip(
        prepare(
          Film.make({
            video,
            defaultFont,
            timeline: () =>
              Effect.gen(function* () {
                yield* Film.shot(Red, Effect.sleep("1.01 seconds"))
                yield* Film.shot(Blue, Effect.sleep("0.02 seconds"))
                yield* Film.shot(Red, Effect.sleep("1 second"), { key: "after" })
              }),
          }),
        ),
      )
      expect(between).toMatchObject({ _tag: "ShotBetweenFramesError", key: "Blue", fps: 10 })
    }).pipe(Effect.provide(services)),
  )

  it.effect("takes a video with no length, and gives a timeline without props none", () =>
    Effect.gen(function* () {
      const spec = { ...video, durationInFrames: 30 }
      const shot = () => Effect.asVoid(Film.shot(Red, Effect.sleep("1 second")))
      // @ts-expect-error A film lasts as long as its picture: its video has no length.
      const film = Film.make({ video: spec, defaultFont, timeline: shot })
      const error = yield* Effect.flip(prepare(film))
      expect(error.message).toContain("A film's video takes its width, height and fps alone")
      // @ts-expect-error A film without props gives its timeline none to read.
      Film.make({ video, defaultFont, timeline: ({ title }) => Effect.log(title) })
    }).pipe(Effect.provide(services)),
  )

  it.effect("accepts stored film options and requires a schema when the timeline takes props", () =>
    Effect.gen(function* () {
      type Input = Film.Options<{ seconds: number }, Film.InvalidValueError, Film.Timeline>
      const fixed: Film.Options<Film.NoProps, Film.InvalidValueError, Film.Timeline> = {
        video,
        timeline: () => Film.shot(Red, Effect.sleep("1 second")),
      }
      // @ts-expect-error The film takes input but has no schema for it.
      const missing: Input = { video, timeline: fixed.timeline }
      const options: Input = {
        ...missing,
        props: Schema.Struct({ seconds: Schema.Finite }),
        timeline: ({ seconds }) => Film.shot(Red, Effect.sleep(Duration.seconds(seconds))),
      }
      expect((yield* Film.prepare(Film.make(fixed))).video.durationInFrames).toBe(10)
      expect((yield* Film.prepare(Film.make(options), { seconds: 0.5 })).video.durationInFrames).toBe(5)
    }).pipe(Effect.provide(services)),
  )

  it.effect("uses decoded defaults and each input's rate for both the timeline and nested frames", () =>
    Effect.gen(function* () {
      const calls: Array<string> = []
      const layer = Layer.effectDiscard(Effect.sync(() => calls.push("provide")))
      const film = Film.make({
        props: Schema.Struct({
          rate: Schema.FiniteFromString.pipe(Schema.withDecodingDefaultKey(Effect.succeed("24"))),
        }),
        video: ({ rate }) => {
          calls.push("format")
          return { width: rate * 2, height: 20, fps: rate }
        },
        defaultFont,
        timeline: ({ rate }) => {
          calls.push("timeline")
          return Effect.gen(function* () {
            yield* Film.nest("flash", Film.shot(Red, { length: "2 frames" }), { size: { width: 40, height: 20 } })
            yield* Film.shot(Red, { key: String(rate), length: "1 second" })
            yield* Film.shot(Blue, { length: "1 frame" })
          })
        },
      }).pipe(Film.provide(layer), Film.entry)
      expect(yield* Film.format(film)).toEqual({ width: 48, height: 20, fps: 24 })
      expect(calls).toEqual(["format"])
      const props = yield* Film.decodeInput(film, { rate: "29" })
      expect(props).toEqual({ rate: 29 })
      for (const rate of [24, 29]) {
        calls.length = 0
        const prepared = yield* rate === 24 ? Film.prepare(film) : Film.prepare(film, props)
        expect(calls).toEqual(["format", "provide", "timeline"])
        expect(prepared.video).toEqual({ width: rate * 2, height: 20, fps: rate, durationInFrames: rate + 1 })
        expect(prepared.shots[0]?.key).toBe(String(rate))
        expect((yield* Film.nestOf(prepared, "flash")).video).toMatchObject({ fps: rate, durationInFrames: 2 })
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect("checks props before computing the format and the format before acquiring services", () =>
    Effect.gen(function* () {
      const calls: Array<string> = []
      const film = Film.make({
        props: Schema.Struct({ width: Schema.Finite }),
        video: ({ width }) => {
          calls.push("format")
          return { ...video, width }
        },
        timeline: () => {
          calls.push("timeline")
          return Film.shot(Red, { length: "1 second" })
        },
      }).pipe(Film.provide(Layer.effectDiscard(Effect.sync(() => calls.push("provide")))), Film.entry)
      expect((yield* Effect.flip(Film.format(film, { width: Number.NaN })))._tag).toBe("SchemaError")
      expect(calls).toEqual([])
      expect((yield* Effect.flip(Film.prepare(film, { width: 0 })))._tag).toBe("SchemaError")
      expect(calls).toEqual(["format"])
    }).pipe(Effect.provide(services)),
  )

  it.effect("distinguishes an omitted input from an explicitly decoded undefined", () =>
    Effect.gen(function* () {
      const film = Film.make({
        props: Schema.UndefinedOr(Schema.Struct({})),
        video: (input) => ({ ...video, width: input === undefined ? 20 : 40 }),
        timeline: () => Film.shot(Red, { length: "1 second" }),
      })
      expect((yield* Film.format(film)).width).toBe(40)
      expect((yield* Film.format(film, undefined)).width).toBe(20)
    }),
  )

  it("requires decoded props unless every possible film accepts an empty input", () => {
    const timeline = () => Film.shot(Red, { length: "1 second" })
    const rate = Schema.FiniteFromString
    const required = Film.make({ video, props: Schema.Struct({ rate }), timeline }).pipe(
      Film.provide(Layer.empty),
      Film.entry,
    )
    const preset = Film.make({
      video,
      props: Schema.Struct({ rate: rate.pipe(Schema.withDecodingDefaultKey(Effect.succeed("24"))) }),
      timeline,
    }).pipe(Film.entry)
    const check = (flag: boolean) => {
      // @ts-expect-error A required input cannot stand in for a film with defaults.
      const other: typeof preset = required
      const stage = { ...video, floor: 10 }
      // @ts-expect-error A stored format may only give width, height and fps.
      Film.make({ video: stage, timeline })
      // @ts-expect-error A computed format also rejects extra keys.
      Film.make({ props: required.props, video: ({ rate }) => ({ ...video, rate }), timeline })
      // @ts-expect-error A computed format cannot set the timeline's duration.
      Film.make({ props: required.props, video: () => ({ ...video, durationInFrames: 24 }), timeline })
      return [
        other,
        // @ts-expect-error The input is required even through provide and entry.
        Film.prepare(required),
        // @ts-expect-error Either film may need props.
        Film.format(flag ? required : preset),
        // @ts-expect-error Preparation needs the same props as inspection.
        Film.prepare(flag ? required : preset),
        // @ts-expect-error Encoded strings must go through decodeInput first.
        Film.format(required, { rate: "24" }),
        Film.format(flag ? required : preset, { rate: 24 }),
      ]
    }
    expect(typeof check).toBe("function")
  })

  it.effect("takes props for its timeline from the film's input", () =>
    Effect.gen(function* () {
      const film = Film.make({
        video,
        defaultFont,
        props: Schema.Struct({ seconds: Schema.Finite }),
        timeline: ({ seconds }) => Effect.asVoid(Film.shot(Red, Effect.sleep(Duration.seconds(seconds)))),
      })
      const prepared = yield* Film.prepare(film, { seconds: 0.5 })
      expect(prepared.video.durationInFrames).toBe(5)
    }).pipe(Effect.provide(services)),
  )
})

describe("Cut.beat", () => {
  const cut: Cut.Shape = {
    end: at(10),
    fps: Moment.FrameRate.make(4),
    shots: [],
    tempo: [
      { at: Moment.zero, bpm: 120, beatsPerBar: 4 },
      { at: at(3), bpm: 60, beatsPerBar: 3 },
    ],
  }
  const beat = (seconds: number) => Option.getOrUndefined(pipe(cut, Cut.beat(at(seconds))))

  it("counts beats and bars from the film's start, at the tempo then", () => {
    const line = (from: number, to: number) => ({ from: at(from), to: at(to) })
    expect(beat(0)).toEqual({ index: 0, bar: 0, beat: 0, phase: 0, ...line(0, 0.5), bpm: 120, beatsPerBar: 4 })
    expect(beat(1.25)).toEqual({ index: 2, bar: 0, beat: 2, phase: 0.5, ...line(1, 1.5), bpm: 120, beatsPerBar: 4 })
    expect(beat(2)).toEqual({ index: 4, bar: 1, beat: 0, phase: 0, ...line(2, 2.5), bpm: 120, beatsPerBar: 4 })
    // The beat before a change ends at it: the change is a downbeat.
    expect(beat(2.75)).toMatchObject({ index: 5, ...line(2.5, 3) })
    expect(pipe(cut, Cut.beat(at(2.9)))).toEqual(Option.some(expect.objectContaining(line(2.5, 3))))
    // A change starts a bar: six beats and two bars (the second cut short) came before it.
    expect(beat(3.5)).toEqual({ index: 6, bar: 2, beat: 0, phase: 0.5, ...line(3, 4), bpm: 60, beatsPerBar: 3 })
    expect(beat(7)).toEqual({ index: 10, bar: 3, beat: 1, phase: 0, ...line(7, 8), bpm: 60, beatsPerBar: 3 })
    expect(Cut.beat({ ...cut, tempo: [] }, at(1))).toEqual(Option.none())
    // A change between two lines cuts the beat before it short: its phase runs to the change.
    const between: Cut.Shape = {
      ...cut,
      tempo: [
        { at: Moment.zero, bpm: 120, beatsPerBar: 4 },
        { at: at(0.75), bpm: 60, beatsPerBar: 4 },
      ],
    }
    const short = Option.getOrThrow(Cut.beat(between, at(0.625)))
    expect(short).toMatchObject({ index: 1, phase: 0.5, ...line(0.5, 0.75) })
  })

  it.effect("reads a moment by the frame it falls in, as the picture does: a beat and a cut between frames", () =>
    Effect.gen(function* () {
      // At 96 bpm the second beat is at 0.625 s, in frame 18 at 30 fps, where the cut on it is drawn.
      const { timing } = yield* Film.layout(
        Effect.gen(function* () {
          yield* Film.shot(Red, Tempo.next("beat"))
          yield* Film.shot(Blue, Effect.sleep("1 second"))
        }),
      ).pipe(Effect.provide(Tempo.layer({ bpm: 96 })))
      const thirty = Cut.fromTiming(timing, Moment.FrameRate.make(30))
      const frame = (index: number) => Moment.fromFrameUnsafe(index, thirty.fps)
      expect(Option.map(Cut.at(thirty, frame(17)), ({ view }) => view)).toEqual(Option.some("Red"))
      expect(Option.map(Cut.at(thirty, frame(18)), ({ view }) => view)).toEqual(Option.some("Blue"))
      expect(Option.map(Cut.beat(thirty, frame(17)), ({ index }) => index)).toEqual(Option.some(0))
      expect(Option.map(Cut.beat(thirty, frame(18)), ({ index, phase }) => [index, phase])).toEqual(Option.some([1, 0]))
      expect(Option.map(Cut.beat(thirty, frame(19)), ({ index }) => index)).toEqual(Option.some(1))
      // A flash a tenth of a second long from each beat lasts three frames at any tempo, its line on a
      // frame or between two: counted from the frame its line falls in, as the picture shows it.
      for (const bpm of [96, 100, 128, 140]) {
        const { timing: beaten } = yield* Film.layout(Film.shot(Red, Effect.sleep("4 seconds"))).pipe(
          Effect.provide(Tempo.layer({ bpm })),
        )
        const grid = Cut.fromTiming(beaten, Moment.FrameRate.make(30))
        const lit = new Map<number, number>()
        for (let index = 0; index < 120; index++) {
          const now = Video.makeNow({ age: index / 30, length: "4 seconds", fps: 30 })
          Option.map(Cut.beat(grid, now.at), (on) => {
            if (Video.within(now, { start: on.from, length: "0.1 seconds" })) {
              lit.set(on.index, (lit.get(on.index) ?? 0) + 1)
            }
          })
        }
        expect([...new Set(lit.values())]).toEqual([3])
      }
      // The film's last frame shows its last shot; past it, none.
      expect(Option.map(Cut.at(thirty, frame(48)), ({ view }) => view)).toEqual(Option.some("Blue"))
      expect(Cut.at(thirty, frame(49))).toEqual(Option.none())
    }),
  )

  it.effect("has the tempo a film is provided, whether or not its timeline asked for it", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(Effect.asVoid(Film.shot(Red, Effect.sleep("1 second")))).pipe(
        Effect.provide(Tempo.layer({ bpm: 90 })),
      )
      expect(timing.tempo).toEqual([{ at: Moment.zero, bpm: 90, beatsPerBar: 4 }])
      // One it can't keep fails where it's provided, read or not: its Layer doesn't build.
      const error = yield* Effect.flip(
        Film.layout(Effect.asVoid(Film.shot(Red, Effect.sleep("1 second")))).pipe(
          Effect.provide(Tempo.layer({ bpm: -5 })),
        ),
      )
      expect(error).toMatchObject({ _tag: "InvalidValueError", what: "tempo" })
      expect(error.message).toBe("A tempo of -5 bpm and 4 beats a bar isn't one a film can keep")
      // One made by hand, without the Layer, fails the layout.
      const byHand = yield* Effect.flip(
        Film.layout(Effect.asVoid(Film.shot(Red, Effect.sleep("1 second")))).pipe(
          Effect.provideService(Tempo.Tempo, { bpm: 0, beatsPerBar: 4 }),
        ),
      )
      expect(byHand).toMatchObject({ _tag: "LayoutError", reason: { _tag: "InvalidValueError", what: "tempo" } })
    }),
  )
})

// Plain grounds, for what a transition shows of each.
const Scarlet = Video.view({
  name: "Scarlet",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 40, height: 20 }).style({ fill: "#FF0000" }),
})
const Navy = Video.view({
  name: "Navy",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 40, height: 20 }).style({ fill: "#0000FF" }),
})

describe("Film.layout's transitions", () => {
  it.effect("wipes, slides, opens an iris, slices the last shot in two and zooms in, across the cut", () =>
    Effect.gen(function* () {
      // The frame on the cut, halfway through a transition from 0.8 to 1.2 seconds.
      const middle = Effect.fnUntraced(function* (transition: Transition.Transition) {
        const prepared = yield* prepare(
          Film.make({
            video,
            defaultFont,
            timeline: () =>
              Effect.gen(function* () {
                yield* Film.shot(Scarlet, Effect.sleep("1 second"))
                yield* Film.shot(Navy, Effect.sleep("1 second"), { transition })
              }),
          }),
        )
        return yield* (yield* skiaOver(prepared.assets)).look(yield* prepared.sceneAt(Film.FrameIndex.make(10)))
      })
      // The wipe has come from the left; the slide pushes the last shot out to the left.
      const wipe = yield* middle(Transition.wipe("0.4 seconds"))
      expect(wipe.at(2, 10)).toEqual([0, 0, 255])
      expect(wipe.at(37, 10)).toEqual([255, 0, 0])
      const slide = yield* middle(Transition.slide("0.4 seconds"))
      expect(slide.at(2, 10)).toEqual([255, 0, 0])
      expect(slide.at(37, 10)).toEqual([0, 0, 255])
      // The iris shows the next shot in the middle and the last one in the corners.
      const iris = yield* middle(Transition.iris("0.4 seconds"))
      expect(iris.at(20, 10)).toEqual([0, 0, 255])
      expect(iris.at(1, 1)).toEqual([255, 0, 0])
      // The slice has parted along the diagonal: the next shot on the cut, the last in the far corners.
      const slice = yield* middle(Transition.slice("0.4 seconds"))
      expect(slice.at(20, 10)).toEqual([0, 0, 255])
      expect(slice.at(1, 1)).toEqual([255, 0, 0])
      expect(slice.at(38, 18)).toEqual([255, 0, 0])
      // The zoom is half faded in everywhere.
      const [red = 0, , blue = 0] = (yield* middle(Transition.zoom("0.4 seconds"))).at(20, 10)
      expect(red).toBeGreaterThan(60)
      expect(blue).toBeGreaterThan(60)
    }).pipe(Effect.provide(services)),
  )

  it.effect("fails a shot too short for half of the transition into it and half of the one out of it", () =>
    Effect.gen(function* () {
      const fade = Transition.fade("0.6 seconds")
      const error = yield* Effect.flip(
        Film.layout(
          Effect.gen(function* () {
            yield* Film.shot(Red, Effect.sleep("1 second"))
            yield* Film.shot(Blue, Effect.sleep("0.5 seconds"), { transition: fade, key: "short" })
            yield* Film.shot(Red, Effect.sleep("1 second"), { transition: fade, key: "last" })
          }),
        ),
      )
      // The shot in the middle covers half of each: 0.3 s and 0.3 s of its 0.5 s.
      expect(error.reason).toMatchObject({ _tag: "TransitionTooLongError", key: "short", next: "last" })
      expect(error.message).toBe(
        `The shot "short" lasts 0.5 seconds, and its transitions take 0.6 seconds of it: its entrance takes 0.3 seconds, and the entrance of "last" takes 0.3 seconds. Make the shot longer or shorten a transition`,
      )
    }),
  )

  it.effect("fails a shot that fits its transitions as laid out, and not on the frames it's on", () =>
    Effect.gen(function* () {
      const fade = Transition.fade("0.28 seconds")
      const timeline = () =>
        Effect.gen(function* () {
          yield* Film.shot(Red, Effect.sleep("1.01 seconds"))
          yield* Film.shot(Blue, Effect.sleep("0.28 seconds"), { transition: fade, key: "short" })
          yield* Film.shot(Red, Effect.sleep("1 second"), { transition: fade, key: "last" })
        })
      // Laid out, the shot in the middle lasts 0.28 s, as long as half of each entrance.
      expect((yield* Film.layout(timeline())).timing.shots).toHaveLength(3)
      // On frames, it's on frames 10 and 11 only, cut at 1 s and 1.2 s: its entrance blends frames 9
      // to 11, and the next one's 11 to 13, so frame 11 would show two transitions.
      const error = yield* Effect.flip(prepare(Film.make({ video, defaultFont, timeline })))
      expect(error._tag === "LayoutError" && error.reason).toMatchObject({
        _tag: "TransitionTooLongError",
        key: "short",
        next: "last",
      })
      expect(error.message).toBe(
        `The shot "short" lasts 0.2 seconds, and its transitions take 0.28 seconds of it: its entrance takes 0.14 seconds, and the entrance of "last" takes 0.14 seconds. Make the shot longer or shorten a transition`,
      )
    }).pipe(Effect.provide(services)),
  )

  it.effect("fails a transition over no time, and takes an entrance left undefined as a cut", () =>
    Effect.gen(function* () {
      const into = (over: Moment.PictureSpan) =>
        Film.layout(
          Effect.gen(function* () {
            yield* Film.shot(Red, Effect.sleep("1 second"))
            yield* Film.shot(Blue, Effect.sleep("1 second"), { transition: Transition.fade(over) })
          }),
        )
      for (const over of [-1, 0]) {
        const error = yield* Effect.flip(into(Duration.millis(over)))
        expect(error.reason).toMatchObject({ _tag: "InvalidValueError", what: "transition" })
      }
      const fade = Transition.fade("0.4 seconds")
      const { timing } = yield* Film.layout(
        Effect.forEach([0, 1], (index) =>
          Film.shot(Red, Effect.sleep("1 second"), {
            key: `title-${index}`,
            transition: index === 0 ? undefined : fade,
          }),
        ),
      )
      expect(timing.shots.map((shot) => shot.transition?.name)).toEqual([undefined, "fade"])
    }),
  )
})
