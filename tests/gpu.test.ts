import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Pixels, Scene, Space } from "corte"

// The GPU is a service: what Space and shaders use of it, typed. These tests stand others in for
// corte's renderer, so they never open it and run on any platform: one that has nothing to draw
// on, and one that draws on the CPU and keeps what it was asked.

const failing = new Pixels.GpuError({
  reason: new Pixels.GpuNotInstalledError({ platform: "nowhere", cause: new Error("No GPU on this machine") }),
})
const nowhere = Pixels.Gpu.of({
  shader: () => Effect.fail(failing),
  stage: Effect.fail(failing),
  solidText: () => Effect.fail(failing),
})

/** A GPU on the CPU: every frame is the color it's told, and it keeps what it was handed. */
const recording = (color: readonly [number, number, number, number]) => {
  const asked = {
    wgsl: [] as Array<string>,
    params: [] as Array<Float32Array>,
    meshes: 0,
    frames: [] as Array<ReadonlyArray<Pixels.WorldFrame>>,
  }
  const fill = (width: number, height: number) => {
    const pixels = new Uint8Array(width * height * 4)
    for (let at = 0; at < pixels.length; at += 4) pixels.set(color, at)
    return pixels
  }
  const gpu = Pixels.Gpu.of({
    shader: (_label, wgsl) =>
      Effect.sync(() => {
        asked.wgsl.push(wgsl)
        return {
          draw: (width, height, params) =>
            Effect.sync(() => {
              asked.params.push(params)
              return fill(width, height)
            }),
        }
      }),
    stage: Effect.sync(() => ({
      addMesh: () => Effect.sync(() => asked.meshes++),
      addTexture: () => Effect.succeed(0),
      render: (width, height, frames) =>
        Effect.sync(() => {
          asked.frames.push(frames)
          return fill(width, height)
        }),
    })),
    solidText: () => Effect.fail(failing),
  })
  return { gpu, asked }
}

const Glow = Pixels.shader("Glow", {
  params: Schema.Struct({ t: Schema.Finite }),
  wgsl: "fn shade(uv: vec2f) -> vec4f { return vec4f(uv, params.t, 1.0); }",
})

const Room = Space.source("Room", { meshes: { cube: Space.box(), floor: Space.plane() } })

it.effect("fails a shader or a world with why, when the GPU it's given has nothing to draw on", () =>
  Effect.gen(function* () {
    const shader = yield* Effect.flip(Glow.prepare)
    expect(shader).toMatchObject({
      _tag: "SourceError",
      source: "Glow",
      reason: { _tag: "GpuFailedError", cause: failing },
    })
    const world = yield* Effect.flip(Room.prepare)
    expect(world).toMatchObject({
      _tag: "SourceError",
      source: "Room",
      reason: { _tag: "GpuFailedError", cause: failing },
    })
  }).pipe(Effect.provideService(Pixels.Gpu, nowhere), Effect.provide(BunServices.layer)),
)

/** Its params in the struct as WGSL lays it out: a number after a color packs into the color's last four bytes. */
const Layout = Pixels.shader("Layout", {
  params: Schema.Struct({
    a: Schema.Finite,
    tint: Scene.Color,
    b: Schema.Finite,
    at: Schema.Tuple([Schema.Finite, Schema.Finite]),
  }),
  wgsl: "fn shade(uv: vec2f) -> vec4f { return vec4f(params.a); }",
})

it.effect("hands a shader's GPU its own code first, the struct its params make, and their floats", () =>
  Effect.gen(function* () {
    const { gpu, asked } = recording([255, 0, 128, 255])
    const canvas = { width: 2, height: 1, rgba: new Uint8Array(8) }
    yield* Effect.gen(function* () {
      yield* (yield* Layout.prepare).fill(canvas, Layout.with({ a: 0.25, tint: "#00FF00", b: 0.5, at: [3, 4] }).params)
    }).pipe(Effect.provideService(Pixels.Gpu, gpu))
    const [wgsl = ""] = asked.wgsl
    expect(wgsl.startsWith("fn shade(uv: vec2f) -> vec4f { return vec4f(params.a); }\n")).toBe(true)
    expect(wgsl).toContain("struct Params {\n  a: f32,\n  tint: vec3f,\n  b: f32,\n  at: vec2f,\n}")
    expect([...(asked.params[0] ?? [])]).toEqual([0.25, 0, 0, 0, 0, 1, 0, 0.5, 3, 4, 0, 0])
    expect([...canvas.rgba]).toEqual([255, 0, 128, 255, 255, 0, 128, 255])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("stages a world's meshes on the GPU it's given, and hands it each exposure of a frame", () =>
  Effect.gen(function* () {
    const { gpu, asked } = recording([10, 20, 30, 255])
    const canvas = { width: 3, height: 2, rgba: new Uint8Array(24) }
    const world: Space.World<Space.MeshName<typeof Room>> = {
      camera: { position: [0, 2, 6], target: [0, 0, 0], projection: { kind: "perspective", fov: 40 } },
      things: [
        { mesh: "cube", color: "#FFFFFF" },
        { mesh: "floor", color: "#808080" },
      ],
    }
    yield* Effect.gen(function* () {
      yield* (yield* Room.prepare).fill(canvas, Room.with(Space.shutter({ samples: 3 }, () => world)).params)
    }).pipe(Effect.provideService(Pixels.Gpu, gpu))
    expect(asked.meshes).toBe(2)
    expect(asked.frames[0]?.length).toBe(3)
    expect(asked.frames[0]?.[0]?.rows.length).toBeGreaterThan(0)
    expect([...canvas.rgba.subarray(0, 4)]).toEqual([10, 20, 30, 255])
  }).pipe(Effect.provide(BunServices.layer)),
)
