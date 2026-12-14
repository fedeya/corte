import { source as spaceSource } from "../../space/src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Schema, Tracer } from "effect"
import { Deform, Filters, Assets, Rasterizer, Scene, Skia, Space } from "corte-video"
import * as Reuse from "../../core/src/render/reuse.ts"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

const Room = spaceSource("Room", { meshes: { box: Space.box() } })
const RgbaRoom = { ...Room, [PrepareId]: Room[PrepareId].pipe(Effect.map(({ fill }) => ({ fill }))) }

const CubeStage = spaceSource("CubeStage", { meshes: { face: Space.plane() } })
const RgbaCubeStage = { ...CubeStage, [PrepareId]: CubeStage[PrepareId].pipe(Effect.map(({ fill }) => ({ fill }))) }

type FaceSpec = {
  readonly name: string
  readonly position: readonly [number, number, number]
  readonly rotation: readonly [number, number, number]
  readonly accent: string
}

const cubeFaces: ReadonlyArray<FaceSpec> = [
  { name: "front", position: [0, 0, 0.5], rotation: [0, 0, 0], accent: "#ef4444" },
  { name: "back", position: [0, 0, -0.5], rotation: [0, 180, 0], accent: "#3b82f6" },
  { name: "right", position: [0.5, 0, 0], rotation: [0, 90, 0], accent: "#22c55e" },
  { name: "left", position: [-0.5, 0, 0], rotation: [0, -90, 0], accent: "#eab308" },
  { name: "top", position: [0, 0.5, 0], rotation: [-90, 0, 0], accent: "#a855f7" },
  { name: "bottom", position: [0, -0.5, 0], rotation: [90, 0, 0], accent: "#06b6d4" },
]

const cubeNode = ({
  depth,
  branches,
  frameIndex,
  width,
  height,
  faceSize,
}: {
  readonly depth: number
  readonly branches: number
  readonly frameIndex: number
  readonly width: number
  readonly height: number
  readonly faceSize: number
}): Scene.Node => {
  const angle = frameIndex * 18 + depth * 27
  return Scene.Pixels({
    ...CubeStage.with({
      camera: { position: [1.5, 1.1, 2.3], target: [0, 0, 0], projection: { kind: "perspective", fov: 42 } },
      light: { direction: [3, 4, 5], ambient: 0.45 },
      things: [
        {
          rotation: [angle * 0.4, angle, angle * 0.2],
          things: cubeFaces.map((face) => ({
            mesh: "face" as const,
            color: "#ffffff",
            position: face.position,
            rotation: face.rotation,
            texture: face.name,
            material: { roughness: 0.4, unlit: true },
          })),
        },
      ],
    }),
    at: { x: 0, y: 0 },
    width,
    height,
    inputs: cubeFaces.map((face, faceIndex) => ({
      name: face.name,
      width: faceSize,
      height: faceSize,
      children: [
        Scene.Rect({ width: faceSize, height: faceSize, at: { x: 0, y: 0 }, fill: "#101828" }),
        Scene.Rect({
          width: faceSize * 0.88,
          height: faceSize * 0.88,
          at: { x: faceSize * 0.06, y: faceSize * 0.06 },
          fill: face.accent,
          opacity: 0.72,
          radius: faceSize * 0.08,
        }),
        Scene.Ellipse({
          at: { x: faceSize * (0.28 + ((frameIndex + faceIndex) % 3) * 0.2), y: faceSize * 0.26 },
          width: faceSize * 0.28,
          height: faceSize * 0.28,
          fill: "#ffffff",
          opacity: 0.55,
        }),
        ...(depth > 1 && faceIndex < branches
          ? [
              cubeNode({
                depth: depth - 1,
                branches,
                frameIndex: frameIndex + faceIndex + 1,
                width: faceSize,
                height: faceSize,
                faceSize: Math.max(32, Math.floor(faceSize / 2)),
              }),
            ]
          : []),
      ],
    })),
  })
}

const makeTracer = () => {
  const spans: Array<Tracer.NativeSpan> = []
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    },
  })
  return { spans, tracer }
}

const maxDelta = (actual: Uint8Array, reference: Uint8Array) =>
  actual.reduce((max, channel, offset) => Math.max(max, Math.abs(channel - (reference[offset] ?? 0))), 0)

const meanDelta = (actual: Uint8Array, reference: Uint8Array) => {
  let total = 0
  for (let i = 0; i < actual.length; i++) {
    total += Math.abs((actual[i] ?? 0) - (reference[i] ?? 0))
  }
  return total / actual.length
}

const frame = (index: number) =>
  Scene.Frame({
    width: 192,
    height: 108,
    root: Scene.Group({
      children: [
        Scene.Rect({ width: 192, height: 108, at: { x: 0, y: 0 }, fill: "#173347" }),
        ...[0, 1, 2, 3].map((column) =>
          Scene.Pixels({
            ...Room.with({
              camera: { position: [0, 1, 4], target: [0, 0, 0], projection: { kind: "perspective", fov: 45 } },
              things: [
                {
                  mesh: "box",
                  color: "#f04967",
                  position: [index * 0.15, 0, 0],
                  material: { unlit: true, opacity: 0.6 },
                },
              ],
            }),
            at: { x: 4.5 + column * 44, y: 5.5 },
            width: 40,
            height: 95,
          }),
        ),
        Scene.Rect({ width: 150, height: 13, at: { x: 17, y: 53 }, fill: "#e7aa24", opacity: 0.5 }),
      ],
    }),
  })

it.effect.skipIf(process.platform !== "darwin" || !spaceReady)(
  "composites multiple Space textures in flight through GPU Skia and preserves RGBA and SVG output",
  () =>
    Effect.gen(function* () {
      const rasterizer = yield* Rasterizer.Rasterizer
      const load = <R extends typeof Room>(source: R) => Assets.load({ sources: [source] }, { width: 192, fps: 30 })
      const canvas = yield* rasterizer.prepare(yield* load(Room))
      const rgba = yield* rasterizer.prepare(yield* load(RgbaRoom))
      const { spans, tracer } = makeTracer()
      const frames = yield* Effect.forEach(
        [0, 1, 2, 3],
        (index) =>
          Effect.gen(function* () {
            const scene = frame(index)
            const actual = yield* canvas.rgba(scene).pipe(Effect.withTracer(tracer))
            const reference = yield* rgba.rgba(scene).pipe(Effect.withTracer(tracer))
            expect(maxDelta(actual, reference)).toBeLessThanOrEqual(2)
            return actual
          }),
        { concurrency: 4 },
      )
      expect(frames[0]).not.toEqual(frames[3])
      const draws = spans.filter((span) => span.name === "Rasterizer.draw")
      expect(draws.filter((span) => span.attributes.get("corte.images.metal") === 4)).toHaveLength(4)
      expect(draws.filter((span) => span.attributes.get("corte.images.metal") === 0)).toHaveLength(4)
      expect(draws.filter((span) => span.attributes.get("corte.images.bytes") === 0)).toHaveLength(4)
      const filtered = Scene.Frame({
        ...frame(0),
        root: Scene.Group({
          children: [frame(0).root],
          layer: { filters: [Filters.Grain.with({ amount: 0.2, seed: 7 })] },
        }),
      })
      spans.length = 0
      const filteredPixels = yield* canvas.rgba(filtered).pipe(Effect.withTracer(tracer))
      expect(filteredPixels).toEqual(yield* rgba.rgba(filtered))
      expect(spans.find((span) => span.name === "Rasterizer.draw")?.attributes.get("corte.images.metal")).toBe(0)
    }).pipe(Effect.provide(Skia.layerGpu.pipe(Layer.provideMerge(services)))),
)

it.effect.skipIf(process.platform !== "darwin" || !spaceReady)(
  "keeps recursive 6-face 2D/3D cubes GPU-resident across depths 1 to 4 without CPU round trips",
  () =>
    Effect.gen(function* () {
      const rasterizer = yield* Rasterizer.Rasterizer
      const load = <R extends typeof CubeStage>(source: R) =>
        Assets.load({ sources: [source] }, { width: 160, fps: 30 })
      const gpu = yield* rasterizer.prepare(yield* load(CubeStage))
      const fallback = yield* rasterizer.prepare(yield* load(RgbaCubeStage))
      const { spans, tracer } = makeTracer()

      // Linear recursion depths 1..4 on a 6-face rotating cube: N Space passes, 6*N GPU inputs, 0 CPU.
      for (const depth of [1, 2, 3, 4]) {
        spans.length = 0
        const scene = Scene.Frame({
          width: 160,
          height: 160,
          root: Scene.Group({
            children: [cubeNode({ depth, branches: 1, frameIndex: depth, width: 160, height: 160, faceSize: 128 })],
          }),
        })
        const actual = yield* gpu.rgba(scene).pipe(Effect.withTracer(tracer))
        const repeat = yield* gpu.rgba(scene)
        expect(actual).toEqual(repeat)
        const reference = yield* fallback.rgba(scene)
        // Multi-level GPU unpremul/premul rounding along anti-aliased edges can accumulate a few LSBs across 4 levels.
        expect(maxDelta(actual, reference)).toBeLessThanOrEqual(6)
        expect(meanDelta(actual, reference)).toBeLessThan(0.5)
        const draw = spans.find((span) => span.name === "Rasterizer.draw")
        expect(draw?.attributes.get("corte.space.gpu")).toBe(depth)
        expect(draw?.attributes.get("corte.space.cpu")).toBe(0)
        expect(draw?.attributes.get("corte.space.inputs.gpu")).toBe(depth * 6)
        expect(draw?.attributes.get("corte.space.inputs.cpu")).toBe(0)
        expect(draw?.attributes.get("corte.images.bytes")).toBe(0)
      }

      // Bounded multi-face recursion (2 branches per level, depth 3 => 1 + 2 + 4 = 7 Space worlds, 42 inputs).
      spans.length = 0
      const branched = Scene.Frame({
        width: 160,
        height: 160,
        root: Scene.Group({
          children: [cubeNode({ depth: 3, branches: 2, frameIndex: 2, width: 160, height: 160, faceSize: 128 })],
        }),
      })
      const branchedActual = yield* gpu.rgba(branched).pipe(Effect.withTracer(tracer))
      const branchedReference = yield* fallback.rgba(branched)
      expect(maxDelta(branchedActual, branchedReference)).toBeLessThanOrEqual(6)
      expect(meanDelta(branchedActual, branchedReference)).toBeLessThan(0.5)
      const branchedDraw = spans.find((span) => span.name === "Rasterizer.draw")
      expect(branchedDraw?.attributes.get("corte.space.gpu")).toBe(7)
      expect(branchedDraw?.attributes.get("corte.space.cpu")).toBe(0)
      expect(branchedDraw?.attributes.get("corte.space.inputs.gpu")).toBe(42)
      expect(branchedDraw?.attributes.get("corte.space.inputs.cpu")).toBe(0)
      expect(branchedDraw?.attributes.get("corte.images.bytes")).toBe(0)

      // Concurrent frames in flight at depth 4 must not deadlock the targets or GPU worker pools.
      const concurrent = yield* Effect.forEach(
        [0, 1, 2, 3],
        (index) =>
          gpu.rgba(
            Scene.Frame({
              width: 128,
              height: 128,
              root: Scene.Group({
                children: [
                  cubeNode({ depth: 4, branches: 1, frameIndex: index, width: 128, height: 128, faceSize: 96 }),
                ],
              }),
            }),
          ),
        { concurrency: 4 },
      )
      expect(concurrent[0]).not.toEqual(concurrent[3])
    }).pipe(Effect.provide(Skia.layerGpu.pipe(Layer.provideMerge(services)))),
)

it.effect.skipIf(process.platform !== "darwin" || !spaceReady)(
  "preserves UV orientation, translucent unpremul, normal maps, Reuse, and software layer fallback",
  () =>
    Effect.gen(function* () {
      const rasterizer = yield* Rasterizer.Rasterizer
      const loadedGpu = yield* Assets.load({ sources: [CubeStage] }, { width: 128, fps: 30 })
      const loadedFallback = yield* Assets.load({ sources: [RgbaCubeStage] }, { width: 128, fps: 30 })
      const gpu = yield* rasterizer.prepare(loadedGpu)
      const fallback = yield* rasterizer.prepare(loadedFallback)
      const { spans, tracer } = makeTracer()

      // Asymmetric 4-quadrant translucent texture + dynamic normal map on a front-facing plane.
      const planeScene = Scene.Frame({
        width: 128,
        height: 128,
        root: Scene.Group({
          children: [
            Scene.Rect({ width: 128, height: 128, at: { x: 0, y: 0 }, fill: "#182430" }),
            Scene.Pixels({
              ...CubeStage.with({
                camera: { position: [0, 0, 2.2], target: [0, 0, 0], projection: { kind: "perspective", fov: 35 } },
                light: { direction: [2, 2, 3], ambient: 0.6 },
                things: [
                  {
                    mesh: "face",
                    color: "#ffffff",
                    texture: "albedo",
                    normalMap: "bump",
                    material: { roughness: 0.5, opacity: 0.8 },
                  },
                ],
              }),
              at: { x: 0, y: 0 },
              width: 128,
              height: 128,
              inputs: [
                {
                  name: "albedo",
                  width: 64,
                  height: 64,
                  children: [
                    Scene.Rect({ width: 32, height: 32, at: { x: 0, y: 0 }, fill: "#ff3344", opacity: 0.65 }),
                    Scene.Rect({ width: 32, height: 32, at: { x: 32, y: 0 }, fill: "#22cc66", opacity: 0.65 }),
                    Scene.Rect({ width: 32, height: 32, at: { x: 0, y: 32 }, fill: "#3377ff", opacity: 0.65 }),
                    Scene.Rect({ width: 32, height: 32, at: { x: 32, y: 32 }, fill: "#ffcc22", opacity: 0.65 }),
                  ],
                },
                {
                  name: "bump",
                  width: 64,
                  height: 64,
                  children: [
                    Scene.Rect({ width: 64, height: 64, at: { x: 0, y: 0 }, fill: "#8080ff" }),
                    Scene.Rect({ width: 32, height: 64, at: { x: 0, y: 0 }, fill: "#b080f0" }),
                  ],
                },
              ],
            }),
          ],
        }),
      })

      const actual = yield* gpu.rgba(planeScene).pipe(Effect.withTracer(tracer))
      const reference = yield* fallback.rgba(planeScene)
      expect(maxDelta(actual, reference)).toBeLessThanOrEqual(3)
      const planeDraw = spans.find((span) => span.name === "Rasterizer.draw")
      expect(planeDraw?.attributes.get("corte.space.gpu")).toBe(1)
      expect(planeDraw?.attributes.get("corte.space.inputs.gpu")).toBe(2)
      expect(planeDraw?.attributes.get("corte.space.inputs.cpu")).toBe(0)
      expect(planeDraw?.attributes.get("corte.images.bytes")).toBe(0)

      // Top-left quadrant of the plane must be red-dominant, bottom-left blue-dominant (catches Y-flips).
      const pixel = (buf: Uint8Array, x: number, y: number) => {
        const i = (y * 128 + x) * 4
        return [buf[i] ?? 0, buf[i + 1] ?? 0, buf[i + 2] ?? 0] as const
      }
      const [tlR, tlG, tlB] = pixel(actual, 48, 48)
      const [blR, blG, blB] = pixel(actual, 48, 80)
      expect(tlR).toBeGreaterThan(tlB + 40)
      expect(tlR).toBeGreaterThan(tlG + 40)
      expect(blB).toBeGreaterThan(blR + 40)
      expect(blB).toBeGreaterThan(blG)

      // A cache miss keeps both drawings on the GPU. A hit skips the entire draw.
      const fs = yield* FileSystem.FileSystem
      const cacheDir = yield* fs.makeTempDirectoryScoped()
      const cache = yield* Reuse.make("metal-test", { directory: cacheDir })
      const cached = yield* cache.through(rasterizer).prepare(loadedGpu)
      spans.length = 0
      const cachedPixels = yield* cached.rgba(planeScene).pipe(Effect.withTracer(tracer))
      expect(cachedPixels).toEqual(actual)
      const cachedDraw = spans.find((span) => span.name === "Rasterizer.draw")
      expect(cachedDraw?.attributes.get("corte.space.gpu")).toBe(1)
      expect(cachedDraw?.attributes.get("corte.space.inputs.gpu")).toBe(2)
      expect(cachedDraw?.attributes.get("corte.space.inputs.cpu")).toBe(0)
      expect(yield* cache.stats).toMatchObject({ misses: 1, unkept: 0, stored: 1 })
      spans.length = 0
      expect(maxDelta(yield* cached.rgba(planeScene).pipe(Effect.withTracer(tracer)), actual)).toBe(0)
      expect(spans.some((span) => span.name === "Rasterizer.draw")).toBe(false)
      expect(yield* cache.stats).toMatchObject({ hits: 1, misses: 1 })

      // The same scene and resource name can refer to new geometry in a revision.
      const changed = spaceSource("CubeStage", { meshes: { face: Space.box() } })
      const revised = yield* Assets.load({ sources: [changed] }, { width: 128, fps: 30 })
      const fresh = yield* rasterizer.prepare(revised)
      const reused = yield* cache.through(rasterizer).prepare(revised)
      const cube = yield* reused.rgba(planeScene)
      expect(cube).not.toEqual(actual)
      expect(cube).toEqual(yield* fresh.rgba(planeScene))
      expect(yield* cache.stats).toMatchObject({ hits: 1, misses: 2 })

      // Software layer filter falls back cleanly to CPU Space + CPU inputs.
      const software = Scene.Frame({
        ...planeScene,
        root: Scene.Group({
          layer: { filters: [Filters.Grain.with({ amount: 0.2, seed: 7 })] },
          children: [planeScene.root],
        }),
      })
      spans.length = 0
      const softwarePixels = yield* gpu.rgba(software).pipe(Effect.withTracer(tracer))
      expect(maxDelta(softwarePixels, yield* fallback.rgba(software))).toBeLessThanOrEqual(2)
      const softwareDraw = spans.find((span) => span.name === "Rasterizer.draw")
      expect(softwareDraw?.attributes.get("corte.space.gpu")).toBe(0)
      expect(softwareDraw?.attributes.get("corte.space.cpu")).toBe(1)
      expect(softwareDraw?.attributes.get("corte.space.inputs.gpu")).toBe(0)
      expect(softwareDraw?.attributes.get("corte.space.inputs.cpu")).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(Skia.layerGpu.pipe(Layer.provideMerge(services)))),
)

it.effect.skipIf(!spaceReady)("keys stored textures by content and skips reuse for JavaScript deformation fields", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    const cache = yield* Reuse.make("space-test", { directory })
    const rasterizer = yield* Rasterizer.Rasterizer
    const shift = Deform.field("Shift", { params: Schema.Finite, map: ([x, y, z], by) => [x + by, y, z] })
    const draw = Effect.fnUntraced(function* (red: number, unused: number, deform = false) {
      const picture = (value: number) => ({ width: 1, height: 1, rgba: new Uint8Array([value, 0, 0, 255]) })
      const board = spaceSource("Board", {
        meshes: { panel: Space.plane() },
        textures: { ink: picture(red), other: picture(unused) },
        fields: [shift],
      })
      const loaded = yield* Assets.load({ sources: [board] }, { width: 64, fps: 30 })
      const canvas = yield* cache.through(rasterizer).prepare(loaded)
      const world = board.with({
        camera: { position: [0, 0, 2], projection: { kind: "orthographic", height: 2 } },
        things: [
          {
            mesh: "panel",
            color: "#ffffff",
            texture: "ink",
            material: { unlit: true },
            ...(deform ? { deformation: { name: "Shift", params: 0.1 } } : {}),
          },
        ],
      })
      return yield* canvas.rgba(
        Scene.Frame({
          width: 64,
          height: 64,
          root: Scene.Group({ children: [Scene.Pixels({ ...world, width: 64, height: 64 })] }),
        }),
      )
    })
    const red = yield* draw(255, 0)
    expect(maxDelta(red, yield* draw(255, 127))).toBe(0)
    expect(maxDelta(red, yield* draw(0, 127))).toBeGreaterThan(200)
    yield* draw(255, 0, true)
    yield* draw(255, 0, true)
    expect(yield* cache.stats).toMatchObject({ hits: 1, misses: 4, stored: 2, unkept: 2 })
  }).pipe(Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))),
)
