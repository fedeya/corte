import { volumeRow } from "../src/engine/layers.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { KHRMaterialsTransmission, KHRMaterialsVolume } from "@gltf-transform/extensions"
import { Effect, Result, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { lights, model } from "../../../tests/fixtures/gltf-surfaces.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

// A material's volume: what's seen through it dimmed by as much of it as each pixel sees through,
// measured to its far side or to what's solid behind it, and lit where it scatters.

const slab = Space.box({ width: 2, height: 2, depth: 0.5 })
const prism = (slope: number) => ({
  ...slab,
  positions: slab.positions.map((value, i) =>
    i % 3 !== 2 ? value : value > 0 ? 0 : -0.5 + slope * (slab.positions[i - 2] ?? 0),
  ),
})
const meshes = {
  parallel: prism(0),
  wedge: prism(0.3),
  reordered: {
    ...slab,
    triangles: slab.triangles.map((_, i, indices) => indices[indices.length - 3 - i + 2 * (i % 3)] ?? 0),
  },
  slab,
  blocker: Space.plane({ width: 0.24, height: 1 }),
  // Two slabs one behind the other, in one mesh: a pixel sees through both.
  pair: Space.combine([
    { mesh: slab, position: [0, 0, 0.5] },
    { mesh: slab, position: [0, 0, -0.5] },
  ]),
  sheet: Space.plane({ width: 2, height: 2 }),
  wall: Space.plane({ width: 20, height: 20 }),
  ball: Space.sphere({ radius: 1, segments: 64, rings: 32 }),
}
const World = spaceSource("Volume", { meshes })

const size = 65
const drawn = (shot: Space.World, source: typeof World = World, width = size, height = width) =>
  Effect.gen(function* () {
    const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
    yield* (yield* source[PrepareId]).fill(canvas, shot)
    const at = (x: number, y: number) => [...canvas.rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
    return { at, rgba: canvas.rgba }
  })

const linear = (channel: number) => {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const hex = (color: string) => [1, 3, 5].map((at) => linear(Number.parseInt(color.slice(at, at + 2), 16)))

const dark = { kind: "gradient", zenith: "#000000", horizon: "#000000", ground: "#000000" } as const
const front: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 2.4 } }
/** A white wall `behind` units back, unlit, or nothing, seen through a thing of `material`, square on. */
const through = (mesh: string, material: Space.Material, behind: number | "nothing" = 2): Space.World => ({
  camera: front,
  light: false,
  sky: dark,
  things: [
    ...(behind === "nothing"
      ? []
      : [{ mesh: "wall", position: [0, 0, -behind] as const, color: "#FFFFFF", material: { unlit: true } }]),
    // An index of one: no glint, no bending, all of what's behind let in.
    { mesh, material: { ior: 1, roughness: 0, ...material } },
  ],
})

it.effect.skipIf(!spaceReady)("turns white light its color after its distance, and more so the deeper", () =>
  Effect.gen(function* () {
    const color = "#3C78B4"
    const expected = hex(color)
    // The slab is half a unit deep: as deep as the distance, it's the color itself.
    const once = (yield* drawn(through("slab", { volume: { absorption: { color, distance: 0.5 } } }))).at(32, 32)
    // Twice as deep, twice through.
    const twice = (yield* drawn(through("slab", { volume: { absorption: { color, distance: 0.25 } } }))).at(32, 32)
    // Two slabs in one mesh, each half a unit deep: as much as the one at a quarter.
    const pair = (yield* drawn(through("pair", { volume: { absorption: { color, distance: 0.5 } } }))).at(32, 32)
    for (const channel of [0, 1, 2]) {
      const want = expected[channel]!
      expect(Math.abs(linear(once[channel]!) - want)).toBeLessThan(0.01)
      expect(Math.abs(linear(twice[channel]!) - want * want)).toBeLessThan(0.01)
      expect(Math.abs(linear(pair[channel]!) - want * want)).toBeLessThan(0.01)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fills an open surface down to what's solid behind it, or wholly", () =>
  Effect.gen(function* () {
    const color = "#808080"
    const want = hex(color)[0]!
    const material = { volume: { absorption: { color, distance: 1 } } }
    // A sheet with the wall one unit behind: one distance through.
    const near = (yield* drawn(through("sheet", material, 1))).at(32, 32)
    // Two units behind: twice through.
    const far = (yield* drawn(through("sheet", material, 2))).at(32, 32)
    expect(Math.abs(linear(near[0]!) - want)).toBeLessThan(0.01)
    expect(Math.abs(linear(far[0]!) - want * want)).toBeLessThan(0.01)
    // Nothing behind: no end to it, so nothing shows through, and it hides the clear background.
    const open = yield* drawn({ ...through("sheet", material, "nothing"), sky: { ...dark, shown: false } })
    const [r = 0, g = 0, b = 0, a = 0] = open.at(32, 32)
    expect(r + g + b).toBeLessThanOrEqual(1)
    expect(a).toBe(255)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("colors what's seen through it itself, not by the thing's color", () =>
  Effect.gen(function* () {
    const plain = (yield* drawn(through("slab", { volume: { absorption: { color: "#FFFFFF", distance: 1 } } }))).at(
      32,
      32,
    )
    const tinted = (yield* drawn({
      ...through("slab", { volume: { absorption: { color: "#FFFFFF", distance: 1 } } }),
      things: [through("slab", {}).things[0]!, { mesh: "slab", color: "#FF0000", material: { ior: 1, volume: {} } }],
    })).at(32, 32)
    expect(plain.slice(0, 3)).toEqual([255, 255, 255])
    expect(tinted.slice(0, 3)).toEqual([255, 255, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("glows in its scatter where it's lit, deepest where it's deepest", () =>
  Effect.gen(function* () {
    const sea = (scatter: string | undefined, behind: number): Space.World => ({
      camera: front,
      light: { direction: [0, 0, 1], color: "#FFFFFF", ambient: 0 },
      sky: dark,
      things: [
        { mesh: "wall", position: [0, 0, -behind], color: "#000000", material: { unlit: true } },
        {
          mesh: "sheet",
          material: {
            ior: 1.33,
            roughness: 1,
            volume: {
              absorption: { color: "#2E8C8A", distance: 1 },
              ...(scatter === undefined ? {} : { scattering: { tint: scatter, distance: 7 } }),
            },
          },
        },
      ],
    })
    const bright = (pixel: ReadonlyArray<number>) => linear(pixel[0]!) + linear(pixel[1]!) + linear(pixel[2]!)
    const unlit = (yield* drawn(sea(undefined, 4))).at(32, 32)
    const shallow = (yield* drawn(sea("#5CDBFF", 0.1))).at(32, 32)
    const deep = (yield* drawn(sea("#5CDBFF", 4))).at(32, 32)
    const fogged = yield* drawn({ ...sea("#5CDBFF", 4), fog: { color: "#334455", near: 1, far: 3 } })
    expect(fogged.at(32, 32)).toEqual([51, 68, 85, 255])
    // Black behind and absorbing only: nothing to see but its glint.
    expect(bright(deep)).toBeGreaterThan(bright(unlit) + 0.02)
    expect(bright(deep)).toBeGreaterThan(bright(shallow))
    // It glows in its own colors: more green and blue than red.
    expect(deep[1]!).toBeGreaterThan(deep[0]!)
    expect(deep[2]!).toBeGreaterThan(deep[0]!)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("is darker where a ball is thick than at its rim", () =>
  Effect.gen(function* () {
    const ball = (yield* drawn(
      through("ball", { ior: 1.35, roughness: 0.1, volume: { absorption: { color: "#8A0010", distance: 0.5 } } }, 3),
    )).at
    // Its middle sees through two units of it, its rim through little.
    expect(linear(ball(32, 32)[0]!)).toBeLessThan(linear(ball(32, 6)[0]!))
    expect(ball(32, 32)[0]!).toBeGreaterThan(ball(32, 32)[1]!)
  }).pipe(Effect.provide(services)),
)

// Absorption in red with blue left clear. Dividing cancels Fresnel losses.
// The odd image size places the center sample exactly on the optical axis.
const ior = 1.35
const dyed = (distance: number) => ({ absorption: { color: "#AAAAFF", distance } })
const dye = dyed(1)
const square = (height: number) => ({ kind: "orthographic", height }) as const
const lenses = [square(2.4), square(1), { kind: "perspective", fov: 30 }, { kind: "perspective", fov: 12 }] as const
const absorbed = ([red = 0, , blue = 0]: ReadonlyArray<number>) =>
  Math.log(linear(red) / linear(blue)) / Math.log(linear(170))
const measured = Effect.fnUntraced(function* (
  thing: Space.Thing,
  behind = 3,
  projection: Space.Camera["projection"] = square(2.4),
) {
  const shot = through("slab", {}, behind)
  const { at } = yield* drawn({
    ...shot,
    camera: { ...front, projection },
    antialias: false,
    things: [shot.things[0]!, { material: { ior, roughness: 0, volume: dye }, ...thing }],
  })
  return absorbed(at(32, 32))
})

it.effect.skipIf(!spaceReady)("measures the refracted chord of a unit sphere, including exits outside the view", () =>
  Effect.gen(function* () {
    for (const angle of [0, 30, 45, 60, 70]) {
      const offset = Math.sin((angle * Math.PI) / 180)
      const chord = 2 * Math.sqrt(1 - (offset / ior) ** 2)
      // Crop the 60 degree shot to put the exit outside the image.
      const length = yield* measured({ mesh: "ball", position: [-offset, 0, 0] }, 3, square(angle === 60 ? 0.6 : 2.4))
      expect(Math.abs(length - chord)).toBeLessThan(0.03)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("samples the picture at the refracted exit of a sphere", () =>
  Effect.gen(function* () {
    const angle = Math.PI / 3
    const bent = Math.asin(Math.sin(angle) / ior)
    const x = -2 * Math.cos(bent) * Math.sin(angle - bent)
    // A narrow green stripe behind the exit. The entry and the old slab estimate see white.
    const shot = through("ball", {})
    const image = yield* drawn({
      ...shot,
      things: [
        shot.things[0]!,
        { mesh: "blocker", position: [x, 0, -1.5], material: { unlit: true }, color: "#00ff00" },
        { mesh: "ball", position: [-Math.sin(angle), 0, 0], material: { ior, roughness: 0, volume: {} } },
      ],
    })
    const [red = 255, green = 0, blue = 255] = image.at(32, 32)
    expect(red + blue).toBe(0)
    expect(green).toBeGreaterThan(235)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("intersects parallel and sloped far faces and stops at an opaque bed", () =>
  Effect.gen(function* () {
    for (const angle of [0, 30, 60]) {
      const sin = Math.sin((angle * Math.PI) / 180) / ior
      const cos = Math.sqrt(1 - sin ** 2)
      for (const slope of [0, 0.3]) {
        // The front is z=0 and the back is z=-0.5 + slope*x in local coordinates.
        const length = yield* measured({ mesh: slope === 0 ? "parallel" : "wedge", rotation: [0, angle, 0] })
        expect(Math.abs(length - 0.5 / (cos + slope * sin))).toBeLessThan(0.02)
      }
      const depth = yield* measured({ mesh: "parallel", rotation: [0, angle, 0] }, 0.2)
      const tilt = (angle * Math.PI) / 180 - Math.asin(sin)
      expect(Math.abs(depth - 0.2 / Math.cos(tilt))).toBeLessThan(0.02)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the entry on double-sided shells in either triangle order", () =>
  Effect.gen(function* () {
    const material = { volume: dyed(0.5), doubleSided: true }
    for (const antialias of [false, true]) {
      const reference = yield* drawn({ ...through("slab", { volume: material.volume }), antialias })
      for (const mesh of ["slab", "reordered"]) {
        const image = yield* drawn({ ...through(mesh, material), antialias })
        expect(image.at(32, 32)).toEqual([170, 170, 255, 255])
        for (const x of [8, 16, 32, 45, 55]) expect(image.at(x, 21)).toEqual(reference.at(x, 21))
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps foreground color out of a refracted ray and handles mirrored scale", () =>
  Effect.gen(function* () {
    const shot = through("parallel", {})
    const pane: Space.Thing = { mesh: "parallel", rotation: [0, 60, 0], material: { ior, roughness: 0, volume: dye } }
    const blocker: Space.Thing = {
      mesh: "blocker",
      position: [-0.21, 0, 0.8],
      material: { unlit: true },
      color: "#00FF00",
    }
    const clear = yield* drawn({ ...shot, things: [shot.things[0]!, pane] })
    const blocked = yield* drawn({ ...shot, things: [shot.things[0]!, blocker, pane] })
    expect(blocked.at(26, 32)).toEqual([0, 255, 0, 255])
    expect(blocked.at(32, 32)).toEqual(clear.at(32, 32))
    const length = yield* measured({ mesh: "slab", scale: [-1, 1, 3] })
    expect(Math.abs(length - 1.5)).toBeLessThan(0.02)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws an opaque glTF's volume only once a film lets light through it", () =>
  Effect.gen(function* () {
    const card = (filled: boolean) =>
      model((document) => {
        const material = document
          .createMaterial("Card")
          .setMetallicFactor(0)
          .setExtension(
            "KHR_materials_transmission",
            document.createExtension(KHRMaterialsTransmission).createTransmission(),
          )
        if (!filled) return [material]
        const volume = document.createExtension(KHRMaterialsVolume).createVolume()
        volume.setThicknessFactor(0.5).setAttenuationColor([0.5, 0.25, 1]).setAttenuationDistance(2)
        return [material.setExtension("KHR_materials_volume", volume)]
      })
    const filled = yield* card(true)
    const source = spaceSource("Imported volume", {
      meshes: { ...meshes, slab: filled, pair: Space.combine([{ mesh: filled }]), sheet: yield* card(false) },
    })
    const light = { direction: [0, 0, 1], ambient: 0.2 } as const
    const opaque = (mesh: string) => drawn({ ...through(mesh, {}), light }, source)
    const plain = (yield* opaque("sheet")).at(32, 32)
    expect((yield* opaque("slab")).at(32, 32)).toEqual(plain)
    expect((yield* opaque("pair")).at(32, 32)).toEqual(plain)
    // The wall is two units behind, the file's distance: white turns the file's color.
    for (const mesh of ["slab", "pair"]) {
      const seen = (yield* drawn(through(mesh, { transmission: 1 }), source)).at(32, 32)
      for (const [channel, want] of [0.5, 0.25, 1].entries()) {
        expect(Math.abs(linear(seen[channel]!) - want)).toBeLessThan(0.01)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "keeps linear glTF attenuation across long paths and treats zero thickness texels as thin walls",
  () =>
    Effect.gen(function* () {
      const sheet = yield* model((document) => {
        const texture = document.createTexture().setImage(lights).setMimeType("image/png")
        const fill = document
          .createExtension(KHRMaterialsVolume)
          .createVolume()
          .setThicknessFactor(1)
          .setThicknessTexture(texture)
          .setAttenuationColor([0.996, 1, 1])
          .setAttenuationDistance(0.008)
        const glass = document.createExtension(KHRMaterialsTransmission).createTransmission().setTransmissionFactor(1)
        return [
          document
            .createMaterial("Tint")
            .setMetallicFactor(0)
            .setExtension("KHR_materials_volume", fill)
            .setExtension("KHR_materials_transmission", glass),
        ]
      })
      const source = spaceSource("Thin walls", { meshes: { ...meshes, sheet, pair: Space.combine([{ mesh: sheet }]) } })
      for (const mesh of ["sheet", "pair"]) {
        const { at } = yield* drawn(through(mesh, {}), source)
        const [red = 0] = at(18, 32)
        expect(linear(red)).toBeCloseTo(0.996 ** 250, 2)
        expect(at(46, 32)).toEqual([255, 255, 255, 255])
        const white = yield* drawn(through(mesh, { volume: { absorption: { color: "#FFFFFF", distance: 1 } } }), source)
        expect(white.at(18, 32)).toEqual([255, 255, 255, 255])
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("finds the bed in the last visible part of a refracted ray", () =>
  Effect.gen(function* () {
    const angle = Math.PI / 3
    const tilt = angle - Math.asin(Math.sin(angle) / ior)
    const path = 1.06
    const depth = path * Math.cos(tilt)
    const height = 2 * 1.14 * Math.sin(tilt)
    const length = yield* measured({ mesh: "sheet", rotation: [0, 60, 0] }, depth, square(height))
    expect(Math.abs(length - path)).toBeLessThan(0.02)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("counts what the light crosses outside the picture, in both projections", () =>
  Effect.gen(function* () {
    const angle = 25
    const cosine = Math.sqrt(1 - (Math.sin((angle * Math.PI) / 180) / ior) ** 2)
    // The bent ray leaves the closest shots before the first slab ends.
    for (const projection of [
      ...[2.4, 0.3, 0.04].map(square),
      ...[30, 3, 0.5].map((fov) => ({ kind: "perspective", fov }) as const),
    ]) {
      const length = yield* measured({ mesh: "pair", rotation: [0, angle, 0] }, 3, projection)
      expect(Math.abs(length - 1 / cosine)).toBeLessThan(0.02)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fills what's in view whatever the near plane leaves out", () =>
  Effect.gen(function* () {
    const once = [170, 170, 255, 255]
    // The near plane is at z = 3: a second slab wholly before it, then one it cuts through.
    for (const z of [4, 3]) {
      const pair = Space.combine([{ mesh: slab }, { mesh: slab, position: [0, 0, z] }])
      const source = spaceSource("Near plane", { meshes: { ...meshes, pair } })
      for (const lens of lenses) {
        const shot = through("pair", { volume: dyed(0.5) })
        const seen = (near: number) =>
          Effect.map(drawn({ ...shot, camera: { ...front, projection: { ...lens, near } } }, source), ({ at }) =>
            at(32, 32),
          )
        const cut = yield* seen(2)
        expect(cut).toEqual(once)
        // With both in view, the light crosses both.
        const whole = yield* seen(0.1)
        expect(Math.abs(absorbed(whole) - 2)).toBeLessThan(0.02)
      }
    }
  }).pipe(Effect.provide(services)),
)

// Where the view bent into a sheet turned 60 degrees lands `pixels` to the left of the middle one.
const tilt = Math.PI / 3 - Math.asin(Math.sin(Math.PI / 3) / ior)
const landing = (projection: Space.Camera["projection"], pixels: number, side = size) => {
  if (projection.kind === "orthographic") {
    const pixel = projection.height / side
    return { x: -pixels * pixel, z: (-pixels * pixel) / Math.tan(tilt), pixel }
  }
  const wide = (2 * Math.tan((projection.fov * Math.PI) / 360)) / side
  const x = (-5 * pixels * wide) / (1 - (pixels * wide) / Math.tan(tilt))
  const z = x / Math.tan(tilt)
  return { x, z, pixel: wide * (5 - z) }
}
const water: Space.Thing = { mesh: "sheet", rotation: [0, 60, 0], material: { ior, roughness: 0, volume: {} } }

it.effect.skipIf(!spaceReady)("reads the color of what the view lands on, not of what's beside it", () =>
  Effect.gen(function* () {
    for (const projection of lenses) {
      // A stripe under a pixel wide on a white wall, up to the picture's last pixel.
      for (const pixels of [3, 12, 31, 32]) {
        for (const antialias of [false, true]) {
          const { x, z, pixel } = landing(projection, pixels)
          const shot = through("sheet", {}, 30)
          const image = yield* drawn({
            ...shot,
            camera: { ...front, projection },
            antialias,
            things: [
              { ...shot.things[0]!, scale: 4 },
              {
                mesh: "blocker",
                position: [x, 0, z],
                scale: [(0.97 * pixel) / 0.24, 1, 1],
                color: "#00FF00",
                material: { unlit: true },
              },
              water,
            ],
          })
          const [red = 255, green = 0, blue = 255] = image.at(32, 32)
          expect(red + blue).toBeLessThan(10)
          expect(green).toBeGreaterThan(235)
        }
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("meets a stripe a pixel wide however far across the picture it lands", () =>
  Effect.gen(function* () {
    // Odd sides, so some texels of the depths' levels stand for three pixels, and offsets round
    // powers of two, up to the picture's first and last pixels.
    const [long, short] = [513, 17]
    const offsets = [15, 33, 65, 66, 67, 68, 96, 127, 128, 129, 130, 194, 195, 196, 197, 254, 255, 256]
    const lost: Array<string> = []
    for (const kind of ["orthographic", "perspective"] as const) {
      for (const antialias of [false, true]) {
        for (const way of ["left", "right", "up", "down"] as const) {
          if (antialias && (way === "right" || way === "down")) continue
          const sideways = way === "left" || way === "right"
          const [width, height] = sideways ? [long, short] : [short, long]
          // Pixels of one size in the world whichever way the picture is long.
          const projection =
            kind === "orthographic"
              ? square((2.4 * height) / long)
              : ({ kind, fov: (360 / Math.PI) * Math.atan((0.27 * height) / long) } as const)
          for (const pixels of offsets) {
            const { x, z, pixel } = landing(projection, pixels, height)
            const across = way === "left" || way === "down" ? x : -x
            const turn = way === "left" || way === "up" ? 60 : -60
            const shot = through("sheet", {}, 30)
            const stripe: Space.Thing = {
              mesh: "blocker",
              position: sideways ? [across, 0, z] : [0, across, z],
              scale: sideways ? [(0.97 * pixel) / 0.24, 1, 1] : [1, 0.97 * pixel, 1],
              color: "#00FF00",
              material: { unlit: true },
            }
            const things = [
              { ...shot.things[0]!, scale: 4 },
              stripe,
              { ...water, rotation: sideways ? ([0, turn, 0] as const) : ([turn, 0, 0] as const) },
            ]
            const camera = { ...front, projection }
            const { at } = yield* drawn({ ...shot, camera, antialias, things }, World, width, height)
            const [red = 255, green = 0, blue = 255] = at((width - 1) / 2, (height - 1) / 2)
            if (red + blue >= 10 || green <= 235) lost.push(`${kind} ${antialias ? "smooth" : "hard"} ${way} ${pixels}`)
          }
        }
      }
    }
    expect(lost).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows an open sea the same with nothing solid as with something out of its way", () =>
  Effect.gen(function* () {
    const material = { ior, roughness: 0, volume: { ...dye, scattering: { distance: 4 } } }
    // A card nearer than the water, in a corner: the search runs, and passes over all it finds.
    const card: Space.Thing = { mesh: "blocker", position: [-0.9, 0.7, 2], scale: [1, 0.2, 1], color: "#FF0000" }
    for (const projection of [square(2.4), { kind: "perspective", fov: 27 } as const]) {
      for (const antialias of [false, true]) {
        const sea = (things: ReadonlyArray<Space.Thing>) =>
          drawn(
            {
              camera: { ...front, projection },
              light: { direction: [0, 0, 1], ambient: 0.3 },
              sky: dark,
              antialias,
              things: [...things, { ...water, material }],
            },
            World,
            129,
            97,
          )
        const [empty, beside] = [yield* sea([]), yield* sea([card])]
        expect(empty.at(64, 48)[0]).toBeGreaterThan(20)
        for (const y of [48, 70, 96]) {
          for (const x of [40, 64, 100, 128]) expect(beside.at(x, y)).toEqual(empty.at(x, y))
        }
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("searches the depths of the picture it draws, not of the one before", () =>
  Effect.gen(function* () {
    // Shots of one size share their textures. Their solid things are elsewhere in each.
    const { x, z } = landing(square(2.4), 60, 133)
    const wall: Space.Thing = { mesh: "wall", position: [0, 0, -30], color: "#FFFFFF", material: { unlit: true } }
    const shot = (...things: ReadonlyArray<Space.Thing>) =>
      Effect.map(
        drawn(
          { ...through("sheet", {}), things: [...things, { ...water, material: { ...water.material, volume: dye } }] },
          World,
          177,
          133,
        ),
        ({ rgba }) => Buffer.from(rgba),
      )
    const card = (across: number): Space.Thing => ({
      mesh: "blocker",
      position: [across, 0, z],
      color: "#00FF00",
      material: { unlit: true },
    })
    const shots = [shot(wall, card(x)), shot(wall, card(x + 0.3)), shot(), shot(card(x))]
    // Each drawn twice in a row, then one after another.
    const settled = yield* Effect.forEach(shots, (one) => Effect.andThen(one, one))
    const inTurn = yield* Effect.forEach(shots, (one) => one)
    for (const [i, image] of inTurn.entries()) {
      expect(image.equals(settled[i]!)).toBe(true)
      expect(image.equals(settled[(i + 1) % shots.length]!)).toBe(false)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reads past an edge antialiasing blended, and right at one it didn't", () =>
  Effect.gen(function* () {
    for (const projection of lenses) {
      const { x, z, pixel } = landing(projection, 12)
      // A card whose right edge covers three quarters of the pixel the view comes in by, just
      // before the card's face. Its first pixel is `edge`, the rest green.
      const card = (edge: string, antialias: boolean) => {
        const strip = (color: string, start: number, end: number): Space.Thing => ({
          mesh: "blocker",
          position: [x + (0.25 - (start + end) / 2) * pixel, 0, z + 0.5 * pixel],
          scale: [((end - start) * pixel) / 0.24, 1, 1],
          color,
          material: { unlit: true },
        })
        const far: Space.Thing = {
          mesh: "wall",
          position: [0, 0, -30],
          scale: 4,
          color: "#FFFFFF",
          material: { unlit: true },
        }
        return drawn({
          ...through("sheet", {}),
          camera: { ...front, projection },
          antialias,
          things: [far, strip(edge, 0, 1), strip("#00FF00", 1, 12), water],
        })
      }
      const [red = 255, green = 0, blue = 255] = (yield* card("#00FF00", true)).at(32, 32)
      expect([red, blue]).toEqual([0, 0])
      expect(green).toBeGreaterThan(235)
      const hard = (yield* card("#FF0000", false)).at(32, 32)
      expect(hard[0]).toBeGreaterThan(235)
      expect(hard.slice(1, 3)).toEqual([0, 0])
    }
  }).pipe(Effect.provide(services)),
)

// Water 0.3 deep over a bed, seen from `angle` degrees above it: how far the light goes through
// it at each row down the middle of the picture, and how far it should.
const pool = Effect.fnUntraced(function* (
  angle: number,
  projection: Space.Camera["projection"],
  within: ReadonlyArray<Space.Thing> = [],
  [width, height]: readonly [number, number] = [size, size],
) {
  const lift = (angle * Math.PI) / 180
  const flat = (y: number, more: Omit<Space.Thing, "mesh">): Space.Thing => ({
    mesh: "wall",
    position: [0, y, 0],
    rotation: [-90, 0, 0],
    scale: 4,
    ...more,
  })
  const { at } = yield* drawn(
    {
      ...through("sheet", {}, "nothing"),
      camera: { position: [0, 4 * Math.sin(lift), 4 * Math.cos(lift)], projection },
      antialias: false,
      things: [
        flat(-0.3, { color: "#FFFFFF", material: { unlit: true } }),
        ...within,
        flat(0, { material: { ior, roughness: 0, volume: dye } }),
      ],
    },
    World,
    width,
    height,
  )
  const up = projection.kind === "orthographic" ? 0 : Math.tan((projection.fov * Math.PI) / 360)
  return Array.from({ length: height - 2 }, (_, i) => {
    const y = i + 1
    const down = lift - Math.atan(up * (1 - (2 * y + 1) / height))
    return { length: absorbed(at((width - 1) / 2, y)), path: 0.3 / Math.sqrt(1 - (Math.cos(down) / ior) ** 2) }
  })
})
const slants = [
  [30, { kind: "perspective", fov: 40 }],
  [12, { kind: "perspective", fov: 14 }],
  [30, square(2)],
  [12, square(1)],
] as const

it.effect.skipIf(!spaceReady)("measures down to a bed seen at a slant, past the picture's edge as well", () =>
  Effect.gen(function* () {
    // At the lowest rows the bent view leaves the picture before it gets to the bed.
    for (const [angle, projection] of slants) {
      for (const { length, path } of yield* pool(angle, projection)) expect(Math.abs(length - path)).toBeLessThan(0.02)
    }
    // Large enough for the view to go past hundreds of pixels on its way down.
    for (const [angle, projection] of slants) {
      for (const { length, path } of yield* pool(angle, projection, [], [17, 513])) {
        expect(Math.abs(length - path)).toBeLessThan(0.02)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the bed's depth where something in the water hides it from the bent view", () =>
  Effect.gen(function* () {
    const card: Space.Thing = {
      mesh: "blocker",
      position: [0, -0.2, 0],
      scale: [1, 0.15, 1],
      color: "#FFFFFF",
      material: { unlit: true },
    }
    for (const [angle, projection] of slants) {
      const rows = yield* pool(angle, projection, [card])
      // The card stops some of the views short. No other goes on without end.
      expect(rows.some(({ length, path }) => length < path - 0.03)).toBe(true)
      for (const { length, path } of rows) expect(length).toBeLessThan(path + 0.02)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("resolves both short and long scattering distances in open water", () =>
  Effect.gen(function* () {
    const sea = through(
      "sheet",
      {
        ior: 1.33,
        roughness: 1,
        volume: { absorption: { color: "#5050FE", distance: 1 }, scattering: { distance: 0.25 } },
      },
      "nothing",
    )
    const { at } = yield* drawn({ ...sea, light: { direction: [0, 0, 1], color: "#FFFFFF", ambient: 0 } })
    const red = Array.from({ length: 41 }, (_, i) => at(12 + i, 32)[0] ?? 0)
    expect(Math.max(...red) - Math.min(...red)).toBeLessThan(10)
    expect(Math.min(...red)).toBeGreaterThan(80)
  }).pipe(Effect.provide(services)),
)

const h = Space.tags
const prepare = (scene: Space.Picture) => {
  const Shot = Video.view({ name: "Volume", view: (v) => v.space(scene) })
  return Film.prepare(
    Film.make({
      video: { width: 64, height: 64, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}

it.effect.skipIf(!spaceReady)("traces the vertices displaced by a film shader", () =>
  Effect.gen(function* () {
    const a = Space.input.picture("a", { read: "data" })
    const b = Space.input.picture("b", { read: "data" })
    const c = Space.input.picture("c", { read: "data" })
    const d = Space.input.picture("d", { read: "data" })
    const white = { width: 1, height: 1, rgba: new Uint8Array([255, 255, 255, 255]) }
    const stretch = Space.shader("Stretch", {
      vertex: { maxDisplacement: () => 0.25, wgsl: Space.wgsl`vertex.position.z *= 1.0 + ${a.sample}(vertex.uv).r;` },
      surface: Space.wgsl`surface.color = (${b.sample}(input.uv) + ${c.sample}(input.uv) + ${d.sample}(input.uv)).rgb / 3.0;`,
    }).with({ a: white, b: white, c: white, d: white })
    // Both layouts must fit four authored textures even on a sixteen-slot device.
    const pane = h.mesh(slab).scale([0.5, 1, 1]).material({ transmission: 1, ior: 1, roughness: 0 }).material(stretch)
    const film = yield* prepare(
      h.world
        .camera(front)
        .environment({ light: false, sky: dark })
        .children(
          h.plane.geometry({ width: 4, height: 4 }).position([0, 0, -2]).material({ unlit: true, color: "white" }),
          pane.position([-0.5, 0, 0]),
          pane.position([0.5, 0, 0]).material({ volume: dye }),
        ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(20, 32)).toEqual([255, 255, 255])
    expect(image.at(44, 32)).toEqual([170, 170, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("inspects a volume as its setters merge it, and whether light reaches it", () =>
  Effect.gen(function* () {
    const blood = h.sphere.material({ volume: { absorption: { color: "#5A0008", distance: 0.002 } } })
    const cloudy = blood.material({ volume: { scattering: { distance: 0.5, tint: "#FF0000", forward: 0.3 } } })
    const film = yield* prepare(
      h.world.camera(front).children(
        // Each part over the one before: its scattering, and then only how often it scatters.
        cloudy.material({ volume: { scattering: { distance: 0.25 } } }),
        // A field given as undefined takes back what came before, and so does a whole part.
        cloudy.material({
          volume: { absorption: undefined, scattering: { distance: 2, tint: undefined, forward: undefined } },
        }),
        h.sphere.material({ volume: { absorption: { color: "white", distance: 3 } } }),
        h.sphere.material({ volume: {} }),
        h.box.material({ transmission: 0, volume: { absorption: { color: "#336699", distance: 1 } } }),
      ),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const optics = layout.flatMap((n) => n.optics ?? [])
    const taken = (color: string, distance: number) => hex(color).map((c) => -Math.log(c === 0 ? 1e-4 : c) / distance)
    expect(optics.map(({ transmission, effectiveVolume }) => [transmission, effectiveVolume])).toEqual([
      [1, true],
      [1, true],
      [1, true],
      [1, true],
      [0, false],
    ])
    expect(optics.map(({ volume }) => volume)).toEqual([
      {
        absorption: { color: "#5A0008", distance: 0.002, coefficients: taken("#5A0008", 0.002) },
        scattering: { tint: "#FF0000", distance: 0.25, forward: 0.3, coefficients: [4, 0, 0] },
      },
      { scattering: { tint: "#FFFFFF", distance: 2, forward: 0, coefficients: [0.5, 0.5, 0.5] } },
      { absorption: { color: "#FFFFFF", distance: 3, coefficients: [0, 0, 0] } },
      {},
      { absorption: { color: "#336699", distance: 1, coefficients: taken("#336699", 1) } },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("goes over a model's volume: what's left out stays, false turns it off and undefined restores it", () =>
  Effect.gen(function* () {
    const own = {
      absorption: { color: "#336699", distance: 2 },
      scattering: { tint: "#FF0000", distance: 4, forward: 0.5 },
    }
    const model = h.mesh({
      ...slab,
      surfaces: [{ name: "Glass", triangles: slab.triangles.length / 3, material: { volume: own } }],
    })
    const absorption = { color: "#FFFFFF", distance: 1 }
    const over = { volume: { absorption, scattering: { tint: "#00FF00", distance: 1 } } } as const
    const back = { volume: { absorption: undefined, scattering: undefined } }
    const off = { volume: { absorption: false, scattering: false } } as const
    const quiet = { volume: { scattering: false } } as const
    const again = { volume: { scattering: { distance: 3 } } }
    const plain = { tint: "#FFFFFF", distance: 3, forward: 0 }
    // Each by the thing's material and by the surface's name, then what it comes to.
    const cases = [
      [model.material({}), model.materials({ Glass: {} }), own],
      [
        model.material({ volume: { scattering: { distance: 2 } } }),
        model.materials({ Glass: { volume: { scattering: { distance: 2 } } } }),
        { ...own, scattering: { ...own.scattering, distance: 2 } },
      ],
      [
        model.material({ volume: { absorption } }),
        model.materials({ Glass: { volume: { absorption } } }),
        { ...own, absorption },
      ],
      // Taking back part of an edit, or all of it, gives the model's again.
      [model.material(over).material(back), model.materials({ Glass: over }).materials({ Glass: back }), own],
      [
        model.material(over).material({ volume: undefined }),
        model.materials({ Glass: over }).materials({ Glass: { volume: undefined } }),
        own,
      ],
      // Off, one at a time and both.
      [
        model.material({ volume: { absorption: false } }),
        model.materials({ Glass: { volume: { absorption: false } } }),
        { ...own, absorption: false },
      ],
      [model.material(quiet), model.materials({ Glass: quiet }), { ...own, scattering: false }],
      [model.material(off), model.materials({ Glass: off }), { absorption: false, scattering: false }],
      // An edit of the other part leaves it off, and one taken back lets the model's show.
      [
        model.material(quiet).material({ volume: { absorption } }),
        model.materials({ Glass: quiet }).materials({ Glass: { volume: { absorption } } }),
        { absorption, scattering: false },
      ],
      [model.material(off).material(back), model.materials({ Glass: off }).materials({ Glass: back }), own],
      // On again it says all of itself: neither the edit before nor the model's shows through.
      [
        model.material(over).material(quiet).material(again),
        model.materials({ Glass: over }).materials({ Glass: quiet }).materials({ Glass: again }),
        { absorption, scattering: plain },
      ],
      // The same across the thing's material and the surface's name.
      [
        model.material(quiet).materials({ Glass: again }),
        model.material(off).materials({ Glass: { volume: { ...again.volume, absorption: own.absorption } } }),
        { ...own, scattering: plain },
      ],
      // Its tint taken back is the model's again.
      [
        model
          .material(quiet)
          .material(again)
          .material({ volume: { scattering: { distance: 3, tint: undefined } } }),
        model
          .materials({ Glass: quiet })
          .materials({ Glass: again })
          .materials({ Glass: { volume: { scattering: { distance: 3, tint: undefined } } } }),
        { ...own, scattering: { ...plain, tint: own.scattering.tint } },
      ],
    ] as const
    const film = yield* prepare(h.world.camera(front).children(...cases.flatMap(([all, named]) => [all, named])))
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const optics = layout.flatMap((n) => n.optics ?? [])
    expect(optics).toHaveLength(cases.length * 2)
    for (const [i, [, , wanted]] of cases.entries()) {
      for (const { volume, transmission, effectiveVolume } of optics.slice(i * 2, i * 2 + 2)) {
        expect(volume).toMatchObject(wanted)
        // Off or on, it's a volume that light passes into.
        expect([transmission, effectiveVolume]).toEqual([1, true])
      }
    }
    expect(optics[4]?.volume).toMatchObject({ absorption: { coefficients: [0, 0, 0] } })
  }).pipe(Effect.provide(services)),
)

it.effect("turns a part off, on and back as a view's time does, whatever frame is asked first", () =>
  Effect.gen(function* () {
    const own = { absorption: { color: "#336699", distance: 2 }, scattering: { tint: "#FF0000", distance: 4 } }
    const model = h.mesh({
      ...slab,
      surfaces: [{ name: "Glass", triangles: slab.triangles.length / 3, material: { volume: own } }],
    })
    const scatteringAt = (age: number) =>
      age < 0.25 ? undefined : age < 0.5 ? false : { distance: 1 + age, tint: age < 0.75 ? "#00FF00" : "#0000FF" }
    const Shot = Video.view({
      name: "Clearing",
      reads: { time: Video.Time },
      view: (v) =>
        v.space(
          h.world.camera(front).children(model.material({ volume: { scattering: scatteringAt(v.reads.time.age) } })),
        ),
    })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 64, height: 64, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    for (const [frame, wanted] of [
      [18, { tint: "#0000FF", distance: 1.75, coefficients: [0, 0, 1 / 1.75] }],
      [6, false],
      [12, { tint: "#00FF00", distance: 1.5, coefficients: [0, 1 / 1.5, 0] }],
      [0, { tint: "#FF0000", distance: 4, coefficients: [0.25, 0, 0] }],
    ] as const) {
      const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(frame))
      const [optics] = layout.flatMap((n) => n.optics ?? [])
      expect(optics?.volume).toMatchObject({ absorption: own.absorption, scattering: wanted })
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a part that's off as one never said, still bending the view", () =>
  Effect.gen(function* () {
    const absorption = { color: "#3C78B4", distance: 0.7 }
    const scattering = { tint: "#FF9040", distance: 0.6, forward: 0.4 }
    const filled = (volume: Space.Material["volume"]) => ({
      ...slab,
      surfaces: [{ name: "Glass", triangles: slab.triangles.length / 3, ...(volume && { material: { volume } }) }],
    })
    const source = spaceSource("Off", {
      meshes: { ...meshes, slab: filled({ absorption, scattering }), sheet: filled(undefined) },
    })
    // Turned on its side with an edge behind it, so that how the view bends shows.
    const seen = (mesh: string, given: Omit<Space.Thing, "mesh">) =>
      Effect.map(
        drawn(
          {
            ...through("ball", {}),
            light: { direction: [0.3, 0.2, 1], ambient: 0.4, shadow: false },
            things: [
              { mesh: "wall", position: [0, 0, -2], color: "#FFFFFF", material: { unlit: true } },
              { mesh: "blocker", position: [-0.5, 0, -1.9], color: "#20C040", material: { unlit: true } },
              { mesh, rotation: [0, 50, 0], ...given },
            ],
          },
          source,
        ),
        ({ rgba }) => rgba,
      )
    const base = { ior: 1.5, roughness: 0 }
    const alike = [
      [{ absorption: false }, { scattering }],
      [{ scattering: false }, { absorption }],
      [{ absorption: false, scattering: false }, {}],
      // On again over a `false`, it takes nothing from the model's.
      [{ scattering: { distance: 0.6 } }, { absorption, scattering: { distance: 0.6 } }],
    ] as const
    const images: Array<Uint8Array> = []
    for (const [i, [off, never]] of alike.entries()) {
      const wanted = yield* seen("sheet", { material: { ...base, volume: never } })
      const under = i === 3 ? { volume: { scattering: false } as const } : {}
      const named = { ...base, volume: off }
      expect(yield* seen("slab", { material: { ...base, ...under }, materials: { Glass: named } })).toEqual(wanted)
      if (i < 3) expect(yield* seen("slab", { material: named })).toEqual(wanted)
      images.push(wanted)
    }
    // What's off made a difference, and the clear one isn't the view without it.
    const straight = yield* seen("sheet", { material: { ...base, transmission: 1 } })
    const own = yield* seen("slab", { material: base })
    for (const image of images) expect(image).not.toEqual(own)
    expect(images[2]).not.toEqual(straight)
  }).pipe(Effect.provide(services)),
)

it.effect("tells a transmission a picture varies from the number its material says", () =>
  Effect.gen(function* () {
    const surfaces = [
      { triangles: slab.triangles.length / 3, material: { transmission: 0.4, volume: dye }, transmissionMap: lights },
    ]
    const model = h.mesh({ ...slab, surfaces })
    const film = yield* prepare(h.world.camera(front).children(model, model.material({ transmission: 0.4 })))
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const [mapped, said] = layout.flatMap((n) => n.optics ?? [])
    expect(mapped).toMatchObject({
      transmission: 0.4,
      effectiveTransmission: "per pixel",
      transmissionVariesBy: ["transmissionMap"],
      effectiveVolume: true,
    })
    // The thing's own number is that all over: the picture goes unread.
    expect(said).toMatchObject({ transmission: 0.4, effectiveTransmission: 0.4 })
    expect(said).not.toHaveProperty("transmissionVariesBy")
  }).pipe(Effect.provide(services)),
)

// With the lamp square on and isotropic scattering, the beam and its diffuse share
// together give the incident light. Absorption acts on both legs, scattering out of
// the view on the return leg only.
const lamp = 0.5
const sunlight = { color: `color(srgb-linear ${lamp} ${lamp} ${lamp})`, ambient: 0, shadow: false } as const
const glow = (absorbed: number, scattered: number, span: number) => {
  const rate = 2 * absorbed + scattered
  return rate === 0 ? 0 : (lamp * scattered * (1 - Math.exp(-rate * span))) / rate
}
const lit = (mesh: string, volume: Space.Material["volume"], wall: "black" | "white" = "black"): Space.World => {
  const shot = through(mesh, { roughness: 1, ...(volume === undefined ? {} : { volume }) })
  const [behind, thing] = shot.things
  return { ...shot, light: { ...sunlight, direction: [0, 0, 1] }, things: [{ ...behind!, color: wall }, thing!] }
}
/** The color of its middle in linear light. */
const middle = (shot: Space.World) =>
  Effect.map(drawn(shot), ({ at }) => {
    const pixel = at(32, 32)
    expect(pixel[3]).toBe(255)
    return pixel.slice(0, 3).map(linear)
  })
const close = (seen: ReadonlyArray<number>, wanted: ReadonlyArray<number>, within = 0.012) => {
  for (const [channel, want] of wanted.entries()) expect(Math.abs((seen[channel] ?? -1) - want)).toBeLessThan(within)
}

it.effect.skipIf(!spaceReady)("preserves uniform light through a nonabsorbing volume at every angle", () =>
  Effect.gen(function* () {
    const gray = "#AAAAAA"
    const wall: Space.Thing = { mesh: "wall", position: [0, 0, -3], color: gray, material: { unlit: true } }
    const room = (things: ReadonlyArray<Space.Thing>, sun = "black"): Space.World => ({
      camera: front,
      light: { direction: [0, 0, 1], ambient: 1, color: sun, shadow: false },
      sky: { kind: "gradient", zenith: gray, horizon: gray, ground: gray },
      things: [wall, ...things],
    })
    const reference = (yield* drawn(room([]))).at(32, 32)
    expect(reference).toEqual([170, 170, 170, 255])
    const check = (world: Space.World) =>
      Effect.gen(function* () {
        const { at } = yield* drawn(world)
        // Include the sphere's rim. Changing the local tangent used to change the gain.
        for (const x of [32, 16, 8, 6]) expect(at(x, 32)).toEqual(reference)
      })
    for (const shape of [
      { mesh: "slab" },
      { mesh: "slab", rotation: [0, 60, 0] },
      { mesh: "ball" },
    ] satisfies ReadonlyArray<Space.Thing>) {
      const pane = (volume: NonNullable<Space.Material["volume"]>) => ({
        ...shape,
        material: { ior: 1, roughness: 1, volume },
      })
      yield* check(room([pane({})]))
      yield* check(room([pane({ scattering: { distance: 0.5 } })], "white"))
      for (const distance of [5, 1, 0.5, 0.05, 0.001]) {
        for (const forward of [0, 0.6, 0.9]) {
          yield* check(room([pane({ scattering: { distance, forward } })]))
        }
      }
      yield* check(room([pane({ scattering: { distance: 0.1, tint: "#FF4000" } })]))
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("redistributes a beam only as it loses direction", () =>
  Effect.gen(function* () {
    // Black wall and sky. In a thin layer the single scattering phase dominates.
    // As the path grows the diffuse share rises, but at normal incidence the sum
    // cannot exceed the isotropic response when looking back toward the source.
    for (const distance of [5, 0.5, 0.05]) {
      const isotropic = glow(0, 1 / distance, 0.5)
      // A beam at 60 degrees delivers half the flux through the entry plane,
      // less the glancing reflection at that angle.
      const oblique = yield* middle({
        ...lit("slab", { scattering: { distance } }),
        light: { ...sunlight, direction: [Math.sqrt(3), 0, 1] },
      })
      const projected = isotropic * 0.5 * (1 - 0.5 ** 5)
      close(oblique, [projected, projected, projected])
      let previous = isotropic
      for (const forward of [0.5, 0.9]) {
        const shot = lit("slab", { scattering: { distance, forward } })
        const [red = 0] = yield* middle(shot)
        expect(red).toBeLessThan(previous)
        const phase = (1 - forward) / (1 + forward) ** 2
        expect(red).toBeGreaterThan(isotropic * phase)
        previous = red
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("scatters what's behind it away by its own distance, absorbing or not", () =>
  Effect.gen(function* () {
    const color = "#3C78B4"
    // In the dark nothing glows: what's left of the white wall is what no part has dimmed.
    for (const distance of [0.25, 0.5, 2]) {
      const left = Math.exp(-0.5 / distance)
      close(yield* middle(through("slab", { volume: { scattering: { distance } } })), [left, left, left])
      // Both at once dim as one after the other, in either order.
      const both = { absorption: { color, distance: 0.5 }, scattering: { distance } }
      close(
        yield* middle(through("slab", { volume: both })),
        hex(color).map((c) => c * left),
      )
    }
    // The strongest channel goes `distance`, and the rest farther, whatever the tint's brightness.
    const orange = [1, 0.25, 0]
    for (const share of [1, 0.1]) {
      const volume = {
        scattering: { distance: 0.5, tint: `color(srgb-linear ${orange.map((c) => c * share).join(" ")})` },
      }
      close(
        yield* middle(through("slab", { volume })),
        orange.map((c) => Math.exp(-c)),
      )
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("glows as its scattering says with nothing absorbed, and less by what is", () =>
  Effect.gen(function* () {
    // From nearly clear to as cloudy as milk, each over half a unit.
    for (const distance of [0.001, 0.05, 0.5, 5, 50]) {
      const want = glow(0, 1 / distance, 0.5)
      close(yield* middle(lit("slab", { scattering: { distance } })), [want, want, want])
    }
    // Absorbing red alone leaves the light of the other two as it was.
    const absorption = { color: "color(srgb-linear 0.2 1 1)", distance: 0.5 }
    const clear = glow(0, 4, 0.5)
    const pink = yield* middle(lit("slab", { absorption, scattering: { distance: 0.25 } }))
    close(pink, [glow(-Math.log(0.2) / 0.5, 4, 0.5), clear, clear])
    // Absorbing alone never glows, and a clear one shows what's behind as it is.
    close(yield* middle(lit("slab", { absorption })), [0, 0, 0], 1e-6)
    close(yield* middle(lit("slab", {}, "white")), [1, 1, 1], 1e-6)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "draws milk white, in the deep whatever color it scatters, and tinted where it's thin",
  () =>
    Effect.gen(function* () {
      const tint = "#FF9090"
      const deep = yield* middle(lit("slab", { scattering: { distance: 0.001, tint } }))
      expect(Math.max(...deep) - Math.min(...deep)).toBeLessThan(0.01)
      const thin = yield* middle(lit("slab", { scattering: { distance: 2, tint } }))
      expect(thin[0]).toBeGreaterThan(1.5 * thin[1]!)
      // What it absorbs is what colors it there.
      const absorption = { color: "color(srgb-linear 1 0.5 0.5)", distance: 0.001 }
      const strawberry = yield* middle(lit("slab", { absorption, scattering: { distance: 0.001 } }))
      expect(strawberry[0]).toBeGreaterThan(1.3 * strawberry[1]!)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("stays in range at any distance, whole or open, lit or dark", () =>
  Effect.gen(function* () {
    const shortest = 1e-300
    const longest = 1e300
    const white = [1, 1, 1]
    const black = [0, 0, 0]
    // As far as light goes at all, it's clear, and as near as it goes, nothing comes through.
    for (const mesh of ["slab", "ball", "sheet"]) {
      const gray = { color: "#808080" }
      close(yield* middle(through(mesh, { volume: { scattering: { distance: longest } } })), white)
      close(yield* middle(through(mesh, { volume: { absorption: { ...gray, distance: longest } } })), white)
      close(yield* middle(through(mesh, { volume: { scattering: { distance: shortest } } })), black)
      close(yield* middle(through(mesh, { volume: { absorption: { ...gray, distance: shortest } } })), black)
      const cloud = glow(0, 1e6, 1)
      close(yield* middle(lit(mesh, { scattering: { distance: shortest } })), [cloud, cloud, cloud])
      close(yield* middle(lit(mesh, { scattering: { distance: longest } })), black)
      // Two channels it neither absorbs nor scatters.
      const red = { tint: "#FF0000", distance: 0.001 }
      close(yield* middle(lit(mesh, { scattering: red })), [cloud, 0, 0])
      close(yield* middle(lit(mesh, { scattering: red }, "white")), [cloud, 1, 1])
    }
  }).pipe(Effect.provide(services)),
)

it("gives the renderer what dims, how far ahead it scatters and what it scatters, and zeros after", () => {
  const rest = Array.from({ length: 9 }, () => 0)
  const linear = "color(srgb-linear 0.5 1 0)"
  const absorption = { color: linear, distance: 2 }
  const scattering = { tint: "color(srgb-linear 0.25 0.5 0)", distance: 4, forward: 0.6 }
  // A channel of 0 is taken as a ten thousandth, which keeps it finite.
  const [half, black] = [Math.LN2 / 2, -Math.log(1e-4) / 2]
  expect(volumeRow({})).toEqual([0, 0, 0, 0, 0, 0, 0, ...rest])
  expect(volumeRow({ absorption })).toEqual([half, 0, black, 0, 0, 0, 0, ...rest])
  expect(volumeRow({ scattering })).toEqual([0.125, 0.25, 0, 0.6, 0.125, 0.25, 0, ...rest])
  expect(volumeRow({ absorption: false, scattering })).toEqual(volumeRow({ scattering }))
  expect(volumeRow({ absorption, scattering: false })).toEqual(volumeRow({ absorption }))
  expect(volumeRow({ absorption: false, scattering: false })).toEqual(volumeRow({}))
  // A tint's brightness changes nothing: only its distance says how much.
  const dim = { ...scattering, tint: "color(srgb-linear 0.0025 0.005 0)" }
  for (const [i, value] of volumeRow({ scattering: dim }).entries()) {
    expect(value).toBeCloseTo(volumeRow({ scattering })[i] ?? Number.NaN, 12)
  }
  expect(volumeRow({ absorption, scattering })).toEqual([half + 0.125, 0.25, black, 0.6, 0.125, 0.25, 0, ...rest])
})

it("refuses a tint that's black or see-through, distances that aren't, and anything but off or a part", () => {
  const read = Schema.decodeUnknownResult(Space.Material)
  const wrong = (volume: unknown) => {
    const result = read({ volume })
    return Result.isFailure(result) ? result.failure.message : ""
  }
  for (const tint of ["black", "#000000", "color(srgb-linear 0 0 0)"]) {
    expect(wrong({ scattering: { tint, distance: 1 } })).toContain("To scatter less, make its distance longer")
  }
  for (const tint of ["#FF000080", "transparent", "color(srgb-linear 1 0 0 / 0.5)"]) {
    expect(wrong({ scattering: { tint, distance: 1 } })).toContain("opaque")
  }
  for (const part of [true, null, 0]) {
    expect(wrong({ scattering: part })).toContain("object | false")
    expect(wrong({ absorption: part })).toContain("object | false")
  }
  for (const distance of [0, -1, Infinity, Number.NaN]) {
    expect(wrong({ scattering: { distance } })).toContain("distance")
    expect(wrong({ absorption: { color: "white", distance } })).toContain("distance")
  }
  expect(wrong({ absorption: { color: "white" } })).toContain("distance")
  for (const forward of [-0.1, 1]) expect(wrong({ scattering: { distance: 1, forward } })).toContain("forward")
  // A clear one, and one that clears as its color or its distance is animated, are volumes too.
  for (const volume of [
    {},
    { absorption: false, scattering: false },
    { absorption: { color: "white", distance: 1 } },
    { absorption: { color: "black", distance: 1 } },
    { scattering: { tint: "#000001", distance: 1e9 } },
  ]) {
    expect(wrong(volume)).toBe("")
  }
})

interface Perhaps {
  readonly volume?: { readonly scattering?: { readonly distance: number; readonly fwd: number } }
}
it("refuses keys a volume doesn't have", () => {
  // @ts-expect-error a volume has no color of its own: what it absorbs and scatters have
  h.sphere.material({ volume: { color: "#336699" } })
  // @ts-expect-error how far light goes before it's `color` is part of what it says
  h.sphere.material({ volume: { absorption: { color: "#336699" } } })
  // @ts-expect-error nor does an absorption scatter
  h.sphere.material({ volume: { absorption: { color: "#336699", distance: 1, forward: 0.5 } } })
  // @ts-expect-error a scattering's color is its `tint`
  h.sphere.material({ volume: { scattering: { distance: 1, color: "#336699" } } })
  // @ts-expect-error a part is off or said
  h.sphere.material({ volume: { scattering: true } })
  // @ts-expect-error its forwardness is `forward`
  h.sphere.material({ volume: { scattering: { distance: 1, anisotropy: 0.5 } } })

  // In a variable, where nothing but the setter reads its keys, and by a part's name too.
  const misspelled = { volume: { absorption: { color: "#336699", distance: 1, colour: "#336699" } } }
  const perhaps: Perhaps = {}
  const flat = { volume: { distance: 1 } }
  const colored = { volume: { absorption: false, scattering: { distance: 1, color: "#336699" } } } as const
  const off = { volume: { absorption: false, scattering: false } } as const
  const right = { volume: { absorption: { color: "#336699", distance: 1 }, scattering: { distance: 1 } } }
  const cup = h.mesh(slab)
  // @ts-expect-error `colour` in an absorption
  cup.material(misspelled)
  // @ts-expect-error `fwd` in a scattering that may be there
  cup.material(perhaps)
  // @ts-expect-error a distance of the volume's
  cup.material(flat)
  // @ts-expect-error a scattering's `color`, beside an absorption that's off
  cup.material(colored)
  // @ts-expect-error `colour` in an absorption
  cup.materials({ Glass: misspelled })
  // @ts-expect-error `fwd` in a scattering that may be there
  cup.materials({ Glass: perhaps })
  // @ts-expect-error a distance of the volume's
  cup.materials({ Glass: flat })
  // @ts-expect-error a scattering's `color`, beside an absorption that's off
  cup.materials({ Glass: colored })
  cup.material(right).materials({ Glass: right })
  cup.material(off).materials({ Glass: off })
})
