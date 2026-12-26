import { source } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

const unit = Space.plane({ width: 1, height: 1 })
const pair = Space.combine([{ mesh: unit, position: [0, 0, 0.1] }, { mesh: unit }])
const World = source("Contacts", {
  meshes: {
    sheet: Space.plane({ width: 2, height: 2 }),
    unit,
    wall: Space.plane({ width: 80, height: 80 }),
    pair: {
      ...pair,
      alphas: Float32Array.from({ length: pair.positions.length / 3 }, (_, i) =>
        (pair.positions[i * 3 + 2] ?? 0) > 0 ? 0 : 1,
      ),
      surfaces: [{ name: "cut", triangles: pair.triangles.length / 3, alpha: { cutoff: 0.5 } }],
    },
    glass: Space.cylinder({ radius: 0.6, height: 1.1, segments: 256 }),
    rod: Space.cylinder({ radius: 0.06, height: 1.9, segments: 128 }),
  },
})
const ior = 1.35
const slope = Math.tan(Math.PI / 3 - Math.asin(Math.sin(Math.PI / 3) / ior))
const glass = { ior, roughness: 0, volume: {} }
const water: Space.Thing = { mesh: "sheet", rotation: [0, 60, 0], material: glass }
const red: Space.Thing = { mesh: "wall", position: [0, 0, -30], color: "#FF0000", material: { unlit: true } }
const green: Space.Thing = { mesh: "unit", color: "#00FF00", material: { unlit: true } }
const sky = { kind: "gradient", zenith: "black", horizon: "black", ground: "black" } as const
const side = 65
const prepareCenter = Effect.gen(function* () {
  const { fill } = yield* World[PrepareId]
  return Effect.fnUntraced(function* (camera: Space.Camera, antialias: boolean, cards: ReadonlyArray<Space.Thing>) {
    const rgba = new Uint8Array(side * side * 4)
    yield* fill(
      { width: side, height: side, rgba },
      { camera, light: false, sky, antialias, things: [red, ...cards, water] },
    )
    const at = ((side * side - 1) / 2) * 4
    return [...rgba.subarray(at, at + 3)]
  })
})

it.effect.skipIf(!spaceReady)("keeps the center ray across the diagonal of a panel facing an oblique camera", () =>
  Effect.gen(function* () {
    const size = 256
    const eye = [2.1, 1.3, 4.2] as const
    const distance = Math.hypot(...eye)
    const stripe = Space.plane({ width: 2.4 / size, height: 8 })
    const panel = source("Panel", {
      meshes: {
        pane: Space.box({ width: 1.2, height: 1.2, depth: 0.4 }),
        // Nonintegral spacing puts stripe edges at different subpixel offsets.
        lines: Space.combine(
          Array.from({ length: 41 }, (_, i) => ({ mesh: stripe, position: [(i - 20) * 0.0613, 0, 0] as const })),
        ),
      },
    })
    const prepared = yield* panel[PrepareId]
    const behind = -1.5 / distance
    for (const projection of [
      { kind: "orthographic", height: 2.4 },
      { kind: "perspective", fov: 27 },
    ] as const) {
      const draw = Effect.fnUntraced(function* (antialias: boolean) {
        const rgba = new Uint8Array(size * size * 4)
        yield* prepared.fill(
          { width: size, height: size, rgba },
          {
            camera: { position: eye, target: [0, 0, 0], projection },
            light: false,
            sky,
            antialias,
            things: [
              {
                mesh: "lines",
                position: [eye[0] * behind, eye[1] * behind, eye[2] * behind],
                target: eye,
                color: "white",
                material: { unlit: true },
              },
              { mesh: "pane", target: eye, material: { ior: 1, roughness: 0, volume: {} } },
            ],
          },
        )
        return rgba
      })
      const reference = yield* draw(false)
      const aa = yield* draw(true)
      // The middle 100 pixels on each axis are wholly inside the panel.
      // Both triangles must sample the same stripe even when depth is constant.
      let worst = 0
      let bright = 0
      for (let y = 78; y < 178; y++) {
        for (let x = 78; x < 178; x++) {
          const i = (y * size + x) * 4
          const red = reference[i] ?? 0
          if (red > 200) bright++
          worst = Math.max(worst, Math.abs((aa[i] ?? 0) - red))
        }
      }
      expect(bright).toBeGreaterThan(0)
      expect(bright).toBeLessThan(10_000)
      expect(worst, projection.kind).toBeLessThanOrEqual(1)
    }
  }).pipe(Effect.provide(services)),
)

const lenses = [
  { kind: "orthographic", height: 2.4 },
  { kind: "perspective", fov: 20 },
] as const
it.effect.skipIf(!spaceReady)(
  "distinguishes opposite sides of a one-pixel stripe and both neighbors at a grid corner",
  () =>
    Effect.gen(function* () {
      const center = yield* prepareCenter
      for (const projection of lenses) {
        for (const antialias of [false, true]) {
          for (const roll of [0, 20, 45, 70]) {
            const a = (roll * Math.PI) / 180,
              c = Math.cos(a),
              s = Math.sin(a)
            const camera: Space.Camera = { position: [0, 0, 5], up: [s, c, 0], projection }
            // The central ray has x = z * slope in world coordinates. Solve for
            // z given its projected distance d in pixels, including perspective.
            const at = (d: number) => {
              const scale =
                projection.kind === "orthographic"
                  ? projection.height / side
                  : (2 * Math.tan((Math.PI * projection.fov) / 360)) / side
              const pixel = projection.kind === "orthographic" ? scale : (5 * scale) / (1 - (scale * d) / slope)
              return { pixel, z: (-d * pixel) / slope }
            }
            const check = Effect.fnUntraced(function* (card: Space.Thing, hit: boolean) {
              const rgb = yield* center(camera, antialias, [card])
              expect(rgb[hit ? 1 : 0], JSON.stringify({ camera, antialias, card, rgb })).toBeGreaterThan(235)
              expect(rgb[hit ? 0 : 1]).toBe(0)
            })
            for (const d of [6.5, 10.25, 36]) {
              for (const offset of [-0.51, -0.49, 0.49, 0.51]) {
                const { pixel, z } = at(d)
                yield* check(
                  { ...green, position: [-(d + offset) * pixel, 0, z], scale: [pixel, 1, 1] },
                  Math.abs(offset) < 0.5,
                )
              }
            }
            if (roll !== 45) continue
            // Centered on the crossing of four pixels and just to either side.
            // The two diagonal neighbors have a 0.05 px gap to the ray.
            for (const delta of [-0.01, 0, 0.01]) {
              const k = 7,
                d = (k - 0.5) * Math.SQRT2 + delta
              const { pixel, z } = at(d)
              for (const [u, v] of [
                [-k, k - 1],
                [1 - k, k],
                [-k + 0.5, k - 0.5],
              ] as const) {
                yield* check(
                  {
                    ...green,
                    position: [(u * c - v * s) * pixel, (-u * s - v * c) * pixel, z],
                    scale: 0.9 * pixel,
                    rotation: [0, 0, -roll],
                  },
                  u + v === 0,
                )
              }
            }
          }
        }
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shades the actual hidden instance, skipping a cutout and a back face", () =>
  Effect.gen(function* () {
    const center = yield* prepareCenter
    for (const projection of lenses) {
      for (const aa of [false, true]) {
        const camera: Space.Camera = { position: [0, 0, 5], projection }
        const card: Space.Thing = { ...green, position: [-slope, 0, -1], scale: [0.01, 1, 1] }
        const cover: Space.Thing = { ...card, color: "blue", position: [-slope, 0, -0.5], scale: [0.15, 1, 1] }
        const back: Space.Thing = {
          ...card,
          position: [-slope * 0.75, 0, -0.75],
          rotation: [0, 180, 0],
          color: "blue",
          material: { unlit: true, doubleSided: false },
        }
        for (const mesh of ["unit", "pair"]) {
          const rgb = yield* center(camera, aa, [cover, back, { ...card, mesh, scale: [-0.01, 1, 1] }])
          expect(rgb.slice(0, 3)).toEqual([0, expect.any(Number), 0])
          expect(rgb[1]).toBeGreaterThan(235)
        }
        const both = yield* center(camera, aa, [cover, { ...back, material: { unlit: true, doubleSided: true } }, card])
        expect(both[2]).toBeGreaterThan(235)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("runs vertex, cutout, texture and composite shaders at the offscreen hit", () =>
  Effect.gen(function* () {
    const paint = Space.input.picture("paint", { read: "color" })
    const moved = Space.shader("Moved", {
      vertex: { maxDisplacement: () => 0.5, wgsl: Space.wgsl`vertex.position.x -= 0.5;` },
      cutout: Space.wgsl`if (input.worldPosition.z > -0.95) { discard; }`,
      surface: Space.wgsl`surface.color = ${paint.sample}(input.uv).rgb;`,
      composite: { alpha: "preserve", wgsl: Space.wgsl`pixel = pixel.brg;` },
    }).with({ paint: { width: 1, height: 1, rgba: new Uint8Array([255, 0, 0, 255]) } })
    const h = Space.tags
    // Both planes of the same draw cross the ray. The hole in the nearer one
    // must allow the farther one to be shaded, even with a wall behind it.
    const room = h.world
      .camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 0.3 } })
      .environment({ light: false, sky })
      .children(
        h.plane.geometry({ width: 8, height: 8 }).position([0, 0, -3]).material({ unlit: true, color: "blue" }),
        h
          .mesh(pair)
          .position([0.05 - slope, 0, -1])
          .scale([0.1, 1, 1])
          .material({ unlit: true })
          .material(moved),
        h.plane.geometry({ width: 2, height: 2 }).rotation([0, 60, 0]).material(glass),
      )
    const Shot = Video.view({ name: "Hidden", view: (v) => v.space(room) })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 64, height: 64, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(32, 32)[1]).toBeGreaterThan(235)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("never paints the rod a second time where the exit projects behind it", () =>
  Effect.gen(function* () {
    const width = 97
    for (const antialias of [false, true]) {
      const rgba = new Uint8Array(width * width * 4)
      yield* (yield* World[PrepareId]).fill(
        { width, height: width, rgba },
        {
          camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: width / 65 } },
          light: false,
          sky,
          antialias,
          things: [
            red,
            { ...green, mesh: "rod", position: [-0.1, 0, 0.1] },
            { mesh: "glass", material: { ...glass, ior: 1.5 } },
          ],
        },
      )
      // At mid-height both axes are vertical, so the distance from the
      // rod axis to the bent ray is a 2D cross product. All 71 rays are
      // clear of the polygonal approximation's edge uncertainty.
      let hits = 0,
        ghosts = 0
      for (let i = -35; i <= 35; i++) {
        const x = i / 65,
          z = Math.sqrt(0.36 - x * x)
        const a = Math.asin(x / 0.6)
        const bend = a - Math.asin(Math.sin(a) / 1.5)
        const dx = -Math.sin(bend),
          dz = -Math.cos(bend)
        const exit = x - 2 * (dx * x + dz * z) * dx
        const hit = Math.abs((x + 0.1) * dz - (z - 0.1) * dx) < 0.06
        if (hit) hits++
        else if (Math.abs(exit + 0.1) < 0.06) ghosts++
        const at = (48 * width + 48 + i) * 4
        expect(rgba[at + (hit ? 1 : 0)], String(i)).toBeGreaterThan(225)
        expect(rgba[at + (hit ? 0 : 1)], String(i)).toBe(0)
      }
      expect([hits, ghosts]).toEqual([11, 21])
    }
  }).pipe(Effect.provide(services)),
)

// A shared plane has exactly one distance. Reaching the bottom of
// the cylinder and the table together must never expose the sky.
it.effect.skipIf(!spaceReady)("keeps a textured bed flush with a shell across samples and color rays", () =>
  Effect.gen(function* () {
    const rgba = new Uint8Array(side * side * 4)
    const paint: Space.Texture = {
      width: 256,
      height: 1,
      rgba: Uint8Array.from({ length: 1024 }, (_, i) =>
        i % 4 === 3 || (i < 512 ? i % 4 === 1 : i % 4 === 0) ? 255 : 0,
      ),
    }
    for (const antialias of [false, true]) {
      yield* (yield* World[PrepareId]).fill(
        { width: side, height: side, rgba },
        {
          camera: { position: [0, 3, 2], projection: { kind: "orthographic", height: 1.5 } },
          light: false,
          sky,
          antialias,
          things: [
            {
              mesh: "unit",
              scale: [4, 4, 1],
              position: [0, -0.55, 0],
              rotation: [-90, 0, 0],
              material: { texture: paint, unlit: true },
            },
            { mesh: "glass", material: { ...glass, dispersion: 0.6 } },
          ],
        },
      )
      for (let y = 12; y < 54; y++) {
        for (let x = 17; x < 48; x++) {
          if (Math.abs(x - 32) < 10) continue
          const start = (y * side + x) * 4
          expect(Math.max(rgba[start] ?? 0, rgba[start + 1] ?? 0), JSON.stringify({ antialias, x, y })).toBeGreaterThan(
            225,
          )
        }
      }
    }
  }).pipe(Effect.provide(services)),
)

// The panes meet at a tile edge. A rough tap just across it must never
// pick up the previous pane's contact, even when one splits the ray.
it.effect.skipIf(!spaceReady)("isolates neighboring rough volumes through partial tiles and color layers", () =>
  Effect.gen(function* () {
    const width = 65
    const height = 97
    const prepared = yield* World[PrepareId]
    const left: Space.Thing = {
      mesh: "unit",
      position: [-16.5, 0, -0.5],
      scale: [32, height, 1],
      material: { ...glass, roughness: 0.8, dispersion: 0.6 },
    }
    const right: Space.Thing = {
      mesh: "unit",
      position: [16, 0, 0],
      scale: [33, height, 1],
      material: { ...glass, roughness: 0.8 },
    }
    for (const antialias of [false, true]) {
      const draw = Effect.fnUntraced(function* (...panes: ReadonlyArray<Space.Thing>) {
        const rgba = new Uint8Array(width * height * 4)
        yield* prepared.fill(
          { width, height, rgba },
          {
            camera: { position: [0, 0, 5], projection: { kind: "orthographic", height } },
            light: false,
            sky,
            antialias,
            things: [{ ...red, scale: 2 }, { ...green, position: [-16.5, 0, -1], scale: [32, height, 1] }, ...panes],
          },
        )
        return rgba
      })
      const a = yield* draw(left)
      const b = yield* draw(right)
      const both = yield* draw(left, right)
      const expected = Uint8Array.from(both, (_, i) => (Math.floor(i / 4) % width < 32 ? a[i] : b[i]) ?? 0)
      expect(both).toEqual(expected)
      expect(both[1]).toBeGreaterThan(200)
      expect(both.at(-4)).toBeGreaterThan(200)
    }
  }).pipe(Effect.provide(services)),
)

// Only the right-hand samples of the very last pixel see the glass.
// Its center ray hits the green card several pixels to the left.
it.effect.skipIf(!spaceReady)("keeps a contact covered only by edge samples in the final pixel", () =>
  Effect.gen(function* () {
    const prepared = yield* World[PrepareId]
    for (const antialias of [false, true]) {
      const rgba = new Uint8Array(side * side * 4)
      yield* prepared.fill(
        { width: side, height: side, rgba },
        {
          camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: side } },
          light: false,
          sky,
          antialias,
          things: [
            red,
            { ...green, position: [26, -32, -8], scale: [10, 4, 1] },
            { ...water, mesh: "unit", position: [32.3, -32, 0] },
          ],
        },
      )
      expect(rgba.at(-4)).toBeGreaterThan(100)
      if (antialias) expect(rgba.at(-3)).toBeGreaterThan(100)
      else expect(rgba.at(-3)).toBe(0)
    }
  }).pipe(Effect.provide(services)),
)
