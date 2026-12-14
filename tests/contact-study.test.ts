import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Space, Video } from "corte-video"
import study, { asBuilt, piano, stepping, type Setup } from "../examples/6.3-astra/Contact.ts"
import { pitch } from "../examples/6.3-astra/Fingering.ts"
import { services, skiaOver } from "./support.ts"
import { spaceReady } from "./space-support.ts"

type Vec3 = Space.Vec3
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const length = (a: Vec3) => Math.hypot(...a)
const fps = 30
const frames = 138
const now = (age: number) => Video.makeNow({ age, length: "4.6 seconds", fps })

// What the panels measure, frame by frame: each fingertip on its key and the foot on what it
// stands on.
const measure = (age: number, setup: Setup) => {
  const time = now(age)
  const { board, played } = piano(time, setup)
  return { board, fingers: played, foot: stepping(time) }
}

const revisions: ReadonlyArray<Setup> = [
  asBuilt,
  { ...asBuilt, pivot: -0.55 },
  { ...asBuilt, pivot: -0.82 },
  { ...asBuilt, top: 0.16 },
  { ...asBuilt, top: 0.06 },
  { ...asBuilt, lead: 1 },
  { ...asBuilt, lead: 2.6 },
]

it("holds each fingertip on its key while the key goes down and the wrist leads, through revisions", () => {
  for (const setup of revisions) {
    let previous: ReturnType<typeof measure> | undefined
    let held = 0
    // Every frame, and a third of the way between frames.
    for (let step = 0; step < frames * 3; step++) {
      const age = step / (3 * fps)
      const sample = measure(age, setup)
      sample.fingers.forEach(({ pose, touching }, index) => {
        if (!touching) return
        held++
        // No gap, no slip, no penetration, and no joint forced against a stop.
        expect(pose.reached, `finger ${index} at ${age}s`).toBe(true)
        expect(Math.abs(pose.contact?.gap ?? 1)).toBeLessThan(1e-9)
        expect(pose.contact?.slip ?? 1).toBeLessThan(1e-9)
        expect(pose.joints.every((joint) => joint.stop === undefined)).toBe(true)
      })
      const { leg, foot } = sample.foot
      expect(leg.reached, `foot at ${age}s`).toBe(true)
      if (foot.touching) {
        expect(Math.abs(leg.contact?.gap ?? 1)).toBeLessThan(1e-9)
        expect(leg.contact?.slip ?? 1).toBeLessThan(1e-9)
      }
      // Joints never pop: no joint moves more than fifteen times as far as the chain's root or
      // tip. As built it's under two; with the hinge moved back, the index plays nearly straight,
      // where a little more reach turns its joints the most.
      if (previous !== undefined) {
        sample.fingers.forEach(({ pose }, index) => {
          const before = previous?.fingers[index]?.pose.points ?? pose.points
          const moved = (joint: number) => length(sub(pose.points[joint] ?? pose.points[0], before[joint] ?? before[0]))
          const ends = Math.max(moved(0), moved(pose.points.length - 1))
          const most = Math.max(...pose.points.map((_, joint) => moved(joint)))
          expect(most).toBeLessThanOrEqual(15 * ends + 1e-9)
        })
      }
      previous = sample
    }
    expect(held).toBeGreaterThan(300)
  }
})

it("says by how much a revision puts a key out of a finger's reach, along the key and off it, without stretching", () => {
  // The hinge 0.17 further back takes the index's key past where it reaches.
  const setup = { ...asBuilt, pivot: -0.9 }
  let missed = 0
  for (let step = 0; step < frames * 3; step++) {
    const { fingers } = measure(step / (3 * fps), setup)
    for (const { pose, touching } of fingers) {
      if (!touching || pose.reached) continue
      missed++
      expect(pose.miss).toBeGreaterThan(0)
      expect(pose.miss).toBeLessThan(0.04)
      expect(Math.hypot(pose.contact?.gap ?? 0, pose.contact?.slip ?? 0)).toBeCloseTo(pose.miss, 12)
      // Held straight toward the key, every link its own length.
      expect(pose.joints.map((joint) => joint.angle)).toEqual([0, 0])
      expect(pose.joints[0]?.stop).toBe("min")
      pose.points.slice(1).forEach((point, link) => {
        expect(length(sub(point, pose.points[link] ?? point))).toBeCloseTo(pose.links[link]?.length ?? 0, 12)
      })
    }
  }
  expect(missed).toBeGreaterThan(30)
})

it("keeps a held fingertip on the key's own point, measured apart from the solver, and off the keys beside it", () => {
  // The index plays the key at note 0 from 0.55 s to 2.05 s; the wrist starts leading at 1.4 s.
  for (const age of [0.6, 1, 1.4, 1.6, 1.9, 2.05]) {
    const { board, hand, played } = piano(now(age))
    const index = played[0]
    if (index === undefined) throw new Error("two fingers play")
    const pressure = index.tip.pressures[0] ?? 0
    const key: Space.Placement = {
      position: [0, asBuilt.top, asBuilt.pivot],
      hinge: { axis: [1, 0, 0], angle: 3.65 * pressure, min: 0, max: 3.65 },
    }
    // The finger is solved in the hand: placed by the hand, its tip is the key's point, raised by
    // the pad, placed by the keyboard and the key.
    const place = Space.placement([board, key])
    const local: Space.Vec3 = [0, 0.077, 1.574 - 0.62]
    const tip = Space.placement([hand])(index.pose.points.at(-1) ?? local)
    expect(length(sub(tip, place(local)))).toBeLessThan(1e-9)
    const across = sub(place([1, 0.077, local[2]]), place(local))
    expect(Math.abs(dot(sub(tip, place(local)), across)) + 0.077).toBeLessThan(pitch / 2)
  }
})

it.effect("draws the same frame alone, out of order and again, and lays out every frame", () =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(study, undefined)
    const order = [42, 0, 100, 42, 137, 66, 42]
    const scenes = yield* Effect.forEach(order, (frame) => prepared.sceneAt(Film.FrameIndex.make(frame)), {
      concurrency: 3,
    })
    expect(scenes[3]).toEqual(scenes[0])
    expect(scenes[6]).toEqual(scenes[0])
    const alone = yield* Film.prepare(study, undefined).pipe(
      Effect.flatMap(({ sceneAt }) => sceneAt(Film.FrameIndex.make(42))),
    )
    expect(alone).toEqual(scenes[0])
    if (!spaceReady) return
    const { look } = yield* skiaOver(prepared.assets)
    const first = yield* look(scenes[0] ?? alone)
    yield* look(scenes[2] ?? alone)
    const again = yield* look(alone)
    expect(again.pixels).toEqual(first.pixels)
  }).pipe(Effect.provide(services)),
)
