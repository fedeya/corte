import { describe, expect, it } from "@effect/vitest"
import { Animation, Kinematics, Space } from "corte-video"

type Vec3 = Space.Vec3
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const length = (a: Vec3) => Math.hypot(...a)
const unit = (a: Vec3): Vec3 => {
  const l = length(a)
  return [a[0] / l, a[1] / l, a[2] / l]
}

const finger = {
  root: [0, 0.45, 0.85],
  lengths: [0.25, 0.16, 0.12],
  joints: [
    { min: 0, max: 105 },
    { min: -8, max: 85, share: 0.67 },
  ],
  bend: [0, 1, 0.4],
  target: [0, 0.1, 0.5],
} as const satisfies Kinematics.Reach3DOptions

const lengthsOf = (pose: Kinematics.Pose3D) =>
  pose.points.slice(1).map((point, index) => length(sub(point, pose.points[index] ?? point)))

describe("chains in 3D", () => {
  it("puts the tip on reachable targets with every link its own length and the joints toward bend", () => {
    for (let i = 0; i < 400; i++) {
      // Targets round the root in every direction, at distances the curl can reach.
      const direction = unit([
        Animation.random(1, i, 0) - 0.5,
        Animation.random(1, i, 1) - 0.5,
        Animation.random(1, i, 2) - 0.5,
      ])
      const distance = 0.25 + 0.27 * Animation.random(1, i, 3)
      const target: Vec3 = [
        finger.root[0] + direction[0] * distance,
        finger.root[1] + direction[1] * distance,
        finger.root[2] + direction[2] * distance,
      ]
      const pose = Kinematics.reach3D({ ...finger, target })
      expect(pose.reached).toBe(true)
      expect(pose.miss).toBeLessThan(1e-9)
      lengthsOf(pose).forEach((link, index) => expect(link).toBeCloseTo(finger.lengths[index] ?? 0, 12))
      // The middle joints stand out of the line from the root to the tip, on the bend's side of it.
      const chord = unit(sub(target, finger.root))
      const side = sub(finger.bend, [
        chord[0] * dot(finger.bend, chord),
        chord[1] * dot(finger.bend, chord),
        chord[2] * dot(finger.bend, chord),
      ])
      for (const joint of pose.points.slice(1, -1)) {
        expect(dot(sub(joint, finger.root), side)).toBeGreaterThanOrEqual(-1e-12)
      }
      // The last joint takes two thirds of the middle one's bend while neither is held by a stop.
      const [middle, last] = pose.joints
      if (middle?.stop === undefined && last?.stop === undefined) {
        expect(last?.angle ?? 0).toBeCloseTo(0.67 * (middle?.angle ?? 0), 9)
      }
    }
  })

  it("places parts on each link as the renderer places them", () => {
    const pose = Kinematics.reach3D(finger)
    pose.links.forEach((link, index) => {
      const place = Space.placement([link])
      const next = pose.points[index + 1] ?? link.position
      place([0, link.length, 0]).forEach((value, axis) => expect(value).toBeCloseTo(next[axis] ?? 0, 12))
      // +z, the side the joints point to, is square to the link, and the next link turns away
      // from it by the joint's bend.
      const front = sub(place([0, 0, 1]), link.position)
      expect(dot(front, sub(next, link.position))).toBeCloseTo(0, 12)
      const after = pose.points[index + 2]
      if (after !== undefined) {
        const turn = (pose.joints[index]?.angle ?? 0) * (Math.PI / 180)
        expect(dot(front, unit(sub(after, next)))).toBeCloseTo(-Math.sin(turn), 12)
      }
    })
    // The first link's +z leans toward bend.
    const first = pose.links[0]
    if (first !== undefined) {
      expect(dot(sub(Space.placement([first])([0, 0, 1]), first.position), finger.bend)).toBeGreaterThan(0)
    }
  })

  it("reports a target out of reach with how far it misses, without stretching a link", () => {
    const far = Kinematics.reach3D({ ...finger, target: [0, 0.45, -1] })
    expect(far.reached).toBe(false)
    expect(far.miss).toBeCloseTo(1.85 - 0.53, 12)
    expect(far.joints).toEqual([{ angle: 0, stop: "min" }, { angle: 0 }])
    lengthsOf(far).forEach((link, index) => expect(link).toBeCloseTo(finger.lengths[index] ?? 0, 12))

    const near = Kinematics.reach3D({ ...finger, target: [0, 0.44, 0.84] })
    expect(near.reached).toBe(false)
    expect(near.joints).toEqual([
      { angle: 105, stop: "max" },
      { angle: 85, stop: "max" },
    ])
    const tip = near.points.at(-1) ?? finger.root
    expect(near.miss).toBeCloseTo(length(sub(tip, [0, 0.44, 0.84])), 12)
    expect(near.miss).toBeGreaterThan(0.05)
  })

  it("splits a contact's miss into a gap along the normal and a slip across the surface", () => {
    const surface = { point: [0, 0, 0.5], normal: [0, 2, 0] } satisfies Kinematics.Contact
    const held = Kinematics.reach3D({ ...finger, target: { ...surface, clearance: 0.08 } })
    expect(held.reached).toBe(true)
    expect(held.points.at(-1)?.[1]).toBeCloseTo(0.08, 12)
    expect(held.contact?.gap).toBeCloseTo(0, 9)
    expect(held.contact?.slip).toBeCloseTo(0, 9)

    // Out of reach straight down: the tip stops above the surface, a gap and no slip.
    const deep = Kinematics.reach3D({ ...finger, target: { point: [0, -1, 0.85], normal: [0, 1, 0] } })
    expect(deep.contact?.gap).toBeCloseTo(1.45 - 0.53, 9)
    expect(deep.contact?.slip).toBeCloseTo(0, 9)
    // Out of reach across: the miss lies along the surface.
    const wide = Kinematics.reach3D({ ...finger, target: { point: [0, 0.45, -1], normal: [0, 1, 0] } })
    expect(wide.contact?.gap).toBeCloseTo(0, 9)
    expect(wide.contact?.slip).toBeCloseTo(wide.miss, 12)
  })

  it("moves the chain a little for a little move of the target, along a path through its reach", () => {
    let previous: Kinematics.Pose3D | undefined
    for (let i = 0; i <= 600; i++) {
      const t = i / 600
      const target: Vec3 = [0.2 * Math.sin(t * 7), 0.1 + 0.15 * Math.cos(t * 5), 0.5 + 0.1 * Math.sin(t * 3)]
      const pose = Kinematics.reach3D({ ...finger, target })
      if (previous !== undefined) {
        const step = Math.max(
          ...pose.points.map((point, index) => length(sub(point, previous?.points[index] ?? point))),
        )
        expect(step).toBeLessThan(0.02)
      }
      previous = pose
    }
  })

  it("gives the same pose for the same arguments, whatever was solved before", () => {
    const targets: Array<Vec3> = [
      [0, 0.1, 0.5],
      [0.1, 0.2, 0.55],
      [-0.2, 0.15, 0.6],
    ]
    const inOrder = targets.map((target) => Kinematics.reach3D({ ...finger, target }))
    const reversed = [...targets]
      .reverse()
      .map((target) => Kinematics.reach3D({ ...finger, target }))
      .reverse()
    expect(reversed).toEqual(inOrder)
  })

  it("bends square to a bend that lies along the reach, and folds a chain whose target is its root", () => {
    const along = Kinematics.reach3D({ ...finger, bend: [0, -1, -1], target: [0, 0.2, 0.6] })
    expect(along.reached).toBe(true)
    const folded = Kinematics.reach3D({ root: [0, 0, 0], lengths: [1, 1], bend: [0, 1, 0], target: [0, 0, 0] })
    expect(folded.reached).toBe(true)
    expect(folded.points[1]?.[1]).toBeCloseTo(1, 12)
    expect(folded.miss).toBeLessThan(1e-12)
  })

  it("finds the first fold even when the reach only touches the target distance", () => {
    const chain = { root: [0, 0, 0], lengths: [1, 1, 1], bend: [0, 1, 0] } as const
    for (const distance of [0, 0.001, 0.01]) {
      const pose = Kinematics.reach3D({ ...chain, target: [distance, 0, 0] })
      expect(pose.reached).toBe(true)
      expect(pose.miss).toBeLessThan(1e-12)
      // Three equal links reach 1 + 2 cos(angle) before they close a triangle.
      expect(pose.joints[0].angle).toBeCloseTo((Math.acos((distance - 1) / 2) * 180) / Math.PI, 9)
      expect(pose.joints[1].angle).toBe(pose.joints[0].angle)
    }
  })

  it("finds the closest fold between joint stops when the target is too near", () => {
    // Squared reach is 1.25 + 3 cos(angle) + 2 cos²(angle), minimized at cos(angle) = -0.75.
    const chain = { root: [0, 0, 0], lengths: [1, 1, 0.5], bend: [0, 1, 0] } as const
    const minimum = Math.sqrt(0.125)
    const pose = Kinematics.reach3D({ ...chain, target: [0, 0, 0] })
    expect(pose.reached).toBe(false)
    expect(pose.miss).toBeCloseTo(minimum, 12)
    expect(pose.joints[0].angle).toBeCloseTo((Math.acos(-0.75) * 180) / Math.PI, 9)
    const onLimit = Kinematics.reach3D({ ...chain, target: [minimum, 0, 0] })
    expect(onLimit.reached).toBe(true)
  })

  it("keeps the first solution when a slow joint makes the full curl range very large", () => {
    const pose = Kinematics.reach3D({
      root: [0, 0, 0],
      lengths: [1, 1, 1],
      bend: [0, 1, 0],
      target: [2.9, 0, 0],
      joints: [{ max: 60 }, { share: 0.00001 }],
    })
    expect(pose.reached).toBe(true)
    expect(pose.joints[0].angle).toBeLessThan(60)
    expect(pose.joints[1].angle).toBeCloseTo(0.00001 * pose.joints[0].angle, 10)
  })

  it("refuses what it can't solve, saying what to write", () => {
    expect(() => Kinematics.reach3D({ ...finger, bend: [0, 0, 0] })).toThrow(
      "`bend` has no length: give the way the joints point, as [0, 1, 0] for joints that point up",
    )
    expect(() => Kinematics.reach3D({ ...finger, lengths: [1, 1], joints: [{ min: 90, max: 10 }] })).toThrow(
      "A joint's min (90) is above its max (10): give the least bend first",
    )
    expect(() => Kinematics.reach3D({ ...finger, target: { point: [0, 0, 0], normal: [0, 0, 0] } })).toThrow(
      "A contact's normal has no length",
    )
    expect(() => Kinematics.reach3D({ ...finger, lengths: [0], joints: [] })).toThrow("Kinematics.reach3D:")
    // Two links meet at one joint: the types say so where the lengths are written out, and so does
    // the check when they come from data.
    // @ts-expect-error Source has 2 element(s) but target allows only 1.
    expect(() => Kinematics.reach3D({ ...finger, lengths: [1, 1], joints: [{}, {}] })).toThrow(
      "2 links meet at 1 joints, but 2 are given: give one for each place two links meet, root to tip",
    )
    const lengths: readonly [number, ...Array<number>] = [1, 1]
    expect(() => Kinematics.reach3D({ ...finger, lengths, joints: [{}, {}] })).toThrow("2 links meet at 1 joints")
    // A chain has a link, and its links' parts come back one for each, by position.
    // @ts-expect-error Source has 0 element(s) but target requires 1.
    expect(() => Kinematics.reach3D({ ...finger, lengths: [], joints: [] })).toThrow("Kinematics.reach3D:")
    const sized = Kinematics.reach3D(finger)
    const nail: Kinematics.Link3D = sized.links[2]
    const tip: Space.Vec3 = sized.points[3]
    expect(nail.length).toBe(0.12)
    expect(tip).toEqual(sized.points.at(-1))
  })

  it("always reports a contact's gap and slip when the target is one", () => {
    const touched = Kinematics.reach3D({ ...finger, target: { point: [0, 0.1, 0.5], normal: [0, 1, 0] } })
    const gap: number = touched.contact.gap
    expect(gap).toBeCloseTo(0, 9)
    const pointed = Kinematics.reach3D(finger)
    // @ts-expect-error A point for a target has no surface to report against.
    const unreported = () => pointed.contact.gap
    expect(unreported).toBeTypeOf("function")
    expect(pointed.contact).toBeUndefined()
  })
})
