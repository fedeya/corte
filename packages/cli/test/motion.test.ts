import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Scene } from "corte-video"
import * as Motion from "../src/reading/motion.ts"
import * as Layout from "../../core/src/layout/layout.ts"
import { skia, services } from "../../../tests/support.ts"

// How a view's motion is read from where frames place it, without a film: frames made by hand.

const size = { width: 320, height: 180, fps: 10 }

/** A frame with one instance of Ball at `x`, as its tree names it, in a shot. */
const ball = (frame: number, x: number, { instance = "r.0", shot = "One" } = {}): Motion.Frame => ({
  frame,
  shot,
  instances: [{ view: "Ball", node: instance, instance, box: { left: x - 10, top: 80, right: x + 10, bottom: 100 } }],
})

const shots: ReadonlyArray<Motion.Shot> = [
  { key: "One", startFrame: 0, durationInFrames: 10 },
  { key: "Two", startFrame: 10, durationInFrames: 4 },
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
      { key: "Field", startFrame: 0, durationInFrames: 20 },
      { key: "Flash", startFrame: 20, durationInFrames: 3 },
      { key: "Field again", startFrame: 23, durationInFrames: 10 },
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

describe("drawings", () => {
  // A full HD film at 24 fps, where a jump is at least 44 px: a fiftieth of the diagonal.
  const film = { width: 1920, height: 1080, fps: 24 }

  /** A frame with a Fox at `x` drawing pose `pose`: the same pose is the same nodes. */
  const fox = (frame: number, x: number, pose: number): Motion.Frame => ({
    frame,
    shot: "One",
    instances: [
      {
        view: "Fox",
        node: "r.0",
        instance: "r.0",
        box: { left: x - 20, top: 500, right: x + 20, bottom: 540 },
        drawing: [Scene.Rect({ key: `pose ${pose}`, width: 40, height: 40, fill: "#E8543A" })],
      },
    ],
  })

  it("reads a walk on twos as drawings held two frames, each step over the two, and no jumps", () => {
    const frames = Array.from({ length: 24 }, (_, frame) => {
      const pose = Math.floor(frame / 2)
      return fox(frame, 100 + 60 * pose, pose)
    })
    const motion = Motion.analyze("Fox", frames, [], film)
    expect(motion.events).toEqual([])
    const [path] = motion.paths
    expect(path?.drawings).toHaveLength(12)
    expect(path?.drawings.every(({ frames }) => frames === 2)).toBe(true)
    expect(path?.drawings[1]).toEqual({
      startFrame: 2,
      frames: 2,
      box: { left: 140, top: 500, right: 180, bottom: 540 },
      center: { x: 160, y: 520 },
      moved: 60,
    })
    expect(Motion.describe(motion)).toContain(
      "    12 drawings, on twos, each moving 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60 px",
    )
  })

  it("still finds a drawing that pops on twos, against the drawings around it", () => {
    const frames = Array.from({ length: 24 }, (_, frame) => {
      const pose = Math.floor(frame / 2)
      return fox(frame, 100 + 20 * pose + (pose === 6 ? 300 : 0), pose)
    })
    expect(Motion.analyze("Fox", frames, [], film).events).toMatchObject([
      { kind: "jump", frame: 12, pixels: 320, around: 10 },
      { kind: "jump", frame: 14, pixels: 280, around: 10 },
    ])
  })

  it("keeps one drawing for a thing moved on twos by what holds it, and steps it over the two frames", () => {
    const frames = Array.from({ length: 24 }, (_, frame) => fox(frame, 100 + 60 * Math.floor(frame / 2), 0))
    const motion = Motion.analyze("Fox", frames, [], film)
    expect(motion.events).toEqual([])
    expect(motion.paths[0]?.drawings).toHaveLength(1)
    expect(Motion.describe(motion)).toContain("    one drawing throughout")
  })

  it("reads drawings on twos under a camera that moves on every frame", () => {
    const frames = Array.from({ length: 24 }, (_, frame) => {
      const pose = Math.floor(frame / 2)
      return fox(frame, 100 + 60 * pose + 4 * frame, pose)
    })
    const motion = Motion.analyze("Fox", frames, [], film)
    expect(motion.events).toEqual([])
    expect(motion.paths[0]?.drawings).toHaveLength(12)
  })

  it("finds a drawing that pops on a frame it's held, under a camera moving on ones", () => {
    // Drawings on twos; on frame 5, the second frame of a drawing, it's 300 px off, and back on 6.
    const xs = [100, 100, 120, 120, 140, 440, 160, 160, 180, 180, 200, 200]
    const frames = xs.map((x, frame) => fox(frame, x, Math.floor(frame / 2)))
    expect(Motion.analyze("Fox", frames, [], film).events).toMatchObject([{ kind: "jump", frame: 5, pixels: 300 }])
  })

  it("tells each drawing by the instance that draws it, two drawn in one box apart", () => {
    const frames = Array.from({ length: 4 }, (_, frame): Motion.Frame => {
      const drawn = (instance: string, pose: number) => ({
        view: "Fox",
        node: instance,
        instance,
        box: { left: 80, top: 500, right: 120, bottom: 540 },
        drawing: [Scene.Rect({ key: `pose ${pose}`, width: 40, height: 40 })],
      })
      return { frame, shot: "One", instances: [drawn("r.0", 0), drawn("r.1", Math.floor(frame / 2) + 1)] }
    })
    const { motion, instances } = Motion.follow("Fox", frames, [], film)
    expect(motion.paths.map(({ drawings }) => drawings.length)).toEqual([1, 2])
    expect(instances).toEqual([["r.0"], ["r.1", "r.1"]])
  })

  it("tells a drawing held long from one on twos: what rests half a second and moves at once jumps", () => {
    const frames = Array.from({ length: 24 }, (_, frame) => fox(frame, frame < 12 ? 100 : 200, 0))
    expect(Motion.analyze("Fox", frames, [], film).events).toMatchObject([{ kind: "jump", frame: 12, pixels: 100 }])
  })

  it("names the cadence of drawings held unevenly, and of drawings held alike longer than fours", () => {
    const uneven = [2, 2, 3, 3, 1, 1].flatMap((frames, pose) => Array.from({ length: frames }, () => pose))
    const frames = uneven.map((pose, frame) => fox(frame, 100 + 10 * pose, pose))
    expect(Motion.describe(Motion.analyze("Fox", frames, [], film))).toContain(
      "    6 drawings, held 2, 2, 3, 3, 1, 1 frames, each moving 10, 10, 10, 10, 10 px",
    )
    const sixes = Array.from({ length: 18 }, (_, frame) => fox(frame, 100, Math.floor(frame / 6)))
    expect(Motion.describe(Motion.analyze("Fox", sixes, [], film))).toContain(
      "    3 drawings, each held 6 frames, each moving 0, 0 px",
    )
  })
})

it.effect("draws the trail over its frame laid out as it was, an aligned root where it was", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const box = Scene.Rect({ width: 100, height: 50, fill: "#FFFFFF" })
    const reference = Scene.Frame({ width: 400, height: 200, root: Scene.Group({ align: "center", children: [box] }) })
    const laid = Layout.lay(Motion.trail(reference, [], [], { labeled: false }), loaded.fonts, new Map())
    expect(laid.boxes.get(box)).toEqual({ x: 0, y: 0, width: 100, height: 50 })
    expect(laid.boxes.get(reference.root)).toEqual({ x: 150, y: 75, width: 100, height: 50 })
  }).pipe(Effect.provide(services)),
)
