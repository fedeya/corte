import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Option, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Assets, Captions, Cut, Film, Footage, Mix, Moment, type Scene, Sound, Speech, Tempo, Video } from "corte-video"
import { clipsOf } from "../../../tests/fixtures/mix.ts"
import { services, skiaOver } from "../../../tests/support.ts"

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
  view: (h) => {
    const { color } = h.props
    return h.rect
      .geometry({ at: { x: 0, y: 0 }, width: h.reads.size.width, height: h.reads.size.height })
      .style({ fill: color })
  },
})

const Black = Video.view({ name: "Black", view: (h) => h.group() })

// Two placements side by side, each in a 20 by 20 box.
const Split = Video.view({
  name: "Split",
  props: Schema.Struct({ left: Footage.Clip, right: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { left, right } = h.props
    return h.group(
      h.video.clip(left, h.reads.time).geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }),
      h.video.clip(right, h.reads.time).geometry({ at: { x: 20, y: 0 }, width: 20, height: 20 }),
    )
  },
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
  it.effect("retains source regions and their outside markers when a clip becomes a nested picture", () =>
    Effect.gen(function* () {
      const Detail = Video.view({
        name: "Detail",
        props: Schema.Struct({ clip: Footage.Clip }),
        reads: { time: Video.Time },
        view: (h) => {
          const picture = Video.ref(h.id("picture"))
          const quarter = picture.region({ left: 10, top: 10, right: 20, bottom: 20 })
          return h.group
            .style({ fill: "black" })
            .children(
              h.camera
                .frame(quarter)
                .children(
                  h.video.id(picture.id).clip(h.props.clip, h.reads.time).geometry({ width: "fill", height: "fill" }),
                ),
              h.rect.geometry({ at: quarter.corners[0], width: 3, height: 3 }).style({ fill: blue }),
            )
        },
      })
      const film = Film.make({
        video,
        timeline: () =>
          Effect.gen(function* () {
            const cut = yield* colors
            yield* Film.shot(
              Detail,
              Effect.gen(function* () {
                const clip = yield* Footage.play(cut, { gain: 0 })
                yield* Film.until(clip.end)
                return { clip }
              }),
            )
          }),
      })
      const prepared = yield* Film.prepare(film, undefined)
      const { look } = yield* skiaOver(prepared.assets)
      const { at } = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(0)))
      expect(at(11, 1)).toEqual([0, 0, 255])
      expect(at(29, 10)).toEqual([0, 255, 0])
      expect(at(31, 10)).toEqual([0, 0, 0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("is laid out once and drawn in each placement, from its own in point", () =>
    Effect.gen(function* () {
      const film = Film.make({
        video,
        defaultFont,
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
      const prepared = yield* Film.prepare(film, undefined)
      expect(prepared.video.durationInFrames).toBe(20)
      const { look } = yield* skiaOver(prepared.assets)
      const pixelsAt = Effect.fnUntraced(function* (frame: number) {
        const pixels = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(frame)))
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

  it.effect("reports every frame in a nest's picture cycle", () =>
    Effect.gen(function* () {
      // A clip is a value, so a nest's own view can name the nest: drawing it would never end.
      const Again = Video.view({
        name: "Again",
        props: Schema.Struct({ clip: Footage.Clip }),
        reads: { time: Video.Time },
        view: (h) => h.video.clip(h.props.clip, h.reads.time).geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }),
      })
      const second = Moment.makeUnsafe("0.1 seconds")
      const next: Footage.Clip = {
        video: "mirror",
        start: Moment.zero,
        end: second,
        from: Duration.millis(100),
        to: Duration.millis(200),
        rate: 1,
      }
      const previous: Footage.Clip = {
        ...next,
        start: second,
        end: Moment.makeUnsafe("0.2 seconds"),
        from: Duration.zero,
        to: Duration.millis(100),
      }
      const film = Film.make({
        video,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            const mirror = yield* Film.nest(
              "mirror",
              Effect.gen(function* () {
                yield* Film.shot(Again, Effect.as(Effect.sleep("0.1 seconds"), { clip: next }), { key: "first" })
                yield* Film.shot(Again, Effect.as(Effect.sleep("0.1 seconds"), { clip: previous }), { key: "second" })
              }),
              { size: { width: 20, height: 20 } },
            )
            yield* Film.shot(
              Split,
              Effect.gen(function* () {
                const left = yield* Footage.play(mirror, { gain: 0 })
                yield* Film.until(left.end)
                return { left, right: left }
              }),
            )
          }),
      })
      const prepared = yield* Film.prepare(film, undefined)
      const failed = yield* Effect.flip(prepared.sceneAt(Film.FrameIndex.make(0)))
      expect(failed).toMatchObject({
        _tag: "FrameError",
        reason: {
          _tag: "NestInsideItselfError",
          through: [
            { nest: "mirror", frame: 0 },
            { nest: "mirror", frame: 1 },
            { nest: "mirror", frame: 0 },
          ],
        },
      })
      expect(failed.message).toContain(
        'Frame 0 of the nest "mirror" is drawn inside itself, through mirror[0] → mirror[1] → mirror[0]',
      )
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws, mixes and captions a chain of 41 nests", () =>
    Effect.gen(function* () {
      const Show = Video.view({
        name: "Show",
        props: Schema.Struct({ clip: Schema.optional(Footage.Clip) }),
        reads: { time: Video.Time },
        view: (h) =>
          h.props.clip === undefined
            ? h.rect.geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }).style({ fill: green })
            : h.video.clip(h.props.clip, h.reads.time).geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }),
      })
      const sourceSize = { width: 20, height: 20, fps: 60 }
      const showing = (inner: Film.Nest<unknown>) =>
        Effect.gen(function* () {
          const clip = yield* Footage.play(inner)
          yield* Film.until(clip.end)
          return { clip }
        })
      const film = Film.make({
        video,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            let inner = yield* Film.nest("n0", Film.shot(Show, Narrator.say("Deep.").pipe(Effect.as({}))), {
              size: sourceSize,
            })
            for (let k = 1; k <= 40; k++) {
              inner = yield* Film.nest(`n${k}`, Film.shot(Show, showing(inner)), { size: { width: 20, height: 20 } })
            }
            yield* Film.shot(Show, showing(inner))
          }),
      }).pipe(Film.provide(Narrator.toLayer(fake([]))))
      const prepared = yield* Film.prepare(film, undefined)
      expect(prepared.captions.map(({ text, startFrame }) => [text, startFrame])).toEqual([["Deep.", 0]])
      const clips = clipsOf(prepared)
      expect(clips.map(({ name, role }) => [name, role])).toEqual([["n40", "dialogue"]])
      expect(clips[0]?.channels[0]?.[1000]).toBeGreaterThan(0.1)
      const alone = yield* Film.nestOf(prepared, "n40")
      expect(alone.captions.map(({ text }) => text)).toEqual(["Deep."])
      const middle = yield* Film.nestOf(alone, "n20")
      const leaf = yield* Film.nestOf(middle, "n0")
      expect(leaf).toBe(yield* Film.nestOf(prepared, "n0"))
      expect(leaf.video.fps).toBe(video.fps)
      expect(leaf.captions).toEqual(alone.captions)
      expect(clipsOf(leaf)[0]?.channels[0]?.[1000]).toBeGreaterThan(0.1)
      const outside = yield* Effect.flip(Film.nestOf(middle, "n40"))
      expect(outside.reason).toMatchObject({
        _tag: "UnknownNestError",
        available: Array.from({ length: 20 }, (_, i) => `n${19 - i}`),
      })
      const empty = yield* Effect.flip(Film.nestOf(leaf, "n0"))
      expect(empty.reason.available).toEqual([])
      expect(empty.message).toContain("Footage.play")
      const { look } = yield* skiaOver(prepared.assets)
      expect((yield* look(yield* Film.still(leaf, Show))).at(10, 10)).toEqual([0, 255, 0])
      const pixels = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(0)))
      expect(pixels.at(10, 10)).toEqual([0, 255, 0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws an earlier frame of the same nest when the reference ends there", () =>
    Effect.gen(function* () {
      const Earlier = Video.view({
        name: "Earlier",
        props: Schema.Struct({ clip: Footage.Clip }),
        reads: { time: Video.Time },
        view: (h) => h.video.clip(h.props.clip, h.reads.time).geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }),
      })
      const second = Moment.makeUnsafe("0.1 seconds")
      const end = Moment.makeUnsafe("0.2 seconds")
      const clip: Footage.Clip = {
        video: "echo",
        start: second,
        end,
        from: Duration.zero,
        to: Duration.millis(100),
        rate: 1,
      }
      const film = Film.make({
        video,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            const echo = yield* Film.nest(
              "echo",
              Effect.gen(function* () {
                yield* Film.shot(Fill, Effect.sleep("0.1 seconds").pipe(Effect.as({ color: green })))
                yield* Film.shot(Earlier, Effect.sleep("0.1 seconds").pipe(Effect.as({ clip })))
              }),
              { size: { width: 20, height: 20 } },
            )
            yield* Film.shot(
              Earlier,
              Effect.gen(function* () {
                const clip = yield* Footage.play(echo, { from: "0.1 seconds" })
                yield* Film.until(clip.end)
                return { clip }
              }),
            )
          }),
      })
      const prepared = yield* Film.prepare(film, undefined)
      const { look } = yield* skiaOver(prepared.assets)
      const pixels = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(0)))
      expect(pixels.at(10, 10)).toEqual([0, 255, 0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("tells a view which of its shots a placement shows, with Cut.nested", () =>
    Effect.gen(function* () {
      const Green = Video.view({ name: "Green", view: (h) => h.group() })
      // Each half red while its placement shows the nest's green shot, yellow otherwise.
      const Which = Video.view({
        name: "Which",
        props: Schema.Struct({ left: Footage.Clip, right: Footage.Clip }),
        reads: { time: Video.Time, cut: Cut.Cut },
        view: (h) => {
          const { left, right } = h.props
          const color = (clip: Footage.Clip) =>
            Option.match(
              Option.flatMap(Cut.nested(h.reads.cut, clip, h.reads.time), (nested) =>
                Option.map(Cut.at(nested.cut, nested.at), ({ key }) => key),
              ),
              { onNone: () => "#000000", onSome: (key) => (key === "green" ? "#FF0000" : "#FFFF00") },
            )
          return h.group(
            h.rect.geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }).style({ fill: color(left) }),
            h.rect.geometry({ at: { x: 20, y: 0 }, width: 20, height: 20 }).style({ fill: color(right) }),
          )
        },
      })
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const cut = yield* Film.nest(
                "shots",
                Effect.gen(function* () {
                  yield* Film.shot(Green, Effect.sleep("1 second"), { key: "green" })
                  yield* Film.shot(Black, Effect.sleep("1 second"), { key: "black" })
                }),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Which,
                Effect.gen(function* () {
                  const left = yield* Footage.play(cut, { rate: 0.5 })
                  const right = yield* Footage.play(cut, { from: "1 second" })
                  yield* Film.until(left.end)
                  return { left, right }
                }),
              )
            }),
        }),
        undefined,
      )
      const { look } = yield* skiaOver(prepared.assets)
      const pixelsAt = Effect.fnUntraced(function* (frame: number) {
        const pixels = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(frame)))
        return [pixels.at(10, 10), pixels.at(30, 10)]
      })
      const red = [255, 0, 0]
      const yellow = [255, 255, 0]
      // At half speed, the nest's green shot fills the film's first two seconds; the right starts past it.
      expect(yield* pixelsAt(0)).toEqual([red, yellow])
      expect(yield* pixelsAt(19)).toEqual([red, yellow])
      expect(yield* pixelsAt(20)).toEqual([yellow, yellow])
    }).pipe(Effect.provide(services)),
  )

  it.effect("needs no nest for a segment played once at a time: a function, its sound and line moving with it", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      const tick = Sound.synth("tick", { length: "0.1 seconds", render: () => 0.1 })
      // A recurring segment: a sound and a line, its length the line's, its props its own each time.
      const segment = (title: string, color: string) =>
        Film.shot(
          Fill,
          Effect.gen(function* () {
            yield* Sound.play(tick)
            yield* Narrator.say(title)
            return { color }
          }),
          { key: `segment-${title}` },
        )
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              yield* segment("One.", green)
              yield* Film.shot(Black, Effect.sleep("0.5 seconds"))
              yield* segment("Two, longer.", blue)
            }),
        }).pipe(Film.provide(Narrator.toLayer(fake(asked)))),
        undefined,
      )
      const timing = prepared.layout.timing
      // "One." lasts 0.4 s, so the second instance starts at 0.9 s, its sound and line with it.
      expect(timing.shots.map(({ key, start }) => [key, seconds(start)])).toEqual([
        ["segment-One.", 0],
        ["Black", 0.4],
        ["segment-Two, longer.", 0.9],
      ])
      expect(timing.sounds.map(({ start }) => seconds(start))).toEqual([0, 0.9])
      expect(prepared.captions.map(({ text, startFrame }) => [text, startFrame])).toEqual([
        ["One.", 0],
        ["Two, longer.", 9],
      ])
    }).pipe(Effect.provide(services)),
  )

  it("isn't found for a video named like an object's own property", () => {
    const cut = Cut.fromTiming({ end: Moment.makeUnsafe("1 second"), shots: [], tempo: [] }, Moment.FrameRate.make(10))
    const clip = {
      video: "toString",
      start: Moment.zero,
      end: Moment.makeUnsafe("1 second"),
      from: Duration.zero,
      to: Duration.seconds(1),
      rate: 1,
    }
    expect(Cut.nested(cut, clip, { at: Moment.zero, fps: Moment.FrameRate.make(10) })).toEqual(Option.none())
    // A cut built by hand leaves its nests out: it has none, and decodes as one.
    const { nests: _, ...without } = cut
    expect(Schema.decodeSync(Cut.Shape)(without)).toEqual(without)
    expect(
      Cut.nested(without, { ...clip, video: "inset" }, { at: Moment.zero, fps: Moment.FrameRate.make(10) }),
    ).toEqual(Option.none())
  })

  it("gives a nest's cut on the frames the time it's read at samples, not the film's", () => {
    const seconds = (value: number) => Moment.makeUnsafe(Duration.millis(value * 1000))
    const shot = (key: string, start: number, end: number) => ({
      _tag: "Props" as const,
      key,
      view: "Shot",
      start: seconds(start),
      end: seconds(end),
      props: {},
    })
    // The second shot begins at 0.04 s, in frame 0 at 24 fps and frame 1 at 30.
    const fps = Moment.FrameRate.make(24)
    const inset = Cut.fromTiming(
      { end: seconds(1), shots: [shot("first", 0, 0.04), shot("second", 0.04, 1)], tempo: [] },
      fps,
    )
    expect(inset.shots[1]?.startFrame).toBe(0)
    const thirty = Moment.FrameRate.make(30)
    const stale = { ...inset, fps: thirty }
    expect(Schema.is(Cut.Shape)(stale)).toBe(false)
    expect(Schema.is(Cut.Shape)(Cut.fromTiming(inset, thirty))).toBe(true)
    const cut: Cut.Shape = { end: seconds(1), fps, shots: [], tempo: [], nests: { inset } }
    const clip = {
      video: "inset",
      start: Moment.zero,
      end: seconds(1),
      from: Duration.zero,
      to: Duration.seconds(1),
      rate: 1,
    }
    expect(Schema.is(Cut.Shape)({ ...cut, nests: { inset: stale } })).toBe(false)
    const same = Option.getOrThrow(Cut.nested(cut, clip, { at: Moment.zero, fps }))
    expect(same.cut.shots).toBe(inset.shots)
    const nested = Option.getOrThrow(Cut.nested(cut, clip, { at: seconds(1 / 30), fps: Moment.FrameRate.make(30) }))
    expect(nested.cut.fps).toBe(30)
    expect(nested.cut.shots[1]).toMatchObject({ startFrame: 1, durationInFrames: 29 })
    expect(Option.map(Cut.at(nested.cut, nested.at), ({ key }) => key)).toEqual(Option.some("second"))
  })

  it.effect("keeps the tempo a film is provided, though nothing in the film asks for it", () =>
    Effect.gen(function* () {
      const layout = yield* Film.layout(
        Effect.gen(function* () {
          const beat = yield* Film.nest("beat", Film.shot(Black, Effect.sleep("1 second")), {
            size: { width: 20, height: 20 },
          })
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              const placed = yield* Footage.play(beat)
              expect(placed.to).toEqual(Duration.seconds(1))
              yield* Film.until(placed.end)
            }),
          )
        }),
      ).pipe(Effect.provide(Tempo.layer({ bpm: 96 })))
      expect(layout.nests.get("beat")?.timing.tempo.map(({ at, bpm }) => [seconds(at), bpm])).toEqual([[0, 96]])
    }),
  )

  it.effect("keeps a nest's takes for it alone, though the film doesn't hear them", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const said = yield* Film.nest("muted", Film.shot(Black, Narrator.say("Hello.")), {
                size: { width: 20, height: 20 },
              })
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  const placed = yield* Footage.play(said, { gain: 0 })
                  yield* Film.until(placed.end)
                }),
              )
            }),
        }).pipe(Film.provide(Narrator.toLayer(fake(asked)))),
        undefined,
      )
      expect(clipsOf(prepared)).toEqual([])
      const alone = yield* Film.nestOf(prepared, "muted")
      expect(clipsOf(alone).map(({ name, startFrame }) => [name, startFrame])).toEqual([["film/Narrator", 0]])
    }).pipe(Effect.provide(services)),
  )

  it.effect("plays its lines where a placement plays them, at its rate, and not where it's silent", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      const film = Film.make({
        video,
        defaultFont,
        captions: { view: Captions.box({ bottom: 5, fontSize: 4 }) },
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
      }).pipe(Film.provide(Narrator.toLayer(fake(asked))))
      const prepared = yield* Film.prepare(film, undefined)
      // Asked for once, and the film is the slowed placement's 2.4 s.
      expect(asked).toEqual([["Hello there."]])
      expect(prepared.video.durationInFrames).toBe(24)
      // The line is the nest's, in its own time; the film places the nest twice.
      const layout = prepared.layout
      expect(
        layout.nests.get("said")?.timing.lines.map(({ text, start, end }) => [text, seconds(start), seconds(end)]),
      ).toEqual([["Hello there.", 0, 1.2]])
      expect(layout.timing.lines).toEqual([])
      expect(
        layout.timing.nests.map(({ nest, start, end, rate }) => ({
          nest,
          start: seconds(start),
          end: seconds(end),
          rate,
        })),
      ).toEqual([
        { nest: "said", start: 0, end: 2.4, rate: 0.5 },
        { nest: "said", start: 0, end: 1.2, rate: undefined },
      ])
      // The nest's dialogue, mixed once, played by the placement that's heard: the silent one isn't.
      const clips = clipsOf(prepared)
      expect(clips.map(({ name, role, startFrame }) => ({ name, role, startFrame }))).toEqual([
        { name: "said", role: "dialogue", startFrame: 0 },
      ])
      // Written at half the mix's rate, which the mix resamples: as long as the placement, an octave down.
      const clip = clips[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      const view = new DataView(clip.wav.buffer, clip.wav.byteOffset)
      expect(view.getUint32(24, true)).toBe(24_000)
      // Two channels, two bytes each.
      expect(view.getUint32(40, true) / 4 / 24_000).toBeCloseTo(2.4, 3)
      // Captioned where it's heard.
      expect(prepared.captions.map(({ text }) => text)).toEqual(["Hello there."])
      // Only the outer film draws it, once, including beyond the end of the unretimed take.
      const labels = (node: Scene.Node): ReadonlyArray<string> =>
        node._tag === "Group" ? node.children.flatMap(labels) : node._tag === "Text" ? [node.text] : []
      for (const frame of [0, 23]) {
        expect(labels((yield* prepared.sceneAt(Film.FrameIndex.make(frame))).root)).toEqual(["Hello there."])
      }
      // Alone, the nest exports it in its own time.
      const alone = yield* Film.nestOf(prepared, "said")
      expect(labels((yield* alone.sceneAt(Film.FrameIndex.make(0))).root)).toEqual([])
      expect(alone.captions.map(({ text, startFrame }) => [text, startFrame])).toEqual([["Hello there.", 0]])
    }).pipe(Effect.provide(services)),
  )

  it.effect("warns when a voice and group are heard only inside a nest", () =>
    Effect.gen(function* () {
      const radio = Mix.group("Radio", { role: "dialogue" })
      const film = Film.make({
        video,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            const said = yield* Film.nest("said", Film.shot(Black, Narrator.say("Hello there.", { through: radio })), {
              size: { width: 20, height: 20 },
            })
            yield* Film.shot(
              Split,
              Effect.gen(function* () {
                yield* Mix.listen(Narrator)
                yield* Mix.listen(radio)
                const left = yield* Footage.play(said)
                yield* Film.until(left.end)
                return { left, right: left }
              }),
            )
          }),
      }).pipe(Film.provide(Narrator.toLayer(fake([]))))
      const prepared = yield* Film.prepare(film, undefined)
      expect(prepared.layout.timing.problems).toContainEqual(
        expect.objectContaining({
          _tag: "ListensToUnusedStrip",
          target: { _tag: "Voice", voice: Narrator.key },
          inNest: true,
        }),
      )
      expect(prepared.layout.timing.problems).toContainEqual(
        expect.objectContaining({
          _tag: "ListensToUnusedStrip",
          target: { _tag: "Group", name: radio.name },
          inNest: true,
        }),
      )
      expect(prepared.warnings.map(({ message }) => message).join("\n")).toContain("it is used inside a Film.nest")
      // Inside the nest, the voice is heard, and nothing is warned of.
      const alone = yield* Film.nestOf(prepared, "said")
      expect(alone.layout.timing.problems).toEqual([])
    }).pipe(Effect.provide(services)),
  )

  it.effect("fails with its name when it can't be laid out, as when it waits on the film", () =>
    Effect.gen(function* () {
      // A nest fails as a film does: `LayoutError` is all there is to catch.
      const error: Film.LayoutError = yield* Film.layout(
        Effect.gen(function* () {
          yield* Film.nest("waits", Film.shot(Black, Effect.never), { size: { width: 20, height: 20 } })
          yield* Film.shot(Black, Effect.sleep("1 second"))
        }),
      ).pipe(Effect.flip)
      expect(error._tag).toBe("LayoutError")
      expect(error.nest).toBe("waits")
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

  it.effect("fades its own sounds in its own time, wherever the film plays it", () =>
    Effect.gen(function* () {
      const bed = Sound.synth("bed", { length: "2 seconds", role: "music", render: () => 0.1 })
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const faded = yield* Film.nest(
                "faded",
                Film.shot(
                  Black,
                  Effect.gen(function* () {
                    yield* Sound.play(bed)
                    yield* Effect.sleep("1 second")
                    yield* Mix.fadeScoped("music", { to: 0 })
                    yield* Effect.sleep("1 second")
                  }),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Black,
                Effect.gen(function* () {
                  const placed = yield* Footage.play(faded, { rate: 0.5 })
                  yield* Film.until(placed.end)
                }),
              )
            }),
        }),
        undefined,
      )
      // From its second 1 to its end, in its own time.
      expect(
        prepared.layout.nests
          .get("faded")
          ?.timing.changes.map((change) => [change._tag, change.target, seconds(change.start), seconds(change.end)]),
      ).toEqual([["Fade", "music", 1, 2]])
      // The film's own music isn't faded.
      expect(prepared.layout.timing.changes).toEqual([])
      const [clip] = clipsOf(prepared)
      if (clip === undefined) return expect.fail("the bed is heard")
      // The nest's music, mixed in its own time with its fade, written at 24 kHz, half the mix's
      // rate: heard at the film's 1.9 seconds, its own 0.95, but not at 2.1, its own 1.05.
      const view = new DataView(clip.wav.buffer, clip.wav.byteOffset)
      expect(view.getUint32(24, true)).toBe(24_000)
      const at = (second: number) => Math.abs(clip.channels[0]?.[Math.round(second * 24_000)] ?? 0)
      expect(at(1.9)).toBeGreaterThan(0.01)
      expect(at(2.1)).toBeCloseTo(0, 6)
    }).pipe(Effect.provide(services)),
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
      expect(timing.problems.map(({ _tag, ...problem }) => [_tag, "nest" in problem ? problem.nest : ""])).toEqual([
        ["NestNeverPlaced", "outer"],
      ])
    }),
  )

  it.effect("is drawn in a still of a shot that places it, as in the film's frames, and its own shots alone", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const cut = yield* colors
              yield* Film.shot(
                Split,
                Effect.gen(function* () {
                  const left = yield* Footage.play(cut, { gain: 0 })
                  yield* Film.until(left.end)
                  return { left, right: left }
                }),
              )
            }),
        }),
        undefined,
      )
      const videos = (node: Scene.Node): number =>
        node._tag === "Group"
          ? node.children.reduce((sum, child) => sum + videos(child), 0)
          : node._tag === "Video"
            ? 1
            : 0
      const still = yield* Film.still(prepared, Split)
      expect(videos(still.root)).toBe(0)
      const { look } = yield* skiaOver(prepared.assets)
      expect((yield* look(still)).at(10, 10)).toEqual([0, 255, 0])
      // One of the nest's own shots, alone, at the nest's size, half a second in.
      const nest = yield* Film.nestOf(prepared, "colors")
      expect(nest.video).toMatchObject({ width: 20, height: 20, durationInFrames: 20 })
      expect(nest.shots).toBe(prepared.layout.nests.get("colors")?.timing.shots)
      expect(nest.shots).toBe(nest.layout.timing.shots)
      expect(nest.shots.map(({ key }) => key)).toEqual(["green", "blue"])
      const blue = yield* Film.still(nest, Fill, { key: "blue", at: "0.5 seconds" })
      expect([blue.width, blue.height]).toEqual([20, 20])
      expect((yield* look(blue)).at(10, 10)).toEqual([0, 0, 255])
      const unknown = yield* Effect.flip(Film.nestOf(prepared, "nope"))
      expect(unknown).toMatchObject({ reason: { _tag: "UnknownNestError", nest: "nope", available: ["colors"] } })
      // A nest's shots aren't the film's, and the error says where they are.
      const notFilms = yield* Effect.flip(Film.still(prepared, Fill, { key: "blue" }))
      expect(notFilms).toMatchObject({ reason: { _tag: "UnknownShotError", nests: ["colors"] } })
      expect(notFilms.message).toMatch(
        /is in the nest "colors": .* Film\.nestOf\(prepared, "colors"\), or pass --nest colors$/,
      )
    }).pipe(Effect.provide(services)),
  )

  it.effect("reports what it found likely wrong, named by it, on the film's frame a placement plays it", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const caught = yield* Film.nest(
                "caught",
                Film.shot(
                  Black,
                  Effect.gen(function* () {
                    yield* Effect.sleep("1 second")
                    yield* Effect.ignore(Mix.fadeScoped("music", { to: -1 }))
                    yield* Effect.sleep("1 second")
                  }),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(Black, Effect.sleep("0.5 seconds"))
              yield* Film.shot(
                Split,
                Effect.gen(function* () {
                  const left = yield* Footage.play(caught)
                  yield* Film.until(left.end)
                  return { left, right: left }
                }),
              )
            }),
        }),
        undefined,
      )
      // The problem is the nest's, in its own time; the film has none of its own.
      expect(prepared.layout.nests.get("caught")?.timing.problems).toHaveLength(1)
      expect(prepared.layout.timing.problems).toEqual([])
      // A second into the nest, placed half a second into the film: frame 15.
      expect(prepared.warnings.map(({ frame }) => frame)).toEqual([15])
      expect(prepared.warnings[0]?.message).toMatch(/^In the nest "caught", in its own time: A fade of the music to -1/)
      // Alone, on its own frame.
      const alone = yield* Film.nestOf(prepared, "caught")
      expect(alone.warnings.map(({ frame }) => frame)).toEqual([10])
    }).pipe(Effect.provide(services)),
  )

  it.effect("projects a warning only through placements that include the local instant", () =>
    Effect.gen(function* () {
      for (const replay of [false, true]) {
        const prepared = yield* Film.prepare(
          Film.make({
            video,
            defaultFont,
            timeline: () =>
              Effect.gen(function* () {
                const caught = yield* Film.nest(
                  "caught",
                  Film.shot(
                    Black,
                    Effect.gen(function* () {
                      yield* Effect.sleep("1 second")
                      yield* Effect.ignore(Mix.fadeScoped("music", { to: -1 }))
                      yield* Effect.sleep("1 second")
                    }),
                  ),
                  { size: { width: 20, height: 20 } },
                )
                yield* Film.shot(Black, Effect.sleep("1 second"))
                for (const key of replay ? ["trimmed", "full", "again"] : ["trimmed"]) {
                  yield* Film.shot(
                    Split,
                    Effect.gen(function* () {
                      const left = yield* Footage.play(caught, key === "trimmed" ? { from: "1.5 seconds" } : {})
                      yield* Film.until(left.end)
                      return { left, right: left }
                    }),
                    { key },
                  )
                }
              }),
          }),
        )
        // [10,15) shows local [15,20). Only the full replay at 15 contains local 10.
        expect(prepared.warnings.map(({ frame }) => frame)).toEqual(replay ? [25] : [])
        expect((yield* Film.nestOf(prepared, "caught")).warnings.map(({ frame }) => frame)).toEqual([10])
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect("maps an unseen overlay to its placement but keeps one on the nest's partial last frame", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const nested = yield* Film.nest(
                "titles",
                Film.shot(
                  Black,
                  Effect.gen(function* () {
                    yield* Effect.sleep("100 millis")
                    const brief = yield* Film.overlay(Black, { key: "brief" })
                    yield* Effect.sleep("50 millis")
                    yield* brief.stop
                    yield* Effect.sleep("50 millis")
                    yield* Film.overlay(Black, { key: "last" })
                    yield* Effect.sleep("50 millis")
                  }),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(Black, Effect.sleep("500 millis"))
              yield* Film.shot(
                Split,
                Effect.gen(function* () {
                  const left = yield* Footage.play(nested)
                  yield* Film.until(left.end)
                  return { left, right: left }
                }),
              )
            }),
        }),
      )
      const alone = yield* Film.nestOf(prepared, "titles")
      expect(alone.video.durationInFrames).toBe(3)
      expect(alone.warnings.map(({ frame }) => frame)).toEqual([1])
      expect(alone.warnings[0]?.message).toContain('The overlay "brief"')
      expect(prepared.warnings.map(({ frame }) => frame)).toEqual([6])
      expect(prepared.warnings[0]?.message).toContain('In the nest "titles"')
    }).pipe(Effect.provide(services)),
  )

  it.effect("keeps the warnings of an unused nest local", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.nest(
                "caught",
                Film.shot(
                  Black,
                  Effect.gen(function* () {
                    yield* Effect.sleep("1 second")
                    yield* Effect.ignore(Mix.fadeScoped("music", { to: -1 }))
                    yield* Effect.sleep("1 second")
                  }),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(Black, Effect.sleep("1 second"))
            }),
        }),
        undefined,
      )
      const messages = prepared.warnings.map(({ frame, message }) => [frame, message.slice(0, 60)])
      expect(messages).toContainEqual([0, expect.stringMatching(/^The nest "caught" is laid out but placed nowhere/)])
      expect(messages).toHaveLength(1)
      expect((yield* Film.nestOf(prepared, "caught")).warnings.map(({ frame }) => frame)).toEqual([10])
    }).pipe(Effect.provide(services)),
  )

  it.effect("reports a problem of a nest played at a rate whose moments fall between flicks", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const caught = yield* Film.nest(
                "caught",
                Film.shot(
                  Black,
                  Effect.gen(function* () {
                    yield* Effect.ignore(Mix.fadeScoped("music", { to: -1 }))
                    yield* Effect.sleep("1 second")
                  }),
                ),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(
                Split,
                Effect.gen(function* () {
                  const left = yield* Footage.play(caught, { rate: 1.1 })
                  yield* Film.until(left.end)
                  return { left, right: left }
                }),
              )
            }),
        }),
        undefined,
      )
      expect(prepared.warnings.map(({ frame }) => frame)).toEqual([0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("reports a nest's problem inside another nest on the frame both placements play it", () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const outer = yield* Film.nest(
                "outer",
                Effect.gen(function* () {
                  const inner = yield* Film.nest(
                    "inner",
                    Film.shot(
                      Black,
                      Effect.gen(function* () {
                        yield* Effect.sleep("1 second")
                        yield* Effect.ignore(Mix.fadeScoped("music", { to: -1 }))
                        yield* Effect.sleep("1 second")
                      }),
                    ),
                    { size: { width: 20, height: 20 } },
                  )
                  yield* Film.shot(Black, Effect.sleep("0.5 seconds"))
                  yield* Film.shot(
                    Split,
                    Effect.gen(function* () {
                      const left = yield* Footage.play(inner, { rate: 2 })
                      yield* Film.until(left.end)
                      return { left, right: left }
                    }),
                  )
                }),
                { size: { width: 40, height: 20 } },
              )
              yield* Film.shot(
                Split,
                Effect.gen(function* () {
                  const left = yield* Footage.play(outer, { from: "0.2 seconds" })
                  yield* Film.until(left.end)
                  return { left, right: left }
                }),
              )
            }),
        }),
        undefined,
      )
      // The inner's second 1 is the outer's 1 s (0.5 + 1/2), which the film plays at 0.8 s: frame 8.
      expect(prepared.warnings.map(({ frame }) => frame)).toEqual([8])
      // In the outer nest alone, its frame 10; in the inner alone, its own frame 10.
      const outer = yield* Film.nestOf(prepared, "outer")
      expect(outer.warnings.map(({ frame }) => frame)).toEqual([10])
      expect((yield* Film.nestOf(outer, "inner")).warnings.map(({ frame }) => frame)).toEqual([10])
      // Its cut, from the layout, has the nests too.
      const layout = prepared.layout
      expect(Object.keys(Cut.fromLayout(layout, Moment.FrameRate.make(10)).nests)).toEqual(["inner", "outer"])
    }).pipe(Effect.provide(services)),
  )

  it.effect("turns a moment it marked into the film's through the placement that plays it", () =>
    Effect.gen(function* () {
      const { timing } = yield* Film.layout(
        Effect.gen(function* () {
          const marked = yield* Film.nest(
            "marked",
            Effect.gen(function* () {
              yield* Film.shot(Black, Effect.sleep("1 second"), { key: "first" })
              const second = yield* Film.now
              yield* Film.shot(Black, Effect.sleep("2 seconds"), { key: "second" })
              return { second }
            }),
            { size: { width: 20, height: 20 } },
          )
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Effect.sleep("1 second")
              // From half a second in, at half speed: its second shot starts 1 s on, at 2 s.
              const placed = yield* Footage.play(marked, { from: "0.5 seconds", rate: 0.5 })
              yield* Film.until(placed.at(marked.value.second))
            }),
          )
        }),
      )
      expect(timing.shots.map(({ end }) => seconds(end))).toEqual([2])
    }),
  )

  it.effect("plays as long as the film laid it out, whatever the value given says", () =>
    Effect.gen(function* () {
      const error = yield* Film.layout(
        Effect.gen(function* () {
          const short = yield* Film.nest("short", Film.shot(Black, Effect.sleep("1 second")), {
            size: { width: 20, height: 20 },
          })
          yield* Film.shot(Black, Footage.play({ ...short, length: Duration.seconds(10) }, { from: "5 seconds" }))
        }),
      ).pipe(Effect.flip)
      expect(error.message).toMatch(/^The nest "short" plays from 5 seconds/)
    }),
  )

  it.effect("takes no name used by a video in the timeline", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const file = path.join(yield* fs.makeTempDirectoryScoped(), "colors.mp4")
      const made = ["-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", "color=red:s=20x20:d=1", file]
      expect(yield* spawner.exitCode(ChildProcess.make("ffmpeg", made))).toBe(0)
      const error = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              yield* Assets.info(Assets.video("colors", file))
              const cut = yield* colors
              yield* Film.shot(
                Split,
                Effect.gen(function* () {
                  const left = yield* Footage.play(cut)
                  yield* Film.until(left.end)
                  return { left, right: left }
                }),
              )
            }),
        }),
        undefined,
      ).pipe(Effect.flip)
      expect(error.message).toMatch(/^A nest is named "colors", as another nest, a video/)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it("plays a video or a nest, whichever a helper is given", () => {
    const either = (source: Assets.VideoFile | Film.Nest<unknown>) => Footage.play(source, { gain: 0 })
    expect(typeof either).toBe("function")
  })

  it.effect("plays a line the whole way when a placement speeds it up", () =>
    Effect.gen(function* () {
      const film = Film.make({
        video,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            const said = yield* Film.nest("fast", Film.shot(Black, Narrator.say("Hello there.")), {
              size: { width: 20, height: 20 },
            })
            yield* Film.shot(
              Split,
              Effect.gen(function* () {
                const left = yield* Footage.play(said, { rate: 2 })
                yield* Film.until(left.end)
                return { left, right: left }
              }),
            )
          }),
      }).pipe(Film.provide(Narrator.toLayer(fake([]))))
      const prepared = yield* Film.prepare(film, undefined)
      const clip = clipsOf(prepared)[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      // The nest's 1.2 s, mixed at 48 kHz, written at 96 kHz: every sample of it, 0.6 s.
      const view = new DataView(clip.wav.buffer, clip.wav.byteOffset)
      expect(view.getUint32(24, true)).toBe(96_000)
      expect(view.getUint32(40, true) / 4 / 96_000).toBeCloseTo(0.6, 3)
    }).pipe(Effect.provide(services)),
  )

  it.effect("asks for a nest's takes before refusing a placement its guessed length can't hold", () =>
    Effect.gen(function* () {
      // Any line, two seconds long.
      const long: Speech.Voice.Implementation = {
        speak: (lines) => Effect.sync(() => lines.map(() => takeOf("Twenty characters!!!"))),
      }
      const { timing } = yield* Film.layout(
        Effect.gen(function* () {
          const said = yield* Film.nest("hi", Film.shot(Black, Narrator.say("Hi.")), {
            size: { width: 20, height: 20 },
          })
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              const placed = yield* Footage.play(said, { from: "1 second" })
              yield* Film.until(placed.end)
            }),
          )
        }),
      ).pipe(Effect.provide(Narrator.toLayer(long)))
      expect(seconds(timing.end)).toBe(1)
    }),
  )
})

// Two colors side by side, so a nest cropped instead of fitted shows the wrong one.
const Halves = Video.view({
  name: "Halves",
  view: (h) =>
    h.group(
      h.rect.geometry({ at: { x: 0, y: 0 }, width: 10, height: 20 }).style({ fill: green }),
      h.rect.geometry({ at: { x: 10, y: 0 }, width: 10, height: 20 }).style({ fill: blue }),
    ),
})
const Placed = (name: string, width: number, height: number) =>
  Video.view({
    name,
    props: Schema.Struct({ clip: Footage.Clip }),
    reads: { time: Video.Time },
    view: (h) => {
      const { clip } = h.props
      return h.group(h.video.clip(clip, h.reads.time).geometry({ at: { x: 0, y: 0 }, width, height }))
    },
  })
const Inset = Placed("Inset", 10, 10)
const Whole = Placed("Whole", 40, 20)

it.effect("fits a nest inside a nest into the box its frame lays it out in", () =>
  Effect.gen(function* () {
    const film = Film.make({
      video: { width: 40, height: 20, fps: 10 },
      defaultFont,
      timeline: () =>
        Effect.gen(function* () {
          const outer = yield* Film.nest(
            "outer",
            Effect.gen(function* () {
              const inner = yield* Film.nest("inner", Film.shot(Halves, Effect.sleep("1 second")), {
                size: { width: 20, height: 20 },
              })
              yield* Film.shot(
                Inset,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(inner, { gain: 0 })
                  yield* Film.until(clip.end)
                  return { clip }
                }),
              )
            }),
            { size: { width: 40, height: 20 } },
          )
          yield* Film.shot(
            Whole,
            Effect.gen(function* () {
              const clip = yield* Footage.play(outer, { gain: 0 })
              yield* Film.until(clip.end)
              return { clip }
            }),
          )
        }),
    })
    const prepared = yield* Film.prepare(film, undefined)
    const { look } = yield* skiaOver(prepared.assets)
    const pixels = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(2)))
    expect(pixels.at(7, 2)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)
