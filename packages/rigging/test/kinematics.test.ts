import { describe, expect, it } from "@effect/vitest"
import { Kinematics } from "corte-video"
import { Schema } from "effect"

const root = { x: 0, y: 0 }
const chain = { root, lengths: [50, 50], target: { x: 80, y: 0 }, bend: "left" } satisfies Kinematics.ReachOptions

describe("two-link kinematics", () => {
  it("reaches with fixed lengths on either side and returns absolute clockwise headings", () => {
    const left = Kinematics.reach(chain)
    const right = Kinematics.reach({ ...chain, bend: "right" })
    expect(left).toMatchObject({ joint: { x: 40, y: -30 }, end: chain.target, reached: true })
    expect(right.joint).toEqual({ x: 40, y: 30 })
    expect(left.rotations[0]).toBeCloseTo(-36.86989765)
    expect(left.rotations[1]).toBeCloseTo(36.86989765)

    const corner = Kinematics.reach({ root, lengths: [3, 4], target: { x: 4, y: 3 }, bend: "right" })
    expect(corner.rotations[0]).toBeCloseTo(90)
    expect(corner.rotations[1]).toBeCloseTo(0)
    expect(Kinematics.reach(chain)).toEqual(left)
  })

  it("stops at each bend limit while keeping both links their original length", () => {
    const jointAngle = { min: 60, max: 120 }
    const far = Kinematics.reach({ ...chain, target: { x: 100, y: 0 }, jointAngle })
    const near = Kinematics.reach({ ...chain, target: { x: 25, y: 0 }, jointAngle })
    expect(far.end.x).toBeCloseTo(50 * Math.sqrt(3))
    expect(near.end.x).toBeCloseTo(50)
    expect(far.miss).toBeCloseTo(100 - 50 * Math.sqrt(3))
    expect(near.miss).toBeCloseTo(25)
    expect(far.rotations[1] - far.rotations[0]).toBeCloseTo(60)
    expect(near.rotations[1] - near.rotations[0]).toBeCloseTo(120)
    for (const pose of [near, far]) {
      expect(pose.reached).toBe(false)
      expect(Math.hypot(pose.joint.x, pose.joint.y)).toBeCloseTo(50)
      expect(Math.hypot(pose.end.x - pose.joint.x, pose.end.y - pose.joint.y)).toBeCloseTo(50)
    }
  })

  it("gives a reproducible fold at the root and chooses the nearest tip for unequal links", () => {
    const equal = Kinematics.reach({ ...chain, target: root })
    expect(equal).toEqual({ joint: { x: 0, y: -50 }, end: root, rotations: [-90, 90], reached: true, miss: 0 })
    const longFirst = Kinematics.reach({ ...chain, lengths: [70, 30], target: root })
    const longSecond = Kinematics.reach({ ...chain, lengths: [30, 70], target: root })
    expect(longFirst).toMatchObject({ joint: { x: 70, y: 0 }, reached: false })
    expect(longSecond).toMatchObject({ joint: { x: -30, y: 0 }, reached: false })
    expect(longFirst.end.x).toBeCloseTo(40)
    expect(longSecond.end.x).toBeCloseTo(40)
  })

  it("preserves bend limits when the endpoint distance rounds to a straight or folded chain", () => {
    const almostStraight = Kinematics.reach({
      ...chain,
      lengths: [1e8, 1e8],
      target: { x: 2e8, y: 0 },
      jointAngle: { min: 0.000001, max: 180 },
    })
    expect(almostStraight.joint.y).toBeCloseTo(-0.872664626, 8)
    expect(almostStraight.rotations[1] - almostStraight.rotations[0]).toBeCloseTo(0.000001, 12)

    const almostFolded = Kinematics.reach({
      ...chain,
      lengths: [1e8, 5e7],
      target: { x: 0, y: 0 },
      jointAngle: { min: 0, max: 179.999999 },
    })
    expect(almostFolded.joint.y).toBeCloseTo(-1.745329248, 7)
    expect(almostFolded.rotations[1] - almostFolded.rotations[0]).toBeCloseTo(179.999999, 10)
  })

  it("distinguishes reaching the geometric bound from stopping at it", () => {
    for (const limit of [40, 100]) {
      const exact = Kinematics.reach({ ...chain, lengths: [70, 30], target: { x: limit, y: 0 } })
      expect(exact.reached).toBe(true)
      expect(exact.end.x).toBe(limit)
    }
    const far = Kinematics.reach({ ...chain, lengths: [70, 30], target: { x: 101, y: 0 } })
    expect(far.reached).toBe(false)
    expect(far.end.x).toBeCloseTo(100)
  })

  it("rejects ill-formed geometry before solving", () => {
    const decode = Schema.decodeUnknownSync(Kinematics.ReachOptions)
    expect(decode(chain)).toEqual(chain)
    expect(() => decode({ ...chain, lengths: [50, 50, 50] })).toThrow()
    for (const length of [0, -1, Number.POSITIVE_INFINITY]) {
      expect(() => Kinematics.reach({ ...chain, lengths: [length, 50] })).toThrow(/lengths/)
    }
    expect(() => Kinematics.reach({ ...chain, target: { x: Number.NaN, y: 0 } })).toThrow(/target/)
    expect(() => Kinematics.reach({ ...chain, jointAngle: { min: 91, max: 90 } })).toThrow("jointAngle.min")
  })
})
