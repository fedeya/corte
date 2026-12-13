import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { Assets, Filters, Scene, Space, Video, VideoUI } from "corte-video"
import { meshes } from "../../../tests/space-meshes.ts"
import { fonts, skia, services } from "../../../tests/support.ts"
import { spaceReady, shutter as sampleWorlds } from "../../../tests/space-support.ts"
import { encode } from "../../core/src/assets/png.ts"
import { PrepareId, Using, UseId } from "../../core/src/pixels/sources.ts"

const World = spaceSource("World", { meshes })

const front: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 2 } }

/** A world drawn into a fresh canvas `size` square. */
const drawn = (world: Space.World, size = 100) =>
  Effect.gen(function* () {
    const canvas = { width: size, height: size, rgba: new Uint8Array(size * size * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, world)
    const at = (x: number, y: number) => [...canvas.rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]
    const lit: Array<readonly [number, number]> = []
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) if ((canvas.rgba[(y * size + x) * 4 + 3] ?? 0) > 0) lit.push([x, y])
    }
    return { canvas, at, lit }
  })

it.effect.skipIf(!spaceReady)("draws what's nearest in front, whatever order the things come in", () =>
  Effect.gen(function* () {
    // A unit cube, two units of height in the picture: it covers the middle half.
    const one = yield* drawn({ camera: front, things: [{ mesh: "cube", color: "#FFFFFF" }] })
    expect(one.at(50, 50)[3]).toBe(255)
    expect(one.at(10, 10)[3]).toBe(0)
    const xs = one.lit.map(([x]) => x)
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([25, 74])

    const red = { mesh: "cube", color: "#FF0000", position: [0, 0, 0] } as const
    const blue = { mesh: "cube", color: "#0000FF", position: [0.3, 0.3, 1] } as const
    for (const things of [
      [red, blue],
      [blue, red],
    ]) {
      const { at } = yield* drawn({ camera: front, things, light: { direction: [0, 0, 1], ambient: 1 } })
      expect(at(50, 50).slice(0, 3)).toEqual([0, 0, 255])
      expect(at(30, 70).slice(0, 3)).toEqual([255, 0, 0])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lights what faces the light, and draws far things smaller in perspective", () =>
  Effect.gen(function* () {
    // A cube turned 45°, lit from the right: its right face brighter than its left.
    const { at } = yield* drawn({
      camera: front,
      light: { direction: [1, 0, 0.2], ambient: 0.1 },
      things: [{ mesh: "cube", color: "#FFFFFF", rotation: [0, 45, 0] }],
    })
    expect(at(62, 50)[0] ?? 0).toBeGreaterThan((at(38, 50)[0] ?? 0) + 60)

    const perspective: Space.Camera = { position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } }
    const near = yield* drawn({
      camera: perspective,
      things: [{ mesh: "ball", color: "#FFFFFF", position: [0, 0, 1] }],
    })
    const far = yield* drawn({
      camera: perspective,
      things: [{ mesh: "ball", color: "#FFFFFF", position: [0, 0, -3] }],
    })
    expect(near.lit.length).toBeGreaterThan(far.lit.length * 3)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("projects a point where the picture draws it", () =>
  Effect.gen(function* () {
    const camera: Space.Camera = { position: [4, 3, 6], projection: { kind: "perspective", fov: 35 } }
    const position = [0.8, -0.4, 0.3] as const
    const { lit } = yield* drawn({ camera, things: [{ mesh: "ball", color: "#FFFFFF", position, scale: 0.4 }] }, 200)
    const center = [
      lit.reduce((sum, [x]) => sum + x + 0.5, 0) / lit.length,
      lit.reduce((sum, [, y]) => sum + y + 0.5, 0) / lit.length,
    ]
    const projected = Space.project(camera, { x: 0, y: 0, width: 200, height: 200 }, position)
    expect(Math.abs((projected?.x ?? 0) - (center[0] ?? 0))).toBeLessThan(1.5)
    expect(Math.abs((projected?.y ?? 0) - (center[1] ?? 0))).toBeLessThan(1.5)
    // Behind a perspective camera, nothing.
    expect(Space.project(camera, { x: 0, y: 0, width: 200, height: 200 }, [8, 6, 12])).toBeUndefined()
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "smooths edges unless told not to, draws the same twice, and names a mesh it doesn't have",
  () =>
    Effect.gen(function* () {
      const world: Space.World = {
        camera: front,
        things: [
          { mesh: "pawn", color: "#C9B79C", rotation: [20, 30, 0] },
          { mesh: "arrow", color: "#FFFFFF", position: [-0.5, -0.8, 0.5] },
        ],
      }
      const once = yield* drawn(world)
      const again = yield* drawn(world)
      expect(again.canvas.rgba).toEqual(once.canvas.rgba)
      const alphas = (rgba: Uint8Array) => new Set(rgba.filter((_, index) => index % 4 === 3))
      expect(alphas(once.canvas.rgba).size).toBeGreaterThan(2)
      const hard = yield* drawn({ ...world, antialias: false })
      expect(alphas(hard.canvas.rgba)).toEqual(new Set([0, 255]))
      // A shutter's moments are averaged into one picture, so they draw their edges alike.
      const canvas = { width: 10, height: 10, rgba: new Uint8Array(400) }
      const mixed = sampleWorlds({ samples: 2 }, (offset) => ({ ...world, antialias: offset > 0 }))
      const disagree = yield* Effect.flip((yield* World[PrepareId]).fill(canvas, mixed))
      expect(disagree).toMatchObject({ _tag: "SourceError", reason: { _tag: "InvalidParamsError" } })
      expect(disagree.message).toContain("same antialias")

      const missing = yield* Effect.flip(drawn({ camera: front, things: [{ mesh: "teapot", color: "#FFFFFF" }] }))
      expect(missing).toMatchObject({
        _tag: "SourceError",
        source: "World",
        reason: { _tag: "InvalidPartError", at: "things[0].mesh", field: "mesh", named: "teapot" },
      })
      expect(missing.message).toContain('things[0].mesh: No mesh is named "teapot"')
      // In a group, where it is says so.
      const grouped = yield* Effect.flip(
        drawn({
          camera: front,
          things: [
            {
              things: [
                { mesh: "pawn", color: "#FFFFFF" },
                { mesh: "teapot", color: "#FFFFFF" },
              ],
            },
          ],
        }),
      )
      expect(grouped.reason).toMatchObject({ at: "things[0].things[1].mesh", named: "teapot" })
      const shutter = sampleWorlds({ samples: 2 }, (offset) => ({
        camera: front,
        things: [{ mesh: offset < 0 ? "pawn" : "teapot", color: "#FFFFFF" }],
      }))
      const prepared = yield* World[PrepareId]
      const invalidExposure = yield* Effect.flip(prepared.fill(once.canvas, shutter))
      expect(invalidExposure.reason).toMatchObject({
        _tag: "InvalidPartError",
        at: "exposures[1].things[0].mesh",
        named: "teapot",
      })
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("veils only what's behind a smooth edge with a clear thing behind it", () =>
  Effect.gen(function* () {
    // A ball before a black glass plane on nothing: the plane hides nothing of the ball, so the
    // ball's edge keeps its color, outlined or not; only the uncovered part of each edge pixel shows
    // the plane.
    const ball: Space.Thing = { mesh: "ball", color: "#FFFFFF", position: [0, 0, 1] }
    const glass: Space.Thing = {
      mesh: "cube",
      color: "#000000",
      scale: [4, 4, 0.1],
      material: { opacity: 0.5, roughness: 1 },
    }
    // A pixel's color premultiplied, as the edge's share of it.
    const premultiplied = (rgba: Uint8Array, index: number) => ((rgba[index] ?? 0) * (rgba[index + 3] ?? 0)) / 255
    for (const outline of [undefined, { color: "#FF0000", width: 1 }] as const) {
      const looks = outline === undefined ? {} : { outline }
      const bare = yield* drawn({ camera: front, things: [ball], ...looks })
      const veiled = yield* drawn({ camera: front, things: [ball, glass], ...looks })
      let edges = 0
      let darkest = 0
      for (let index = 0; index < bare.canvas.rgba.length; index += 4) {
        const alpha = bare.canvas.rgba[index + 3] ?? 0
        if (alpha === 0 || alpha === 255) continue
        edges++
        darkest = Math.max(darkest, premultiplied(bare.canvas.rgba, index) - premultiplied(veiled.canvas.rgba, index))
      }
      expect(edges).toBeGreaterThan(20)
      expect(darkest).toBeLessThan(3)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a world's edge smoothing independent of its 2D layer", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia({ ...fonts, sources: [World] })
    const size = { width: 64, height: 64 }
    const coverage = Effect.fnUntraced(function* (antialias: boolean) {
      const source = World.with({
        camera: front,
        antialias,
        things: [{ mesh: "cube", color: "white", rotation: [0, 0, 27] }],
      })
      const root = Scene.Group({
        ...size,
        layer: { antialias: !antialias },
        children: [Scene.Pixels({ ...size, ...source })],
      })
      const rgba = yield* canvas.rgba(Scene.Frame({ ...size, root }))
      return new Set(rgba.filter((_, index) => index % 4 === 3))
    })
    expect((yield* coverage(true)).size).toBeGreaterThan(2)
    expect(yield* coverage(false)).toEqual(new Set([0, 255]))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a world in a frame through a rasterizer, under a layer's dither", () =>
  Effect.gen(function* () {
    const { look } = yield* skia({ ...fonts, sources: [World] })
    const ink = "#2A1A17"
    const paper = "#E9DEC8"
    const world = {
      ...World.with({
        camera: { position: [5, 4, 5], projection: { kind: "orthographic", height: 4 } },
        background: "#FFFFFF",
        things: [
          { mesh: "cube", color: "#C9B79C", scale: [3, 0.3, 3] },
          { mesh: "pawn", color: "#FFFFFF", position: [0.6, 0.15, 0.4] },
        ],
      }),
      x: 0,
      y: 0,
      width: 120,
      height: 80,
    }
    const { pixels } = yield* look(
      Scene.Frame({
        width: 120,
        height: 80,
        root: Scene.Group({
          children: [
            {
              _tag: "Group",
              layer: {
                resolution: 1 / 2,
                sampling: "pixelated",
                filters: [Filters.Dither.with({ palette: [ink, paper] })],
              },
              children: [Scene.Pixels(world)],
            },
          ],
        }),
      }),
    )
    const colors = new Set<string>()
    for (let index = 0; index < pixels.length; index += 4) {
      colors.add([pixels[index], pixels[index + 1], pixels[index + 2]].join())
    }
    expect(colors).toEqual(new Set(["42,26,23", "233,222,200"]))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a video drawing on a 3D screen at its own size", () =>
  Effect.gen(function* () {
    const screen = Space.combine([{ name: "Glass", mesh: Space.plane({ width: 1.6, height: 1.6 }) }])
    const Program = Video.view({
      name: "Program",
      reads: { size: Video.Size },
      view: (h) =>
        h.rect
          .geometry({ width: "fill", height: "fill" })
          .style({ fill: h.reads.size.width === 32 && h.reads.size.height === 16 ? "#FF0000" : "#0000FF" }),
    })
    const Shot = Video.view({
      name: "TelevisionShot",
      view: (h) =>
        h
          .space(
            Space.tags.world.camera(front).children(
              Space.tags
                .mesh(screen)
                .material({ color: "#00FF00" })
                .materials({ Glass: { color: "#FFFFFF", unlit: true } })
                .materials({ Glass: { texture: Video.texture({ width: 32, height: 16 }, Program(h, {})) } }),
            ),
          )
          .style({ resolution: 0.5 }),
    })
    const { look, loaded } = yield* skia(fonts)
    const { scene } = yield* VideoUI.prerender(Shot, {}, { width: 80, height: 80 }).pipe(
      Effect.provideService(Using, loaded[UseId]),
    )
    const shown = yield* look(scene)
    const [r, g, b] = shown.at(40, 40)
    expect(r).toBeGreaterThan(200)
    expect(g).toBeLessThan(10)
    expect(b).toBeLessThan(10)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("paints a surface with a film's image or a drawing, smooth or in square texels", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-space-" })
      const file = path.join(directory, "halves.png")
      // Two texels: red on the left, blue on the right.
      yield* fs.writeFile(file, encode({ width: 2, height: 1, rgba: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255) }))
      const Halves = Assets.image("Halves", file)
      const wall = Space.tags.plane.geometry({ width: 2, height: 2 })
      const shot = (name: string, painted: (h: Video.H) => Space.Content) =>
        Video.view({ name, view: (h) => h.space(Space.tags.world.camera(front).children(painted(h))) })
      const drawing = (h: Video.H) =>
        Video.texture(
          { width: 2, height: 1 },
          h.group(
            h.rect.geometry({ at: { x: 0, y: 0 }, width: 1, height: 1 }).style({ fill: "#FF0000" }),
            h.rect.geometry({ at: { x: 1, y: 0 }, width: 1, height: 1 }).style({ fill: "#0000FF" }),
          ),
        )
      const { look, loaded } = yield* skia(fonts)
      const middle = Effect.fnUntraced(function* (view: ReturnType<typeof shot>) {
        const { scene } = yield* VideoUI.prerender(view, {}, { width: 80, height: 80 }).pipe(
          Effect.provideService(Using, loaded[UseId]),
        )
        const shown = yield* look(scene)
        return [shown.at(39, 40), shown.at(41, 40)]
      })
      // Smooth, the two texels blend where they meet. In square texels each keeps its own color.
      const blends = (pixels: ReadonlyArray<ReadonlyArray<number>>) =>
        pixels.every(([r = 0, , b = 0]) => r > 60 && b > 60)
      const squares = [
        [255, 0, 0],
        [0, 0, 255],
      ]
      expect(blends(yield* middle(shot("File", () => wall.material({ texture: Halves, unlit: true }))))).toBe(true)
      expect(
        yield* middle(
          shot("FileSquare", () => wall.material({ texture: { source: Halves, sampling: "pixelated" }, unlit: true })),
        ),
      ).toEqual(squares)
      expect(blends(yield* middle(shot("Drawn", (h) => wall.material({ texture: drawing(h), unlit: true }))))).toBe(
        true,
      )
      expect(
        yield* middle(
          shot("DrawnSquare", (h) =>
            wall.material({ texture: { source: drawing(h), sampling: "pixelated" }, unlit: true }),
          ),
        ),
      ).toEqual(squares)
    }),
  ).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "renders nested tinted copies like explicit meshes with mirrored transforms, transparency and shadows",
  () =>
    Effect.gen(function* () {
      const outer: ReadonlyArray<Space.Instance> = [
        { position: [-0.38, 0, 0], scale: [-1, 1, 1], rotation: [0, 0, 12] },
        { position: [0.38, 0, 0], rotation: [0, 0, -15] },
      ]
      const inner: ReadonlyArray<Space.Instance> = [
        { position: [0, 0.15, 0.22], tint: "red", opacity: 0.6 },
        { position: [0, -0.15, -0.2], tint: "blue", opacity: 0.85 },
      ]
      const cube: Space.Thing = { mesh: "cube", scale: [0.5, 0.6, 0.25], color: "white", rotation: [0, 25, 0] }
      const backdrop: Space.Thing = { mesh: "cube", position: [0, 0, -1], scale: [2, 2, 0.1], color: "white" }
      const light: Space.Light = { direction: [0.2, 0.3, 1], ambient: 0.3, shadow: { softness: 0.05 } }
      const repeated = yield* drawn({
        camera: front,
        light,
        things: [
          backdrop,
          { placements: outer, things: [{ placements: inner, things: [cube] }] },
          { placements: [], things: [cube] },
        ],
      })
      const explicit = yield* drawn({
        camera: front,
        light,
        things: [
          backdrop,
          ...outer.map((group) => ({
            ...group,
            things: inner.map(({ tint, opacity = 1, ...placement }) => ({
              ...placement,
              things: [{ ...cube, color: tint ?? "white", material: { opacity } }],
            })),
          })),
        ],
      })
      expect(repeated.at(30, 50)).not.toEqual(repeated.at(0, 0))
      expect(repeated.canvas.rgba.every((v, i) => v === explicit.canvas.rgba[i])).toBe(true)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("checks nested counts before allocating and omits fully faded branches", () =>
  Effect.gen(function* () {
    const placements = Array.from({ length: 2048 }, () => ({}))
    const forest: Space.Group = { placements, things: [{ placements, things: [{ mesh: "cube", color: "green" }] }] }
    const error = yield* Effect.flip(drawn({ camera: front, things: [forest] }))
    expect(String(error)).toContain("surfaces exceed the GPU buffer")
    const empty = yield* drawn({ camera: front, things: [{ placements: [{ opacity: 0 }], things: [forest] }] })
    expect(empty.lit).toHaveLength(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps interleaved transparent variants in row order at equal depth", () =>
  Effect.gen(function* () {
    const red: Space.Thing = { mesh: "cube", color: "red", material: { opacity: 0.5, unlit: true } }
    const blue: Space.Thing = { ...red, color: "blue" }
    const pair: Space.Group = {
      variants: [
        { name: "red", things: [red] },
        { name: "blue", things: [blue] },
      ],
      placements: [{ variant: "red" }, { variant: "blue" }, { variant: "red" }],
    }
    const copies = yield* drawn({ camera: front, things: [pair] })
    const explicit = yield* drawn({ camera: front, things: [red, blue, red] })
    const sorted = yield* drawn({ camera: front, things: [red, red, blue] })
    expect(copies.at(50, 50)).not.toEqual(sorted.at(50, 50))
    expect(copies.canvas.rgba.every((value, i) => value === explicit.canvas.rgba[i])).toBe(true)
  }).pipe(Effect.provide(services)),
)
