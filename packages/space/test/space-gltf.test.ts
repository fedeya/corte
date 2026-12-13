import { fit } from "../../assets/src/mesh-files.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Deform, Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { paletteOf, pose } from "../src/engine/pose.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { source } from "../src/engine/source.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

import { hinged, imported, square } from "../../../tests/fixtures/gltf.ts"

/** One bone at rest, turned by a clip a quarter turn round z over a second, by `interpolation`. */
const turning = (interpolation: Space.Track["interpolation"], values: ReadonlyArray<number>) => {
  const skin: Space.Skin = {
    joints: new Float32Array(4),
    weights: new Float32Array([1, 0, 0, 0]),
    jointNodes: [0],
    inverseBind: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  }
  const scene: Space.ModelScene = {
    skin,
    nodes: [{ name: "bone", parent: -1, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }],
    parts: [],
    clips: {
      turn: {
        duration: 1,
        tracks: [
          {
            node: 0,
            path: "rotation",
            times: new Float32Array([0, 1]),
            values: new Float32Array(values),
            interpolation,
          },
        ],
      },
    },
  }
  return (time: number) =>
    paletteOf(
      skin,
      Result.getOrThrow(pose({ ...Space.box(), scene }, { animation: { clip: "turn", time } }, "test")).nodes,
    )
}

/** The angle round z, in degrees, a posed joint turns by. */
const angle = (palette: Float32Array) => (Math.atan2(palette[1] ?? 0, palette[0] ?? 0) * 180) / Math.PI

it("turns a bone between keys at an even speed, and along a cubic spline by its keys' tangents", () => {
  const half = Math.SQRT1_2
  const linear = turning("LINEAR", [0, 0, 0, 1, 0, 0, half, half])
  // A quarter of the way through a quarter turn is a quarter of it: 22.5°, not the 21.6° a
  // straight line between the two turns gives.
  expect(angle(linear(0.25))).toBeCloseTo(22.5, 4)

  // A cubic spline's keys: in-tangent, value, out-tangent. With no tangents it eases in and out,
  // so a quarter of the way it has turned less than a quarter.
  const still = [0, 0, 0, 0]
  const eased = turning("CUBICSPLINE", [...still, 0, 0, 0, 1, ...still, ...still, 0, 0, half, half, ...still])
  const quarter = angle(eased(0.25))
  expect(quarter).toBeLessThan(22.5)
  expect(quarter).toBeGreaterThan(0)
  expect(angle(eased(0.5))).toBeCloseTo(45, 0)
})

it.effect("keeps a shared model and samples its hinge in fitted coordinates with overrides", () =>
  Effect.gen(function* () {
    const mesh = yield* imported(hinged().document)
    expect(mesh.scene?.skin).toBeUndefined()
    expect(mesh.scene?.nodes.map((n) => [n.name, n.parent])).toEqual([
      ["Base", -1],
      ["Hinge", -1],
      ["Lid", 1],
    ])
    expect(mesh.scene?.parts[0]?.local).toBe(mesh.scene?.parts[1]?.local)
    expect(mesh.scene?.clips["Open"]?.duration).toBe(1)
    const center = (time: number, loop: boolean) =>
      Result.getOrThrow(Space.nodePlacement(mesh, "Lid", { animation: { clip: "Open", time, loop } }))([0, 0, 0])
    expect(center(2, false)[1]).toBeCloseTo(1)
    expect(center(-1, false)).toEqual([1, 0, 0])
    expect(center(1, true)).toEqual([1, 0, 0])
    expect(center(-0.5, true)[0]).toBeCloseTo(Math.SQRT1_2)
    const moved = Result.getOrThrow(
      Space.nodePlacement(fit(mesh, { size: 4 }), "Lid", {
        animation: { clip: "Open", time: 0.5 },
        nodes: { Hinge: { position: [1, 0, 0], rotation: [0, 0, 90] }, Lid: { scale: 2 } },
      }),
    )([0.5, 0, 0])
    expect(moved[0]).toBeCloseTo(1)
    expect(moved[1]).toBeCloseTo(6.5)
    expect(center(0, false)).toEqual([1, 0, 0])
    const missing = Space.nodePlacement(mesh, "constructor")
    expect(Result.isFailure(missing) && missing.failure.message).toContain("Base, Hinge, Lid")
  }),
)

it.effect("makes duplicate and unnamed nodes addressable without taking an authored key", () =>
  Effect.gen(function* () {
    const { document, hinge, lid } = hinged()
    hinge.setName("Panel")
    lid.setName("Panel")
    document.getRoot().listScenes()[0]?.addChild(document.createNode("Panel [1]")).addChild(document.createNode())
    const mesh = yield* imported(document)
    expect(mesh.scene?.nodes.map((n) => n.name)).toEqual(["Base", "Panel [1]#", "Panel [2]", "Panel [1]", "node 4"])
    expect(Result.isFailure(Space.nodePlacement(mesh, "Panel"))).toBe(true)
  }),
)

it.effect.skipIf(!spaceReady)(
  "renders independent copies at different times, with the same node placements as inspection",
  () =>
    Effect.gen(function* () {
      const mesh = yield* imported(hinged().document)
      const oneFinish = { ...mesh, surfaces: [{ triangles: 4 }] }
      const split = { ...mesh, surfaces: [{ triangles: 1 }, { triangles: 2 }, { triangles: 1 }] }
      const drawer = yield* source("Hinges", { meshes: { hinged: mesh, oneFinish, split } })[PrepareId]
      const draw = (
        time: number,
        nodes: NonNullable<Space.Pose["nodes"]> = {},
        model: "hinged" | "oneFinish" | "split" = "hinged",
      ) =>
        Effect.gen(function* () {
          const canvas = { width: 160, height: 80, rgba: new Uint8Array(160 * 80 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            things: [
              { mesh: model, color: "#FFFFFF", position: [-2, 0, 0], animation: { clip: "Open", time: 0 } },
              {
                mesh: model,
                color: "#FFFFFF",
                position: [2, 0, 0],
                animation: { clip: "Open", time, loop: false },
                nodes,
              },
            ],
          })
          return canvas.rgba
        })
      const opened = yield* draw(1)
      for (const model of ["oneFinish", "split"] as const) expect(yield* draw(1, {}, model)).toEqual(opened)
      const alpha = (rgba: Uint8Array, x: number, y: number) => rgba[4 * (y * 160 + x) + 3]
      expect(alpha(opened, 60, 40)).toBe(255)
      expect(alpha(opened, 140, 40)).toBe(0)
      expect(alpha(opened, 120, 20)).toBe(255)
      const hidden = yield* draw(1, { Hinge: { visible: false } })
      expect(alpha(hidden, 120, 20)).toBe(0)
      expect(alpha(hidden, 120, 60)).toBe(255)
      expect(yield* draw(0, { Hinge: { rotation: [0, 0, 90] } })).toEqual(opened)
      expect(yield* draw(0)).not.toEqual(opened)
      expect(yield* draw(1)).toEqual(opened)
      const error = yield* Effect.flip(draw(1, { Typo: { visible: false } }))
      expect(error.reason).toMatchObject({ _tag: "InvalidPartError", at: "things[1].nodes", named: "Typo" })
      expect(error.message).toContain("Base, Hinge, Lid")
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("samples a deformation once per rigid part across its material runs", () =>
  Effect.gen(function* () {
    const model = yield* imported(hinged().document)
    const split = { ...model, surfaces: [{ triangles: 1 }, { triangles: 2 }, { triangles: 1 }] }
    let samples = 0
    const Shear = Deform.field("Shear", {
      params: Schema.Finite,
      map: ([x, y, z], by) => {
        samples++
        return [x + by * y, y, z]
      },
    })
    const drawer = yield* source("Panels", { meshes: { model, split }, fields: [Shear] })[PrepareId]
    const draw = Effect.fnUntraced(function* (mesh: "model" | "split", visible = true) {
      const rgba = new Uint8Array(80 * 80 * 4)
      samples = 0
      yield* drawer.fill(
        { width: 80, height: 80, rgba },
        {
          camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh, color: "#FFFFFF", nodes: { Lid: { visible } }, deformation: { name: "Shear", params: 1 } }],
        },
      )
      return { rgba, samples }
    })
    const base = yield* draw("split", false)
    const both = yield* draw("model")
    // Both nodes reuse the same square, but only the lower one should shift left.
    expect(base.samples).toBeGreaterThan(0)
    expect(both.samples).toBe(2 * base.samples)
    expect(both.rgba[4 * (60 * 80 + 20) + 3]).toBe(255)
    expect(both.rgba[4 * (40 * 80 + 60) + 3]).toBe(255)
    expect(yield* draw("split")).toEqual(both)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps local geometry when a deformed model opens from zero scale", () =>
  Effect.gen(function* () {
    const { document, node } = square()
    const pivot = document.createNode("Pivot").setScale([0, 0, 0])
    document.getRoot().listScenes()[0]?.addChild(pivot.addChild(node))
    const model = yield* imported(document)
    const Shift = Deform.field("Shift", { params: Schema.Finite, map: ([x, y, z], by) => [x + by, y, z] })
    const drawer = yield* source("Reveal", { meshes: { model }, fields: [Shift] })[PrepareId]
    const draw = Effect.fnUntraced(function* (scale: number, by?: number) {
      const rgba = new Uint8Array(80 * 80 * 4)
      yield* drawer.fill(
        { width: 80, height: 80, rgba },
        {
          camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
          things: [
            {
              mesh: "model",
              color: "#FFFFFF",
              nodes: { Pivot: { scale } },
              ...(by === undefined ? {} : { deformation: { name: "Shift", params: by } }),
            },
          ],
        },
      )
      return rgba
    })
    const open = yield* draw(1)
    expect(open[4 * (40 * 80 + 25) + 3]).toBe(255)
    expect(yield* draw(1, 0)).toEqual(open)
    expect(yield* draw(0, 0)).toEqual(yield* draw(0))
    const shifted = yield* draw(1, 0.5)
    expect(shifted[4 * (40 * 80 + 25) + 3]).toBe(0)
    expect(shifted[4 * (40 * 80 + 65) + 3]).toBe(255)
    expect(yield* draw(1, 0)).toEqual(open)
  }).pipe(Effect.provide(services)),
)
