import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

// What the view into a volume meets on its way across the picture, and which of the volume's own
// surfaces it goes in by.

const ior = 1.35
const angle = Math.PI / 3
// How far a sheet turned 60 degrees about y bends the view of a camera square before it.
const bend = angle - Math.asin(Math.sin(angle) / ior)
const dark = { kind: "gradient", zenith: "#000000", horizon: "#000000", ground: "#000000" } as const
const square = (height: number) => ({ kind: "orthographic", height }) as const
const lens = (fov: number) => ({ kind: "perspective", fov }) as const
/** Two fifths of the red left after a unit and all of the blue, and nothing taken. */
const dye = { absorption: { color: "#AAAAFF", distance: 1 } }
const clear = {}

const slab = Space.box({ width: 2, height: 2, depth: 0.5 })
const near = { mesh: slab, position: [0, 0, 0.5] } as const
const far = { mesh: slab, position: [0, 0, -0.5] } as const

/** `mesh` with each vertex where `whole` says no cut out by its alpha. */
const cutOut = (mesh: Space.Mesh, whole: (x: number, z: number) => boolean): Space.Mesh => ({
  ...mesh,
  alphas: Float32Array.from({ length: mesh.positions.length / 3 }, (_, i) =>
    whole(mesh.positions[i * 3] ?? 0, mesh.positions[i * 3 + 2] ?? 0) ? 1 : 0,
  ),
  surfaces: [{ name: "Shells", triangles: mesh.triangles.length / 3, alpha: { cutoff: 0.5 } }],
})

const World = spaceSource("Volume visibility", {
  meshes: {
    sheet: Space.plane({ width: 2, height: 2 }),
    unit: Space.plane({ width: 1, height: 1 }),
    wall: Space.plane({ width: 80, height: 80 }),
    slab,
    far: Space.combine([far]),
    pair: Space.combine([near, far]),
    // The nearer shell cut out, its triangles first, then last.
    nearFirst: cutOut(Space.combine([near, far]), (_, z) => z < 0),
    nearLast: cutOut(Space.combine([far, near]), (_, z) => z < 0),
  },
})

const drawn = (shot: Space.World, width: number, height = width) =>
  Effect.gen(function* () {
    const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, shot)
    const at = (x: number, y: number) => [...canvas.rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
    return { at, rgba: canvas.rgba }
  })
const linear = (channel: number) => {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** Every pixel a line from the middle of pixel (`mid`, `mid`) crosses, and from where to where along it. */
const crossed = (mid: number, [x, y]: readonly [number, number]) => {
  const pixels: Array<{ readonly x: number; readonly y: number; readonly from: number; readonly to: number }> = []
  let [i, j, from] = [mid, mid, 0]
  for (;;) {
    const across = x === 0 ? Infinity : (i + (x > 0 ? 1 : 0) - mid - 0.5) / x
    const down = y === 0 ? Infinity : (j + (y > 0 ? 1 : 0) - mid - 0.5) / y
    const to = Math.min(across, down)
    pixels.push({ x: i, y: j, from, to })
    if (across <= down) i += Math.sign(x)
    if (down <= across) j += Math.sign(y)
    if (i < 0 || j < 0 || i > 2 * mid || j > 2 * mid) return pixels
    from = to
  }
}

it.effect.skipIf(!spaceReady)(
  "meets a card in each crossed pixel only when its geometry covers the bent ray, in every direction",
  () =>
    Effect.gen(function* () {
      const mid = 32
      const side = 2 * mid + 1
      const wrong: Array<string> = []
      for (const [index, roll] of [0, 7, 20, 33, 44, 45, 52, 70, 90, 110, 160, 200, 225, 250, 290, 340].entries()) {
        const turn = (roll * Math.PI) / 180
        // The camera rolled: the view, bent to the left in the world, goes this way across the picture.
        const way = [-Math.cos(turn), Math.sin(turn)] as const
        const up = [Math.sin(turn), Math.cos(turn), 0] as const
        for (const projection of [square(2.4), lens(20)]) {
          const wide =
            projection.kind === "orthographic"
              ? projection.height / side
              : (2 * Math.tan((projection.fov * Math.PI) / 360)) / side
          // A world point `depth` before the origin, `across` and `down` pixels off the picture's middle.
          const placed = (across: number, down: number, deep: number) => {
            const pixel = projection.kind === "orthographic" ? wide : wide * (5 + deep)
            const [u, v] = [across * pixel, -down * pixel]
            return {
              position: [u * Math.cos(turn) + v * Math.sin(turn), -u * Math.sin(turn) + v * Math.cos(turn), -deep],
              pixel,
            } as const
          }
          // How deep the bent view is `pixels` along its way across the picture.
          const depth = (pixels: number) => {
            const flat = (pixels * wide) / Math.tan(bend)
            return projection.kind === "orthographic" ? flat : (5 * flat) / (1 - flat)
          }
          const path = crossed(mid, way)
          const onPath = new Set(path.map(({ x, y }) => `${x},${y}`))
          const meets = (x: number, y: number, along: number) => {
            const { position, pixel } = placed(x - mid, y - mid, depth(along))
            return Effect.map(
              drawn(
                {
                  camera: { position: [0, 0, 5], target: [0, 0, 0], up, projection },
                  light: false,
                  sky: dark,
                  antialias: index % 2 === 1,
                  things: [
                    { mesh: "wall", position: [0, 0, -30], color: "#FF0000", material: { unlit: true } },
                    {
                      mesh: "unit",
                      position,
                      rotation: [0, 0, -roll],
                      scale: 0.95 * pixel,
                      color: "#00FF00",
                      material: { unlit: true },
                    },
                    { mesh: "sheet", rotation: [0, 60, 0], material: { ior, roughness: 0, volume: clear } },
                  ],
                },
                side,
              ),
              ({ at }) => {
                const [red = 0, green = 0] = at(mid, mid)
                return green > 200 && red < 30
              },
            )
          }
          const said = (what: string, x: number, y: number) =>
            wrong.push(`${what} ${x - mid},${y - mid} at ${roll} degrees, ${projection.kind}`)
          for (const { x, y, from, to } of path.slice(1)) {
            const middle = (from + to) / 2
            // A 0.95 pixel card leaves a gap along every edge. At the
            // midpoint of a short corner crossing the ray can be in that gap.
            const inside = Math.max(Math.abs(x - mid - way[0] * middle), Math.abs(y - mid - way[1] * middle)) <= 0.475
            if ((yield* meets(x, y, middle)) !== inside) said(inside ? "passed over" : "met", x, y)
            // The same card in the pixel beside it, which the view never comes to.
            const beside = Math.abs(way[0]) > Math.abs(way[1]) ? [x, y + 2] : [x + 2, y]
            const [i = 0, j = 0] = beside
            if (x % 5 === 0 && !onPath.has(`${i},${j}`) && (yield* meets(i, j, middle))) said("met", i, j)
          }
        }
      }
      expect(wrong).toEqual([])
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("measures down to a slanted bed the same with the camera rolled any way", () =>
  Effect.gen(function* () {
    // Water 0.3 deep. The bed's depth changes along both axes of the picture.
    for (const [lift, projection] of [
      [30, square(2)],
      [12, square(1)],
      [30, lens(40)],
    ] as const) {
      const down = (lift * Math.PI) / 180
      const path = 0.3 / Math.sqrt(1 - (Math.cos(down) / ior) ** 2)
      for (const roll of [0, 20, 45, 70, 135, 200, 315]) {
        const turn = (roll * Math.PI) / 180
        const flat = { mesh: "wall", rotation: [-90, 0, 0] } as const
        const { at } = yield* drawn(
          {
            camera: {
              position: [0, 4 * Math.sin(down), 4 * Math.cos(down)],
              target: [0, 0, 0],
              up: [Math.sin(turn), Math.cos(turn), 0],
              projection,
            },
            light: false,
            sky: dark,
            antialias: false,
            things: [
              { ...flat, position: [0, -0.3, 0], color: "#FFFFFF", material: { unlit: true } },
              { ...flat, material: { ior, roughness: 0, volume: dye } },
            ],
          },
          129,
        )
        // Every pixel looks down as steeply without perspective. With it, the middle one does.
        const pixels = projection.kind === "orthographic" ? [16, 40, 64, 88, 112] : [64]
        for (const y of pixels) {
          for (const x of pixels) {
            const [red = 0, , blue = 0] = at(x, y)
            const length = Math.log(linear(red) / linear(blue)) / Math.log(linear(170))
            expect(Math.abs(length - path), `${x},${y} at ${roll} degrees`).toBeLessThan(0.02)
          }
        }
      }
    }
  }).pipe(Effect.provide(services)),
)

const lenses = [square(2.4), lens(30)] as const
const filled = { ior: 1, roughness: 0, volume: dye }
const before = (projection: Space.Camera["projection"], things: ReadonlyArray<Space.Thing>, antialias: boolean) =>
  drawn(
    {
      camera: { position: [0, 0, 5], projection },
      light: false,
      sky: dark,
      antialias,
      things: [{ mesh: "wall", position: [0, 0, -3], color: "#FFFFFF", material: { unlit: true } }, ...things],
    },
    65,
  )

it.effect.skipIf(!spaceReady)("sees a volume's farther shell where its alpha cuts out the nearer one", () =>
  Effect.gen(function* () {
    for (const projection of lenses) {
      for (const antialias of [false, true]) {
        for (const doubleSided of [false, true]) {
          const seen = (mesh: string) =>
            before(projection, [{ mesh, rotation: [0, 15, 0], material: { ...filled, doubleSided } }], antialias)
          const alone = yield* seen("far")
          expect(alone.at(32, 32)[0]).toBeLessThan(230)
          expect((yield* seen("pair")).at(32, 32)[0]).toBeLessThan(alone.at(32, 32)[0]! - 20)
          for (const mesh of ["nearFirst", "nearLast"]) {
            const { rgba } = yield* seen(mesh)
            const off = rgba.reduce((most, value, i) => Math.max(most, Math.abs(value - alone.rgba[i]!)), 0)
            expect(off, `${mesh}, ${projection.kind}`).toBeLessThanOrEqual(1)
          }
        }
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the clear things after a volume free of its depth", () =>
  Effect.gen(function* () {
    // A veil between the slab's middle and its front face: drawn after it, over it.
    const veil: Space.Thing = {
      mesh: "unit",
      position: [0, 0, 0.1],
      color: "#FF0000",
      material: { unlit: true, opacity: 0.5 },
    }
    for (const projection of lenses) {
      for (const antialias of [false, true]) {
        const { at } = yield* before(projection, [{ mesh: "slab", material: filled }, veil], antialias)
        const [beside, over] = [at(12, 32), at(32, 32)]
        expect(over[0]!).toBeGreaterThan(beside[0]!)
        expect(over[2]!).toBeLessThan(beside[2]! - 50)
      }
    }
  }).pipe(Effect.provide(services)),
)

const h = Space.tags
const look = Effect.fnUntraced(function* (scene: Space.Picture) {
  const Shot = Video.view({ name: "Cutout", view: (v) => v.space(scene) })
  const film = yield* Film.prepare(
    Film.make({
      video: { width: 64, height: 64, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
  const { look } = yield* skiaOver(film.assets)
  return yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
})
const wall = h.plane.geometry({ width: 8, height: 8 }).position([0, 0, -2]).material({ unlit: true, color: "white" })

it.effect.skipIf(!spaceReady)("evaluates cutouts on the covered part of the volume outline", () =>
  Effect.gen(function* () {
    const bounds = Space.shader("Bounds", {
      // Exercise all four columns alongside the centroid and sample index.
      attributes: {
        x: { step: "vertex", size: 1 },
        y: { step: "vertex", size: 1 },
        width: { step: "instance", size: 1 },
        height: { step: "instance", size: 1 },
      },
      cutout: Space.wgsl`
        if (abs(attributes.x) > attributes.width || abs(attributes.y) > attributes.height ||
            abs(input.localPosition.x) > 1.0 ||
            any(input.uv < vec2f(0.0)) || any(input.uv > vec2f(1.0))) { discard; }`,
    }).with({
      x: slab.positions.filter((_, i) => i % 3 === 0),
      y: slab.positions.filter((_, i) => i % 3 === 1),
      width: [1],
      height: [1],
    })
    const shot = h.world
      .camera({ position: [0, 0, 5], projection: square(2.4) })
      .environment({ light: false, background: "white", antialias: true })
    // The slab ends one third of the way across pixel 58, before its center.
    const pane = h
      .mesh(slab)
      .position([-2.4 / (3 * 64), 0, 0])
      .material(filled)
    for (const backdrop of [[], [wall]]) {
      const plain = yield* look(shot.children(...backdrop, pane))
      const cut = yield* look(shot.children(...backdrop, pane.material(bounds)))
      for (let x = 0; x < 64; x++) expect(cut.at(x, 32)).toEqual(plain.at(x, 32))
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("sees a volume's farther shell where a film's shader takes the nearer one away", () =>
  Effect.gen(function* () {
    const cut = Space.shader("Cut", { cutout: Space.wgsl`if (input.worldPosition.z > 0.0) { discard; }` }).with({})
    const half = Space.shader("Half", {
      cutout: Space.wgsl`if (input.worldPosition.z > 0.0 && input.worldPosition.x < 0.0) { discard; }`,
    }).with({})
    const fade = Space.shader("Fade", {
      composite: { alpha: "blend", wgsl: Space.wgsl`pixel.a = select(1.0, 0.0, input.worldPosition.z > 0.0);` },
    }).with({})
    const glass = { transmission: 1, ior: 1, roughness: 0, volume: dye }
    const shells = (...parts: ReadonlyArray<Space.Part>) => h.mesh(Space.combine(parts)).material(glass)
    for (const projection of lenses) {
      const shot = h.world.camera({ position: [0, 0, 5], projection }).environment({ light: false, sky: dark })
      const alone = yield* look(shot.children(wall, shells(far)))
      const both = yield* look(shot.children(wall, shells(near, far)))
      expect(both.at(32, 32)[0]!).toBeLessThan(alone.at(32, 32)[0]! - 20)
      for (const pair of [shells(near, far), shells(far, near)]) {
        for (const shader of [cut, fade]) {
          const image = yield* look(shot.children(wall, pair.material(shader)))
          for (const x of [20, 32, 44]) expect(image.at(x, 28)).toEqual(alone.at(x, 28))
        }
        // Cut out on the left only: one shell there, both on the right.
        const image = yield* look(shot.children(wall, pair.material(half)))
        expect(image.at(20, 32)).toEqual(alone.at(20, 32))
        expect(image.at(44, 32)).toEqual(both.at(44, 32))
      }
    }
  }).pipe(Effect.provide(services)),
)
