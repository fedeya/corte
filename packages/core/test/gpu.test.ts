import { owner } from "../src/effect-ui/space.ts"
import { shutter } from "../../../tests/space-support.ts"
import { source as spaceSource } from "../src/internal/space-source.ts"
import * as Gpu from "../../core/src/internal/gpu.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { type Pixels, Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { PrepareId } from "../src/internal/sources.ts"

// The GPU is a service: what Space uses of it, typed. These tests stand others in for
// corte's renderer, so they never open it and run on any platform: one that has nothing to draw
// on, and one that draws on the CPU and keeps what it was asked.

const failing = new Gpu.GpuError({
  reason: new Gpu.GpuNotInstalledError({ platform: "nowhere", cause: new Error("No GPU on this machine") }),
})
const nowhere = Gpu.Gpu.of({ stage: Effect.fail(failing), solidText: () => Effect.fail(failing) })

/** A GPU on the CPU: every frame is the color it's told, and it keeps what it was handed. */
const recording = (color: readonly [number, number, number, number]) => {
  const asked = { stages: 0, meshes: 0, frames: [] as Array<ReadonlyArray<Gpu.WorldFrame>> }
  const fill = ({ rgba }: Pixels.Canvas) => {
    for (let at = 0; at < rgba.length; at += 4) rgba.set(color, at)
  }
  const gpu = Gpu.Gpu.of({
    stage: Effect.sync(() => {
      asked.stages++
      return {
        addMesh: () => Effect.sync(() => asked.meshes++),
        addTexture: () => Effect.succeed(0),
        addPanorama: () => Effect.succeed(0),
        render: (canvas, frames) =>
          Effect.sync(() => {
            asked.frames.push(frames)
            fill(canvas)
          }),
      }
    }),
    solidText: () => Effect.fail(failing),
  })
  return { gpu, asked }
}

const Room = spaceSource("Room", { meshes: { cube: Space.box(), floor: Space.plane() } })

it.effect("fails a world with why, when the GPU it's given has nothing to draw on", () =>
  Effect.gen(function* () {
    const world = yield* Effect.flip(Room[PrepareId])
    expect(world).toMatchObject({
      _tag: "SourceError",
      source: "Room",
      reason: { _tag: "GpuFailedError", cause: failing },
    })
  }).pipe(Effect.provideService(Gpu.Gpu, nowhere), Effect.provide(services)),
)

it.effect("stages a world's meshes on the GPU it's given, and hands it each exposure of a frame", () =>
  Effect.gen(function* () {
    const { gpu, asked } = recording([10, 20, 30, 255])
    const canvas = { width: 3, height: 2, rgba: new Uint8Array(24) }
    const world: Space.World<"cube" | "floor"> = {
      camera: { position: [0, 2, 6], target: [0, 0, 0], projection: { kind: "perspective", fov: 40 } },
      things: [
        { mesh: "cube", color: "#FFFFFF" },
        { mesh: "floor", color: "#808080" },
      ],
    }
    yield* Effect.gen(function* () {
      yield* (yield* Room[PrepareId]).fill(canvas, Room.with(shutter({ samples: 3 }, () => world)).params)
    }).pipe(Effect.provideService(Gpu.Gpu, gpu))
    expect(asked.meshes).toBe(2)
    expect(asked.frames[0]?.length).toBe(3)
    expect(asked.frames[0]?.[0]?.rows.length).toBeGreaterThan(0)
    expect([...canvas.rgba.subarray(0, 4)]).toEqual([10, 20, 30, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("shares geometry across simultaneous draws, shutter samples and seeks, and releases old stages", () =>
  Effect.gen(function* () {
    const { gpu, asked } = recording([10, 20, 30, 255])
    const canvas = () => ({ width: 3, height: 2, rgba: new Uint8Array(24) })
    const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "perspective", fov: 40 } }
    const Studio = Space.make("Studio", {})
    const source = Studio.world.camera(camera)[owner]
    const drawer = yield* source[PrepareId].pipe(Effect.provideService(Gpu.Gpu, gpu))
    const world = (width: number, x = 0): Space.World => ({
      camera,
      things: [{ mesh: { kind: "box", width }, color: x === 0 ? "red" : "blue", position: [x, 0, 0] }],
    })
    const render = (width: number, x = 0) => drawer.fill(canvas(), source.with(world(width, x)).params)
    yield* Effect.all([render(1), render(1, 2)], { concurrency: "unbounded" })
    expect(asked.meshes).toBe(1)
    yield* drawer.fill(canvas(), source.with({ exposures: [world(1), world(2), world(1)] }).params)
    yield* render(1)
    expect(asked.meshes).toBe(2)
    expect(asked.frames[2]).toHaveLength(3)
    for (let width = 3; width <= 257; width++) yield* render(width)
    expect(asked.stages).toBe(2)
    yield* render(257)
    expect(asked.meshes).toBe(257)
    yield* render(1)
    expect(asked.meshes).toBe(258)
  }).pipe(Effect.provide(services)),
)
