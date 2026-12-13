import { expect, it } from "@effect/vitest"
import { Result, Schema } from "effect"
import { Space } from "corte-video"
import { pose } from "../src/engine/pose.ts"

const node = (name: string, parent: number): Space.ModelNode => ({
  name,
  parent,
  translation: [0, 0, 0],
  scale: [1, 1, 1],
  rotation: [0, 0, 0, 1],
})
const track = (node: number, path: Space.Track["path"], values: ReadonlyArray<number>): Space.Track => ({
  node,
  path,
  times: Float32Array.of(0),
  values: Float32Array.from(values),
  interpolation: "LINEAR",
})
const turn = (degrees: number) => [0, 0, Math.sin((degrees * Math.PI) / 360), Math.cos((degrees * Math.PI) / 360)]
const clip = (...tracks: Array<Space.Track>): Space.Clip => ({ duration: 1, tracks })
const actor: Space.Mesh = {
  ...Space.box(),
  scene: {
    parts: [],
    nodes: [
      { ...node("Hip", -1), translation: [2, 0, 0] },
      node("Arm", 0),
      {
        ...node("Face", 0),
        morphs: [
          { name: "Smile", weight: 0.2 },
          { name: "Blink", weight: 0 },
        ],
      },
      node("Hand", 1),
    ],
    clips: {
      Walk: clip(track(0, "translation", [4, 0, 0]), track(1, "rotation", turn(170)), track(2, "weights", [0, 1])),
      Run: clip(
        track(0, "translation", [8, 0, 0]),
        track(1, "rotation", turn(-170)),
        track(2, "weights", [1, 0]),
        track(3, "scale", [3, 3, 3]),
      ),
      Wave: clip(
        track(0, "translation", [30, 0, 0]),
        track(1, "rotation", turn(90)),
        track(3, "translation", [2, 0, 0]),
      ),
      Grip: clip(track(3, "translation", [4, 0, 0])),
      Blink: clip(track(2, "weights", [0, 1])),
      Tilt: clip(track(1, "rotation", [Math.SQRT1_2, 0, 0, Math.SQRT1_2])),
    },
  },
}
const walk = { clip: "Walk", time: 0 }
const run = { clip: "Run", time: 0 }
const wave = { clip: "Wave", time: 0 }
const place = (name: string, controls: Space.Pose) => Result.getOrThrow(Space.nodePlacement(actor, name, controls))
const resolve = (controls: Space.Pose) => Result.getOrThrow(pose(actor, controls, "actor"))

it("mixes local channels independently and turns along the short arc across 180 degrees", () => {
  const mix = { animation: [walk, run] }
  expect(place("Hip", mix)([0, 0, 0])[0]).toBeCloseTo(6)
  expect(place("Arm", mix)([1, 0, 0])[0]).toBeCloseTo(5)
  // Only Run animates the hand scale, so Walk contributes nothing to it.
  expect(place("Hand", mix)([1, 0, 0])[0]).toBeCloseTo(3)
  expect(resolve(mix).nodes[2]?.weights).toEqual([0.5, 0.5])
  const edited = { ...mix, nodes: { Face: { morphs: { Smile: 0.9 } } } }
  expect(resolve(edited).nodes[2]?.weights).toEqual([0.9, 0.5])
  expect(resolve({ animation: [walk, run, walk] }).nodes[2]?.weights[0]).toBeCloseTo(1 / 3)
})

it("uses the rest pose for missing influence, and permits empty and zero-weight mixes", () => {
  const part = {
    animation: [
      { ...run, weight: 0.25 },
      { ...walk, weight: 0.25 },
    ],
  }
  expect(place("Hip", part)([0, 0, 0])[0]).toBeCloseTo(4)
  expect(resolve(part).nodes[2]?.weights[0]).toBeCloseTo(0.35)
  expect(resolve(part).nodes[2]?.weights[1]).toBeCloseTo(0.25)
  expect(place("Hip", { animation: { ...walk, weight: 0.5 } })([0, 0, 0])[0]).toBeCloseTo(3)
  expect(resolve({ animation: [] }).nodes).toEqual(resolve({}).nodes)
  expect(resolve({ animation: [{ ...run, weight: 0 }, walk] }).nodes).toEqual(resolve({ animation: walk }).nodes)
})

it("mixes rotations about different axes before filling from the inherited rotation", () => {
  const controls = {
    nodes: {
      Arm: {
        animation: [
          { ...wave, weight: 0.25 },
          { clip: "Tilt", time: 0, weight: 0.25 },
        ],
      },
    },
  }
  // Equal quarter turns about z and x give a diagonal axis. Half the angle remains.
  const [x, y, z] = place("Arm", controls)([0, 1, 0])
  expect(x - 2).toBeCloseTo(-1 / Math.sqrt(6))
  expect(y).toBeCloseTo(Math.sqrt(2 / 3))
  expect(z).toBeCloseTo(1 / Math.sqrt(6))
})

it("applies nested layers in hierarchy order, then explicit local edits", () => {
  const controls = {
    animation: walk,
    nodes: { Hand: { animation: { clip: "Grip", time: 0, weight: 0.5 } }, Arm: { animation: wave } },
  }
  // Wave's hip track is out of scope. The hand is three units along the turned arm.
  expect(place("Hand", controls)([0, 0, 0])[0]).toBeCloseTo(4)
  expect(place("Hand", controls)([0, 0, 0])[1]).toBeCloseTo(3)
  expect(resolve(controls).animations.map(({ clip, root, matchedTracks }) => [clip, root, matchedTracks])).toEqual([
    ["Walk", undefined, 3],
    ["Wave", "Arm", 2],
    ["Grip", "Hand", 1],
  ])
  const edited: Space.Pose = {
    ...controls,
    nodes: { Arm: { animation: wave, rotation: [0, 0, 0] }, Hand: { animation: [] } },
  }
  expect(place("Hand", edited)([0, 0, 0])).toEqual([6, 0, 0])
  const idle = resolve({ animation: walk, nodes: { Arm: { animation: { clip: "Blink", time: 0 } } } })
  expect(idle.animations[1]?.matchedTracks).toBe(0)
  expect(idle.nodes).toEqual(resolve({ animation: walk }).nodes)
})

it("reports the exact sample of an unknown or invalid clip, including inactive ones", () => {
  const typo = { clip: "Missing", weight: 0, time: 0 }
  const failed = Space.nodePlacement(actor, "Hand", { nodes: { Arm: { animation: [wave, typo] } } })
  expect(Result.isFailure(failed) && failed.failure).toMatchObject({
    field: "animation",
    at: "model.nodes.Arm.animation[1]",
    named: "Missing",
  })
  expect(Result.isFailure(failed) && failed.failure.message).toContain("Walk, Run, Wave, Grip, Blink")
  for (const weight of [-1, 1.1, Number.NaN, Infinity]) {
    const invalid = { animation: [walk, { ...run, weight }] }
    expect(Schema.is(Space.Pose)(invalid)).toBe(false)
    const result = Space.nodePlacement(actor, "Arm", invalid)
    expect(Result.isFailure(result) && result.failure.at).toBe("model.animation[1].weight")
  }
})
