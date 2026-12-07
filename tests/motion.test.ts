import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Scene } from "corte-video"
import * as Motion from "../packages/cli/src/reading/motion.ts"
import * as Layout from "../packages/core/src/render/layout.ts"
import { resvg, services } from "./support.ts"

// How a view's motion is read from where frames place it, without a film: frames made by hand.

const size = { width: 320, height: 180, fps: 10 }

/** A frame with one instance of Ball at `x`, as its tree names it, in a shot. */
const ball = (frame: number, x: number, { instance = "r.0", shot = "One" } = {}): Motion.Frame => ({
  frame,
  shot,
  instances: [{ view: "Ball", node: instance, instance, box: { left: x - 10, top: 80, right: x + 10, bottom: 100 } }],
})

const shots: ReadonlyArray<Motion.Shot> = [
  { name: "One", startFrame: 0, durationInFrames: 10 },
  { name: "Two", startFrame: 10, durationInFrames: 4 },
]

/** A frame with a Ball at each of `xs`, in the order it draws them, named by where they sit. */
const balls = (frame: number, xs: ReadonlyArray<number>, first = 0): Motion.Frame => ({
  frame,
  shot: "One",
  instances: xs.map((x, at) => ({
    view: "Ball",
    node: `r.${first + at}`,
    instance: `r.${first + at}`,
    box: { left: x - 10, top: 80, right: x + 10, bottom: 100 },
  })),
})

describe("motion", () => {
  it("finds a jump on a steady path, and not on a cut", () => {
    const frames = [
      ...Array.from({ length: 10 }, (_, frame) => ball(frame, 20 + 10 * frame + (frame >= 6 ? 80 : 0))),
      ...Array.from({ length: 4 }, (_, at) => ball(10 + at, 20 + 10 * at, { shot: "Two" })),
    ]
    const cuts = Motion.cutsOf(shots, 0, 14)
    expect(cuts).toEqual([{ frame: 10, from: "One", to: "Two" }])
    const motion = Motion.analyze("Ball", frames, cuts, size)
    expect(motion.paths.map(({ shot, startFrame, endFrame }) => ({ shot, startFrame, endFrame }))).toEqual([
      { shot: "One", startFrame: 0, endFrame: 9 },
      { shot: "Two", startFrame: 10, endFrame: 13 },
    ])
    expect(motion.events).toEqual([
      { kind: "jump", frame: 6, path: 0, from: { x: 70, y: 90 }, to: { x: 160, y: 90 }, pixels: 90, around: 10 },
    ])
  })

  it("finds a thing that moves once, out of rest and back into it", () => {
    const frames = Array.from({ length: 8 }, (_, frame) => ball(frame, frame < 4 ? 50 : 90))
    expect(Motion.analyze("Ball", frames, [], size).events).toMatchObject([{ kind: "jump", frame: 4, pixels: 40 }])
  })

  it("finds a thing gone away for one frame and back, both steps of it", () => {
    const frames = [50, 50, 150, 50, 50].map((x, frame) => ball(frame, x))
    expect(Motion.analyze("Ball", frames, [], size).events).toMatchObject([
      { kind: "jump", frame: 2, from: { x: 50 }, to: { x: 150 }, around: 0 },
      { kind: "jump", frame: 3, from: { x: 150 }, to: { x: 50 }, around: 0 },
    ])
  })

  it("lets a smooth ease pass, slow and then fast", () => {
    const frames = Array.from({ length: 12 }, (_, frame) => ball(frame, 20 + 2 * frame * frame))
    expect(Motion.analyze("Ball", frames, [], size).events).toEqual([])
  })

  it("lets a fast move pass after a long slow drift: a jump is told from its neighbors, not the path", () => {
    // A drift of 2 px a frame for 40 frames, then a move that eases in and out over 20 frames.
    const ease = (t: number) => (1 - Math.cos(Math.PI * t)) / 2
    const frames = Array.from({ length: 60 }, (_, frame) =>
      ball(frame, frame < 40 ? 20 + 2 * frame : 100 + 900 * ease((frame - 40) / 19)),
    )
    expect(Motion.analyze("Ball", frames, [], { ...size, width: 1200 }).events).toEqual([])
  })

  it("keeps one path when the tree renames the instance in the same shot", () => {
    const frames = Array.from({ length: 6 }, (_, frame) =>
      ball(frame, 20 + 10 * frame, { instance: frame < 3 ? "r.0" : "r.1" }),
    )
    const motion = Motion.analyze("Ball", frames, [], size)
    expect(motion.paths).toHaveLength(1)
    expect(motion.events).toEqual([])
  })

  it("keeps each instance on its path when something drawn before them shifts where they sit", () => {
    // Two still balls, r.0 and r.1, then r.1 and r.2 once something is drawn before them.
    const frames = [0, 1, 2, 3, 4, 5].map((frame) => balls(frame, [50, 200], frame < 3 ? 0 : 1))
    const motion = Motion.analyze("Ball", frames, [], size)
    expect(motion.paths.map(({ travelled, samples }) => [travelled, samples.length])).toEqual([
      [0, 6],
      [0, 6],
    ])
    expect(motion.events).toEqual([])
  })

  it("pairs what's left the nearest way when one of several goes", () => {
    // Three balls; the middle one goes at frame 3, and the third's place in the tree shifts.
    const frames = [0, 1, 2, 3, 4].map((frame) => balls(frame, frame < 3 ? [50, 120, 200] : [50, 200]))
    const motion = Motion.analyze("Ball", frames, [], size)
    expect(motion.events).toEqual([{ kind: "exits", frame: 3, path: 1, to: "nowhere" }])
    expect(motion.paths.map(({ endFrame, travelled }) => [endFrame, travelled])).toEqual([
      [4, 0],
      [2, 0],
      [4, 0],
    ])
  })

  it("takes a cut from where the shot starts, however sparse the samples, a short shot too", () => {
    const film: ReadonlyArray<Motion.Shot> = [
      { name: "Field", startFrame: 0, durationInFrames: 20 },
      { name: "Flash", startFrame: 20, durationInFrames: 3 },
      { name: "Field again", startFrame: 23, durationInFrames: 10 },
    ]
    expect(Motion.cutsOf(film, 0, 33)).toEqual([
      { frame: 20, from: "Field", to: "Flash" },
      { frame: 23, from: "Flash", to: "Field again" },
    ])
    expect(Motion.cutsOf(film, 20, 30)).toEqual([{ frame: 23, from: "Flash", to: "Field again" }])
    // Every 6 frames, 18 then 24: the cut between them ends the path, though both say "Field".
    const frames = [0, 6, 12, 18, 24, 30].map((frame) => ball(frame, 20 + 10 * frame, { shot: "Field" }))
    expect(Motion.analyze("Ball", frames, Motion.cutsOf(film, 0, 33), size).paths).toHaveLength(2)
  })

  it("says where something entered or jumped only to within the frames between samples", () => {
    const wide = { ...size, width: 1000 }
    const gone: Motion.Frame = { frame: 4, shot: "One", instances: [] }
    const frames = [
      ball(0, 20),
      gone,
      ...[8, 12, 16, 20].map((frame) => ball(frame, 20 + 10 * frame + (frame >= 16 ? 300 : 0))),
    ]
    const motion = Motion.analyze("Ball", frames, [], wide)
    expect(motion.events).toEqual([
      { kind: "exits", frame: 4, path: 0, to: "nowhere", within: [1, 4] },
      { kind: "enters", frame: 8, path: 1, from: "nowhere", within: [5, 8] },
      {
        kind: "jump",
        frame: 16,
        path: 1,
        from: { x: 140, y: 90 },
        to: { x: 480, y: 90 },
        pixels: 340,
        around: 10,
        within: [13, 16],
      },
    ])
    expect(Motion.warningsOf(4)).toHaveLength(1)
    expect(Motion.warningsOf(1)).toEqual([])
  })

  it("claims no jump on a path of one step, with nothing to compare it to", () => {
    const frames = [ball(0, 20), ball(4, 300)]
    expect(Motion.analyze("Ball", frames, [], size).events).toEqual([])
  })
})

it.effect("draws the trail over its frame laid out as it was, an aligned root where it was", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const box = Scene.Rect({ width: 100, height: 50, fill: "#FFFFFF" })
    const reference = Scene.Frame({ width: 400, height: 200, root: Scene.Group({ align: "center", children: [box] }) })
    const laid = Layout.lay(Motion.trail(reference, [], { labeled: false }), loaded.fonts, new Map())
    expect(laid.boxes.get(box)).toEqual({ x: 0, y: 0, width: 100, height: 50 })
    expect(laid.boxes.get(reference.root)).toEqual({ x: 150, y: 75, width: 100, height: 50 })
  }).pipe(Effect.provide(services)),
)
