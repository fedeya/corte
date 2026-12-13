import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Kinematics, Path, Rig2D } from "corte-video"
import { expectTypeOf } from "vitest"

const joints = {
  // Descendants can appear before their parents.
  wrist: { parent: "elbow", rest: { x: 6, y: 8 } },
  elbow: { parent: "shoulder", rest: { x: 3, y: 4 } },
  shoulder: { parent: "body", rest: { x: 0, y: 0 } },
  body: { rest: { x: -6, y: -2 } },
  mitten: { parent: "wrist", rest: { x: 7, y: 8 } },
} satisfies Rig2D.Definition<"body" | "shoulder" | "elbow" | "wrist" | "mitten", never, never>["joints"]
const arm = {
  joints: ["shoulder", "elbow", "wrist"],
  bend: "left",
  jointAngle: { min: 30, max: 110 },
} satisfies NonNullable<Rig2D.Definition<keyof typeof joints, "arm", never>["chains"]>["arm"]
const rig = Rig2D.make({
  joints,
  chains: { arm },
  paths: { sleeve: { d: "M0 0 l6 8 M-1 0 q1 -2 2 0 t2 0 a2 2 0 0 1 -4 0 z", chain: "arm", blendWidth: 4 } },
})

const closeTo = (actual: { x: number; y: number }, expected: { x: number; y: number }) => {
  expect(actual.x).toBeCloseTo(expected.x, 6)
  expect(actual.y).toBeCloseTo(expected.y, 6)
}

describe("2D rigs", () => {
  it("accepts manual directions on a rig without chains and rejects targets in its frame type", () => {
    const manual = Rig2D.make({ joints })
    expectTypeOf<Parameters<typeof Rig2D.pose<keyof typeof joints, never, never>>[1]>()
      .exclude<undefined>()
      .toEqualTypeOf<Rig2D.Frame<keyof typeof joints, never>>()
    expectTypeOf<{ targets: { arm: { x: number; y: number } } }>().not.toExtend<
      Rig2D.Frame<keyof typeof joints, never>
    >()
    const posed = Rig2D.pose(manual, { rotations: { body: 90 } })
    closeTo(posed.joints.shoulder.at, { x: -8, y: 4 })
  })

  it("keeps authored names and carries descendants through root placement and local rotation", () => {
    const rest = Rig2D.pose(rig)
    expectTypeOf<keyof typeof rest.joints>().toEqualTypeOf<keyof typeof joints>()
    expectTypeOf<keyof typeof rest.paths>().toEqualTypeOf<"sleeve">()
    expectTypeOf<keyof typeof rest.reached>().toEqualTypeOf<"arm">()
    closeTo(rest.joints.body.at, joints.body.rest)
    closeTo(rest.joints.wrist.at, joints.wrist.rest)
    expect(rest.paths.sleeve).toMatch(/^M 0 0 C .* 6 8 M -1 0 C .* Z$/)
    expect(rest.reached).toEqual({})

    const rotated = Rig2D.pose(rig, { root: { at: { x: 10, y: 20 } }, rotations: { body: 90 } })
    closeTo(rotated.joints.shoulder.at, { x: 8, y: 26 })
    closeTo(rotated.joints.wrist.at, { x: 0, y: 32 })
    closeTo(rotated.joints.mitten.at, { x: 0, y: 33 })
    expect(rotated.joints.wrist.rotation).toBeCloseTo(90)
  })

  it("deforms paths from rest each frame and attaches artwork to the limited tip", () => {
    const root = { at: { x: 10, y: 20 } }
    const rotations = { body: 90 }
    const rest = Rig2D.pose(rig, { root, rotations })
    const shoulder = rest.joints.shoulder.at
    const near = { x: shoulder.x + 8, y: shoulder.y }
    const far = { x: shoulder.x + 70, y: shoulder.y }

    for (const [target, shouldReach] of [
      [near, true],
      [far, false],
    ] as const) {
      const solved = Kinematics.reach({
        root: shoulder,
        target,
        lengths: [5, 5],
        bend: arm.bend,
        jointAngle: arm.jointAngle,
      })
      const posed = Rig2D.pose(rig, { root, targets: { arm: target }, rotations })
      closeTo(posed.joints.elbow.at, solved.joint)
      closeTo(posed.joints.wrist.at, solved.end)
      expect(posed.reached.arm).toBe(shouldReach)
      expect(posed.paths.sleeve).not.toBe(rest.paths.sleeve)
      const outline = posed.paths.sleeve.split(" M ")[0]?.match(/(-?[\d.]+) (-?[\d.]+)$/)
      expect(outline).toBeDefined()
      closeTo({ x: Number(outline?.[1]), y: Number(outline?.[2]) }, solved.end)
    }
    expect(Rig2D.pose(rig, { root, rotations })).toEqual(rest)
  })

  it("solves a chain attached to a moving tip after its ancestor", () => {
    const connected = Rig2D.make({
      joints: { ...joints, fingertip: { parent: "mitten", rest: { x: 8, y: 8 } } },
      chains: { fingers: { joints: ["wrist", "mitten", "fingertip"], bend: "right" }, arm },
    })
    const posed = Rig2D.pose(connected, { targets: { fingers: { x: 9, y: 0 }, arm: { x: 8, y: 0 } } })
    expect(posed.reached).toEqual({ arm: true, fingers: true })
    closeTo(posed.joints.wrist.at, { x: 8, y: 0 })
    closeTo(posed.joints.fingertip.at, { x: 9, y: 0 })
  })

  it("binds artwork authored with a bent elbow to both links", () => {
    const corner = Rig2D.make({
      joints: {
        shoulder: { rest: { x: 0, y: 0 } },
        elbow: { parent: "shoulder", rest: { x: 10, y: 0 } },
        wrist: { parent: "elbow", rest: { x: 10, y: 10 } },
      },
      chains: { arm: { joints: ["shoulder", "elbow", "wrist"], bend: "right" } },
      paths: { line: { d: "M 0 0 H 10 V 10", chain: "arm", blendWidth: 4 } },
    })
    const posed = Rig2D.pose(corner, { rotations: { elbow: -90 } })
    closeTo(posed.joints.wrist.at, { x: 20, y: 0 })
    const end = posed.paths.line.split(" ").slice(-2).map(Number)
    closeTo({ x: end[0] ?? Number.NaN, y: end[1] ?? Number.NaN }, posed.joints.wrist.at)
  })

  it("asks for an open rest drawing before binding art to overlapping links", () => {
    const folded = {
      joints: {
        shoulder: { rest: { x: 0, y: 0 } },
        elbow: { parent: "shoulder", rest: { x: 10, y: 0 } },
        wrist: { parent: "elbow", rest: { x: 2, y: 0 } },
      },
      chains: { arm: { joints: ["shoulder", "elbow", "wrist"], bend: "right" } },
    } satisfies Rig2D.Definition<"shoulder" | "elbow" | "wrist", "arm", never>
    const posed = Rig2D.pose(Rig2D.make(folded), { rotations: { elbow: 90 } })
    closeTo(posed.joints.wrist.at, { x: 10, y: -8 })
    expect(() => Rig2D.make({ ...folded, paths: { cuff: { d: "M 4 0 L 2 0", chain: "arm", blendWidth: 2 } } })).toThrow(
      /path "cuff".*chain "arm".*drawn apart at rest/,
    )
  })

  it("rejects cycles, disconnected chains, and paths without segments at preparation", () => {
    expect(() =>
      Rig2D.make({
        joints: {
          root: joints.body,
          a: { parent: "b", rest: { x: 0, y: 0 } },
          b: { parent: "a", rest: { x: 1, y: 0 } },
        },
      }),
    ).toThrow(/cycle includes joint "a"/)
    expect(() => Rig2D.make({ joints, chains: { arm: { ...arm, joints: ["body", "elbow", "wrist"] } } })).toThrow(
      /chain "arm".*child/,
    )
    expect(() => Rig2D.make({ joints, chains: { arm, duplicate: arm } })).toThrow(/both rotate joint "shoulder"/)
    expect(() =>
      Rig2D.make({ joints, chains: { arm }, paths: { sleeve: { d: "M 0 0", chain: "arm", blendWidth: 4 } } }),
    ).toThrow(/path "sleeve".*segment/)
  })
})

it("keeps a nearly closed arc on the drawing at rest", () => {
  const drawing = Rig2D.make({
    joints,
    chains: { arm },
    paths: { patch: { d: "M0 0 A100 100 0 1 1 0.000001 0", chain: "arm", blendWidth: 4 } },
  })
  const patch = Schema.decodeSync(Path.Path)(Rig2D.pose(drawing).paths.patch)
  expect(Path.bounds(patch).height).toBeCloseTo(200, 3)
})
