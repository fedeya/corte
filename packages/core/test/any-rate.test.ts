import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Animation, Easing, Film, Moment, type Scene, Transition, Video } from "corte-video"
import { assets } from "../../../examples/hello-video/settings.ts"
import { services } from "../../../tests/support.ts"

// One film drawn at 24, 30, 60 and 30000/1001 frames a second: what a view reads of its time means
// the same at each of them. Two shots of two seconds, the second fading in over the first for half
// a second, each with a hit 0.73 s in and a landing 1.4 s in, neither on a frame at any of the rates.
// Each view writes what it reads in a label, and the test reads the labels off every frame's scene.

const hitAt = 0.73
const landAt = 1.4
const shotLength = 2
const fade = 0.5
const bounce = Easing.spring({ overshoot: 0.2 })

// What a shot's view reads of its time on a frame.
const Read = Schema.TaggedStruct("Read", {
  name: Schema.String,
  age: Schema.Finite,
  left: Schema.Finite,
  frame: Schema.Finite,
  since: Schema.Finite,
  first: Schema.Boolean,
  rest: Schema.Boolean,
  before: Schema.Boolean,
  after: Schema.Boolean,
  lead: Schema.Boolean,
  between: Schema.Boolean,
  tail: Schema.Boolean,
  empty: Schema.Array(Schema.Boolean),
  whole: Schema.Finite,
  glide: Schema.Finite,
  pop: Schema.Finite,
  sprung: Schema.Finite,
  track: Schema.Finite,
  twos: Schema.Finite,
  twelves: Schema.Finite,
})
// What a window inside it reads, drawn only while it's open: one from the hit to the landing, one
// inside that, and two with no length.
const Outer = Schema.TaggedStruct("Outer", { name: Schema.String, age: Schema.Finite, left: Schema.Finite })
const Inner = Schema.TaggedStruct("Inner", { name: Schema.String, age: Schema.Finite, left: Schema.Finite })
const Nothing = Schema.TaggedStruct("Nothing", { name: Schema.String })
const Label = Schema.fromJsonString(Schema.Union([Read, Outer, Inner, Nothing]))
const write = Schema.encodeSync(Label)
const readLabel = Schema.decodeSync(Label)

const Line = (h: Video.H, label: typeof Label.Type) =>
  h.label
    .geometry({ at: { x: 0, y: 10 }, anchor: { y: "baseline" } })
    .style({ fontSize: 8, fill: "#FFFFFF" })
    .children(write(label))

const Probe = Video.view({
  name: "Probe",
  props: Schema.Struct({ name: Schema.String, hit: Moment.Moment, land: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const { name, hit, land } = h.props
    const open = (window: Video.Window) => Video.within(now, window)
    return h.group(
      Line(h, {
        _tag: "Read",
        name,
        age: now.age,
        left: now.remaining,
        frame: Video.frame(now),
        since: Video.since(now, hit),
        // Windows that meet: at a span into the shot, and at a mark.
        first: open({ length: "0.5 seconds" }),
        rest: open({ start: "0.5 seconds" }),
        before: open({ end: hit }),
        after: open({ start: hit }),
        lead: open({ end: hit, length: "0.3 seconds" }),
        between: open({ start: hit, end: land }),
        tail: open({ last: "0.4 seconds" }),
        // Windows with no length.
        empty: [
          open({ length: "0 seconds" }),
          open({ length: "-1 seconds" }),
          open({ last: "0 seconds" }),
          open({ start: hit, length: "0 seconds" }),
          open({ end: hit, length: "-1 seconds" }),
          open({ start: land, end: hit }),
        ],
        whole: Animation.progress(now),
        glide: Animation.progress(now, { start: "0.5 seconds", length: "1 second" }),
        pop: Animation.progress(now, { start: hit, length: "0.4 seconds" }),
        sprung: Animation.progress(now, { start: hit, length: "0.4 seconds" }, { easing: bounce }),
        track: Animation.interpolate(now, [
          ["0 seconds", 0],
          [hit, 10],
          [land, 4],
        ]),
        twos: Video.frame(Video.posterize(now, { frames: 2 })),
        twelves: Video.posterize(now, { rate: 12 }).age,
      }),
      Video.during(h, { key: "outer", start: hit, end: land }, (outer) =>
        h.group(
          Line(h, { _tag: "Outer", name, age: outer.age, left: outer.remaining }),
          Video.during(h, { key: "inner", start: "0.2 seconds", length: "0.3 seconds" }, (inner) =>
            Line(h, { _tag: "Inner", name, age: inner.age, left: inner.remaining }),
          ),
        ),
      ),
      Video.during(h, { key: "none", length: "0 seconds" }, () => Line(h, { _tag: "Nothing", name })),
      Video.during(h, { key: "none-last", last: "0 seconds" }, () => Line(h, { _tag: "Nothing", name })),
    )
  },
})

const script = (name: string) =>
  Effect.gen(function* () {
    yield* Effect.sleep("0.73 seconds")
    const hit = yield* Film.now
    yield* Effect.sleep("0.67 seconds")
    const land = yield* Film.now
    yield* Effect.sleep("0.6 seconds")
    return { name, hit, land }
  })

const film = (fps: number) =>
  Film.make({
    video: { width: 40, height: 24, fps },
    fonts: assets.fonts,
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Probe, script("a"), { key: "a" })
        yield* Film.shot(Probe, script("b"), { key: "b", transition: Transition.fade("0.5 seconds") })
      }),
  })

// Every label under a node: a fade draws both its shots under one.
const labels = (node: Scene.Node): ReadonlyArray<typeof Label.Type> =>
  node._tag === "Group" ? node.children.flatMap(labels) : node._tag === "Text" ? [readLabel(node.text)] : []

interface Drawn {
  readonly read: typeof Read.Type
  readonly outer: typeof Outer.Type | undefined
  readonly inner: typeof Inner.Type | undefined
  readonly nothing: boolean
}

// What each shot's view read on every frame of the film at `fps`: `frames[k].a` and `frames[k].b`.
const draw = Effect.fnUntraced(function* (fps: number) {
  const prepared = yield* Film.prepare(film(fps), undefined)
  const frames: Array<{ readonly a: Drawn | undefined; readonly b: Drawn | undefined }> = []
  for (let frame = 0; frame < prepared.video.durationInFrames; frame++) {
    const written = labels((yield* prepared.sceneAt(Film.FrameIndex.make(frame))).root)
    const of = (name: string): Drawn | undefined => {
      const own = written.filter((label) => label.name === name)
      const read = own.find((label) => label._tag === "Read")
      if (read === undefined) return undefined
      return {
        read,
        outer: own.find((label) => label._tag === "Outer"),
        inner: own.find((label) => label._tag === "Inner"),
        nothing: own.some((label) => label._tag === "Nothing"),
      }
    }
    frames.push({ a: of("a"), b: of("b") })
  }
  return frames
})

const clamp = (value: number) => Math.min(1, Math.max(0, value))
// Past a hair of rounding, so a frame that falls exactly on a window's edge is on the side it's on.
const hair = 1e-9
const rates = [24, 30, 60, 30_000 / 1001] as const

describe("a film at any frame rate", () => {
  it.effect(
    "reads the same times, windows and motion off every frame, in the shots and through the fade between them",
    () =>
      Effect.gen(function* () {
        for (const fps of rates) {
          const rate = Moment.FrameRate.make(fps)
          const frames = yield* draw(fps)
          // A moment of the film is read as the frame it falls in: the cut, the hits, the landings.
          const frameOf = (seconds: number) => Moment.toFrame(Moment.makeUnsafe(`${seconds} seconds`), rate)
          const cut = frameOf(shotLength)
          const shots = { a: { start: 0, end: cut, from: 0 }, b: { start: cut, end: frames.length, from: shotLength } }
          expect(frames.length, `${fps} fps`).toBe(Math.round(2 * shotLength * fps))

          for (const name of ["a", "b"] as const) {
            const shot = shots[name]
            const hit = frameOf(shot.from + hitAt)
            const land = frameOf(shot.from + landAt)
            for (const [k, frame] of frames.entries()) {
              const drawn = frame[name]
              if (drawn === undefined) continue
              const { read } = drawn
              const where = `${fps} fps, frame ${k}, shot ${name}`
              const seconds = (count: number) => count / fps
              const age = seconds(k - shot.start)
              const sinceHit = seconds(k - hit)

              // The clock: seconds from the frame the shot starts on, to the one it ends on.
              expect(read.age, where).toBeCloseTo(age, 9)
              expect(read.left, where).toBeCloseTo(seconds(shot.end - k), 9)
              expect(read.frame, where).toBe(k - shot.start)
              // A mark: seconds since the frame it falls in.
              expect(read.since, where).toBeCloseTo(sinceHit, 9)

              // Two windows that meet never share a frame, and never leave one out between them,
              // in the shot or in the fade: at a span into the shot, and at a mark.
              expect([read.first, read.rest], where).toEqual([age < 0.5 - hair, age >= 0.5 - hair])
              expect([read.before, read.after], where).toEqual([k < hit, k >= hit])
              expect(read.between, where).toBe(k >= hit && k < land)
              expect(read.lead, where).toBe(sinceHit >= -0.3 - hair && sinceHit < 0)
              // The last 0.4 s of the shot, still on as the shot fades out.
              expect(read.tail, where).toBe(seconds(shot.end - k) <= 0.4 + hair)
              // A window with no length is open nowhere, and draws nothing.
              expect(read.empty, where).toEqual([false, false, false, false, false, false])
              expect(drawn.nothing, where).toBe(false)

              // Motion: counted from the frames its marks fall in, held at its ends through the fade.
              expect(read.whole, where).toBeCloseTo(clamp((k - shot.start) / (shot.end - shot.start)), 9)
              expect(read.glide, where).toBeCloseTo(clamp(age - 0.5), 9)
              expect(read.pop, where).toBeCloseTo(clamp(sinceHit / 0.4), 9)
              expect(read.sprung, where).toBeCloseTo(Easing.evaluate(bounce, clamp(sinceHit / 0.4)), 9)
              const along =
                k <= shot.start
                  ? 0
                  : k < hit
                    ? (10 * (k - shot.start)) / (hit - shot.start)
                    : k < land
                      ? 10 - (6 * (k - hit)) / (land - hit)
                      : 4
              expect(read.track, where).toBeCloseTo(along, 9)
              // And never further from the motion as written, in the film's own seconds, than a
              // frame's worth: the hit is 0.73 s into the shot whatever the rate.
              const written = k / fps - shot.from
              expect(Math.abs(read.glide - clamp(written - 0.5)), where).toBeLessThanOrEqual(1 / fps + hair)
              expect(Math.abs(read.pop - clamp((written - hitAt) / 0.4)), where).toBeLessThanOrEqual(
                1 / fps / 0.4 + hair,
              )
              const ideal =
                written <= 0
                  ? 0
                  : written < hitAt
                    ? (10 * written) / hitAt
                    : written < landAt
                      ? 10 - (6 * (written - hitAt)) / (landAt - hitAt)
                      : 4
              expect(Math.abs(read.track - ideal), where).toBeLessThanOrEqual((2 * 10) / hitAt / fps)

              // A window inside a window: the outer from the hit to the landing, the inner from
              // 0.2 s into it for 0.3 s, in exact time from the frame the outer opens on.
              expect(drawn.outer !== undefined, where).toBe(k >= hit && k < land)
              expect(drawn.inner !== undefined, where).toBe(
                k >= hit && k < land && sinceHit >= 0.2 - hair && sinceHit < 0.5 - hair,
              )
              if (drawn.outer !== undefined) {
                expect(drawn.outer.age, where).toBeCloseTo(sinceHit, 9)
                expect(drawn.outer.left, where).toBeCloseTo(seconds(land - k), 9)
              }
              if (drawn.inner !== undefined) {
                expect(drawn.inner.age, where).toBeCloseTo(sinceHit - 0.2, 9)
                expect(drawn.inner.left, where).toBeCloseTo(0.5 - sinceHit, 9)
              }

              // Held poses. On twos: a pose every two frames, so a pose lasts longer at a lower
              // rate. Twelve a second: a pose every twelfth of a second, at every rate.
              expect(read.twos, where).toBe(2 * Math.floor((k - shot.start) / 2))
              expect(read.twelves, where).toBeCloseTo(Math.floor(age * 12 + hair) / 12, 9)
            }
          }

          // The fade draws both shots for half a second, to within a frame: the first past its end,
          // the second before its start.
          const both = frames.filter((frame) => frame.a !== undefined && frame.b !== undefined)
          expect(Math.abs(both.length / fps - fade), `${fps} fps`).toBeLessThanOrEqual(1 / fps + hair)
          expect(
            both.some((frame) => (frame.a?.read.left ?? 1) < 0),
            `${fps} fps`,
          ).toBe(true)
          expect(
            both.some((frame) => (frame.b?.read.age ?? 0) < 0),
            `${fps} fps`,
          ).toBe(true)

          // In the first shot's own two seconds: as many poses on twos as half its frames, and
          // twenty-four at twelve a second whatever the rate.
          const own = frames.slice(0, cut).map((frame) => frame.a?.read)
          expect(new Set(own.map((read) => read?.twos)).size, `${fps} fps`).toBe(Math.ceil(cut / 2))
          expect(new Set(own.map((read) => read?.twelves)).size, `${fps} fps`).toBe(24)
        }
      }).pipe(Effect.provide(services)),
    120_000,
  )

  it.effect(
    "shows the same thing at the same time at 24, 30 and 60 frames a second",
    () =>
      Effect.gen(function* () {
        // Every sixth of a second is a frame at all three rates: 4, 5 and 10 frames apart.
        const [slow, mid, fast] = yield* Effect.forEach([24, 30, 60] as const, (fps) =>
          draw(fps).pipe(Effect.map((frames) => ({ fps, frames, step: fps / 6 }))),
        )
        if (slow === undefined || mid === undefined || fast === undefined) return
        for (let sixth = 0; sixth < 24; sixth++) {
          for (const name of ["a", "b"] as const) {
            const at = [slow, mid, fast].map(({ frames, step }) => frames[sixth * step]?.[name])
            const where = `${sixth}/6 s, shot ${name}`
            // The same shots are on the screen.
            expect(new Set(at.map((drawn) => drawn === undefined)).size, where).toBe(1)
            const [first, ...others] = at.flatMap((drawn) => (drawn === undefined ? [] : [drawn.read]))
            if (first === undefined) continue
            for (const other of others) {
              // What counts from the shot's start, which is on a frame at each rate, is the same.
              expect(other.age, where).toBeCloseTo(first.age, 9)
              expect(other.left, where).toBeCloseTo(first.left, 9)
              expect(other.whole, where).toBeCloseTo(first.whole, 9)
              expect(other.glide, where).toBeCloseTo(first.glide, 9)
              expect(other.twelves, where).toBeCloseTo(first.twelves, 9)
              expect([other.first, other.rest, other.tail], where).toEqual([first.first, first.rest, first.tail])
              // What counts from a mark between frames is within the slowest rate's frame of it.
              expect(Math.abs(other.since - first.since), where).toBeLessThanOrEqual(1 / 24 + hair)
              expect(Math.abs(other.pop - first.pop), where).toBeLessThanOrEqual(1 / 24 / 0.4 + hair)
              expect(Math.abs(other.track - first.track), where).toBeLessThanOrEqual((2 * 10) / hitAt / 24)
            }
          }
        }
      }).pipe(Effect.provide(services)),
    120_000,
  )
})
