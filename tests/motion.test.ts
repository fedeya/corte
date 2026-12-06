import { describe, expect, it } from "vitest"
import * as Motion from "../packages/cli/src/motion.ts"

// How a view's motion is read from where frames place it, without a film: frames made by hand.

const size = { width: 320, height: 180, fps: 10 }

/** A frame with one instance of Ball at `x`, as its tree names it, in a shot. */
const ball = (frame: number, x: number, { instance = "r.0", shot = "One" } = {}): Motion.Frame => ({
  frame,
  shot,
  instances: [{ view: "Ball", node: instance, instance, box: { left: x - 10, top: 80, right: x + 10, bottom: 100 } }],
})

describe("motion", () => {
  it("finds a jump on a steady path, and not on a cut", () => {
    const frames = [
      ...Array.from({ length: 10 }, (_, frame) => ball(frame, 20 + 10 * frame + (frame >= 6 ? 80 : 0))),
      ...Array.from({ length: 4 }, (_, at) => ball(10 + at, 20 + 10 * at, { shot: "Two" })),
    ]
    const motion = Motion.analyze("Ball", frames, size)
    expect(Motion.cutsOf(frames)).toEqual([{ frame: 10, from: "One", to: "Two" }])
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
    expect(Motion.analyze("Ball", frames, size).events).toMatchObject([{ kind: "jump", frame: 4, pixels: 40 }])
  })

  it("lets a smooth ease pass, slow and then fast", () => {
    const frames = Array.from({ length: 12 }, (_, frame) => ball(frame, 20 + 2 * frame * frame))
    expect(Motion.analyze("Ball", frames, size).events).toEqual([])
  })

  it("lets a fast move pass after a long slow drift: a jump is told from its neighbors, not the path", () => {
    // A drift of 2 px a frame for 40 frames, then a move that eases in and out over 20 frames.
    const ease = (t: number) => (1 - Math.cos(Math.PI * t)) / 2
    const frames = Array.from({ length: 60 }, (_, frame) =>
      ball(frame, frame < 40 ? 20 + 2 * frame : 100 + 900 * ease((frame - 40) / 19)),
    )
    expect(Motion.analyze("Ball", frames, { ...size, width: 1200 }).events).toEqual([])
  })

  it("keeps one path when the tree renames the instance in the same shot", () => {
    const frames = Array.from({ length: 6 }, (_, frame) =>
      ball(frame, 20 + 10 * frame, { instance: frame < 3 ? "r.0" : "r.1" }),
    )
    const motion = Motion.analyze("Ball", frames, size)
    expect(motion.paths).toHaveLength(1)
    expect(motion.events).toEqual([])
  })

  it("says where something entered or jumped only to within the frames between samples", () => {
    const wide = { ...size, width: 1000 }
    const gone: Motion.Frame = { frame: 4, shot: "One", instances: [] }
    const frames = [
      ball(0, 20),
      gone,
      ...[8, 12, 16, 20].map((frame) => ball(frame, 20 + 10 * frame + (frame >= 16 ? 300 : 0))),
    ]
    const motion = Motion.analyze("Ball", frames, wide)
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
    expect(Motion.analyze("Ball", frames, size).events).toEqual([])
  })
})
