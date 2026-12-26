import { source as spaceSource, type Named } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady, shutter } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

// Shadows, sky light, occlusion, fog, focus, textures, groups and exposures: each against a
// picture drawn with it and without it.

/** Two texels side by side, red and blue, and one clear one below each: a hole and a red. */
const flag: Named = {
  width: 2,
  height: 2,
  rgba: Uint8Array.from([255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0, 255, 0, 0, 255]),
  sampling: "pixelated",
}

const meshes = {
  cube: Space.box(),
  soft: Space.box({ radius: 0.25, segments: 3 }),
  floor: Space.plane({ width: 20, height: 20 }),
  card: Space.plane({ width: 2, height: 2 }),
}
const World = spaceSource("World", { meshes, textures: { flag } })

/** A world drawn into a fresh canvas `width` by `height`. */
const drawn = (shot: Space.World | Space.Exposures, width = 100, height = width) =>
  Effect.gen(function* () {
    const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, shot)
    const at = (x: number, y: number) => [...canvas.rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
    const brightness = (x: number, y: number) => {
      const [r = 0, g = 0, b = 0] = at(x, y)
      return r + g + b
    }
    return { canvas, at, brightness }
  })

const above: Space.Camera = {
  position: [0, 10, 0.001],
  target: [0, 0, 0],
  projection: { kind: "orthographic", height: 8 },
}
const floor: Space.Thing = { mesh: "floor", rotation: [-90, 0, 0], color: "#FFFFFF", shadow: false }

it("rounds a box's edges smooth, inside its bounds, and lays a whole texture on each face", () => {
  const { positions, normals, uvs } = meshes.soft
  for (let index = 0; index < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis++) expect(Math.abs(positions[index + axis] ?? 0)).toBeLessThanOrEqual(0.5 + 1e-6)
    expect(
      Math.abs(Math.hypot(normals[index] ?? 0, normals[index + 1] ?? 0, normals[index + 2] ?? 0) - 1),
    ).toBeLessThan(1e-4)
    // No point is at a corner: the corners are cut round.
    const corner = [0, 1, 2].every((axis) => Math.abs(Math.abs(positions[index + axis] ?? 0) - 0.5) < 1e-6)
    expect(corner).toBe(false)
  }
  expect(uvs?.length).toBe((positions.length / 3) * 2)
  expect(Math.min(...(uvs ?? []))).toBe(0)
  expect(Math.max(...(uvs ?? []))).toBe(1)
  // Sharp, it's still twelve triangles.
  expect(meshes.cube.triangles.length / 3).toBe(12)
  expect(meshes.card.doubleSided).toBe(true)
})

it("combines parts into one mesh, placed and colored", () => {
  const mesh = Space.combine([
    { mesh: meshes.cube, color: "#FF0000" },
    { mesh: meshes.cube, position: [2, 0, 0], scale: [1, 2, 1], color: "#0000FF" },
  ])
  expect(mesh.positions.length).toBe(meshes.cube.positions.length * 2)
  expect(mesh.triangles.length).toBe(meshes.cube.triangles.length * 2)
  const half = meshes.cube.positions.length / 3
  expect(mesh.colors).toBeUndefined()
  expect(mesh.surfaces?.map((surface) => surface.baseColor)).toEqual([
    [1, 0, 0],
    [0, 0, 1],
  ])
  const second = [...mesh.positions.subarray(half * 3)].filter((_, index) => index % 3 === 1)
  expect([Math.min(...second), Math.max(...second)]).toEqual([-1, 1])
})

it.effect.skipIf(!spaceReady)("casts shadows where things block the light, softer with softness", () =>
  Effect.gen(function* () {
    const world = (shadow: Space.Light["shadow"]): Space.World => ({
      camera: above,
      light: { direction: [0, 1, 0], ambient: 0.2, ...(shadow === undefined ? {} : { shadow }) },
      things: [floor, { mesh: "cube", position: [0, 2, 0], color: "#FFFFFF" }],
    })
    // Seen from above, the floor around the cube; the cube floats over its own shadow.
    const lit = yield* drawn(world(false))
    const hard = yield* drawn(world({ softness: 0 }))
    expect(hard.brightness(50, 50)).toBe(lit.brightness(50, 50))
    expect(hard.brightness(10, 10)).toBe(lit.brightness(10, 10))
    // Light from the side throws the shadow off the cube, onto the floor.
    const slanted = (softness: number): Space.World => ({
      ...world({ softness }),
      light: { direction: [1, 1, 0], ambient: 0.2, shadow: { softness } },
    })
    const sharp = yield* drawn(slanted(0))
    const open = yield* drawn({ ...slanted(0), light: { direction: [1, 1, 0], ambient: 0.2, shadow: false } })
    // The shadow lands 2 units to -x: 25 pixels left of the middle, lit by less than half the light,
    // the sum of three channels encoded as sRGB, decoded.
    const light = (sum: number) => {
      const encoded = sum / 3 / 255
      return encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4
    }
    expect(light(sharp.brightness(25, 50))).toBeLessThan(light(open.brightness(25, 50)) / 2)
    expect(sharp.brightness(90, 50)).toBe(open.brightness(90, 50))
    // A soft edge has shades between light and shadow; a hard one, only the two.
    const shades = (picture: typeof sharp) =>
      new Set(Array.from({ length: 30 }, (_, x) => picture.brightness(x + 2, 50)))
    const soft = yield* drawn(slanted(0.6))
    expect(shades(soft).size).toBeGreaterThan(shades(sharp).size)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("colors ambient light by the sky above and the ground below", () =>
  Effect.gen(function* () {
    const side: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 3 } }
    const { at } = yield* drawn({
      camera: side,
      light: { direction: [0, 0, 1], ambient: 1, sky: "#0000FF", ground: "#FF0000" },
      things: [{ mesh: "soft", color: "#FFFFFF", scale: 2 }],
    })
    // Its top faces the sky, its bottom the ground.
    const [topRed = 0, , topBlue = 0] = at(50, 19)
    const [bottomRed = 0, , bottomBlue = 0] = at(50, 81)
    expect(topBlue).toBeGreaterThan(topRed)
    expect(bottomRed).toBeGreaterThan(bottomBlue)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("darkens where things crowd each other, and fogs what's far", () =>
  Effect.gen(function* () {
    const camera: Space.Camera = {
      position: [3, 3, 3],
      target: [0, 0.5, 0],
      projection: { kind: "perspective", fov: 40 },
    }
    const world: Space.World = {
      camera,
      light: { direction: [0, 1, 0], ambient: 1 },
      things: [floor, { mesh: "cube", position: [0, 0.5, 0], color: "#FFFFFF" }],
    }
    const plain = yield* drawn(world)
    const crowded = yield* drawn({ ...world, occlusion: { radius: 0.5 } })
    // Where the cube meets the floor, darker; far out on the open floor, the same.
    let darker = 0
    for (let y = 0; y < 100; y++) {
      for (let x = 0; x < 100; x++) if (crowded.brightness(x, y) < plain.brightness(x, y) - 30) darker++
    }
    expect(darker).toBeGreaterThan(20)
    expect(crowded.brightness(5, 95)).toBe(plain.brightness(5, 95))

    const fogged = yield* drawn({ ...world, fog: { color: "#FF0000", near: 0, far: 6 } })
    const [r = 0, g = 0] = fogged.at(50, 50)
    expect(r).toBeGreaterThan(g)
    const wrong = yield* Effect.flip(drawn({ ...world, fog: { color: "#FF0000", near: 5, far: 2 } }))
    expect(wrong.message).toContain("Fog's far must be beyond its near")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps what's in focus sharp and blurs what isn't", () =>
  Effect.gen(function* () {
    const camera: Space.Camera = {
      position: [0, 0, 5],
      target: [0, 0, 0],
      projection: { kind: "perspective", fov: 30 },
    }
    const world: Space.World = {
      camera,
      light: { direction: [0, 0, 1], ambient: 1 },
      background: "#000000",
      things: [{ mesh: "cube", color: "#FFFFFF" }],
    }
    // How many pixels along the middle row are neither black nor white: the width of the edges.
    const between = (picture: { readonly brightness: (x: number, y: number) => number }) =>
      Array.from({ length: 100 }, (_, x) => picture.brightness(x, 50)).filter((value) => value > 20 && value < 745)
        .length
    const sharp = yield* drawn({ ...world, camera: { ...camera, focus: { blur: 0.05 } } })
    const blurred = yield* drawn({ ...world, camera: { ...camera, focus: { distance: 1.5, blur: 0.05 } } })
    expect(between(sharp)).toBeLessThanOrEqual(between(yield* drawn(world)) + 1)
    expect(between(blurred)).toBeGreaterThan(between(sharp) + 4)
    // A depth of field eased down to none is all sharp, as no focus is, at its last frame too.
    const none = yield* drawn({ ...world, camera: { ...camera, focus: { distance: 1.5, blur: 0 } } })
    expect(between(none)).toBe(between(yield* drawn(world)))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("gathers foreground blur even from beyond the neighbouring tile", () =>
  Effect.gen(function* () {
    // One world unit per pixel. A sharp black card spans columns 64–95.
    // The white card on the right reaches across the sharp edge only when closer.
    const camera: Space.Camera = {
      position: [0, 0, 5],
      projection: { kind: "orthographic", height: 501 },
      focus: { distance: 5, blur: 0.06 },
    }
    const card = (x: number, z: number, color: string): Space.Thing => ({
      mesh: "card",
      position: [x, 0, z],
      scale: [16, 251, 1],
      color,
      material: { unlit: true },
    })
    for (const antialias of [false, true]) {
      const picture = (z: number) =>
        drawn(
          { camera, antialias, background: "#000000", things: [card(16, 0, "#000000"), card(48, z, "#FFFFFF")] },
          128,
          501,
        )
      const near = yield* picture(4)
      const far = yield* picture(-10)
      expect(near.brightness(78, 250)).toBeGreaterThan(0)
      expect(far.brightness(78, 250)).toBe(0)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("spreads a foreground highlight evenly across tile boundaries without a sharp core", () =>
  Effect.gen(function* () {
    // One unit per pixel. The 3x3 highlight casts a disc of radius 24 on a sharp black card.
    // Its centre crosses x = 64, and the disc reaches two tiles away in either direction.
    const camera: Space.Camera = {
      position: [0, 0, 5],
      projection: { kind: "orthographic", height: 400 },
      focus: { distance: 5, blur: 0.06 },
    }
    const card = (x: number, z: number, size: number, color: string): Space.Thing => ({
      mesh: "card",
      position: [x, -0.5, z],
      scale: [size, size, 1],
      color,
      material: { unlit: true },
    })
    for (const center of [62, 63, 64, 65]) {
      const image = yield* drawn(
        { camera, antialias: false, things: [card(0, 0, 220, "#000000"), card(center - 63.5, 2.5, 1.5, "#ffffff")] },
        128,
        400,
      )
      const row = Array.from({ length: 43 }, (_, i) => image.brightness(center + i - 21, 200))
      // Linear intensity 9 / (pi * 24^2) is about 15 per channel in sRGB.
      expect(Math.min(...row)).toBeGreaterThan(36)
      expect(Math.max(...row)).toBeLessThan(54)
      expect(image.brightness(center + 27, 200)).toBe(0)
      // Integrate the whole footprint in linear light, allowing for byte quantization.
      let energy = 0
      for (let y = 168; y < 232; y++) {
        for (let x = 32; x < 96; x++) {
          const value = image.brightness(x, y) / 765
          energy += value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
        }
      }
      expect(Math.abs(energy - 9)).toBeLessThan(0.6)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shares a frame's focus and occlusion out between its shutter's samples", () =>
  Effect.gen(function* () {
    // Each sample integrates focus and takes its share of the occlusion rays.
    // A shutter over a still world draws what one exposure of it does.
    const world: Space.World = {
      camera: {
        position: [3, 2.5, 3],
        target: [0, 0.5, 0],
        projection: { kind: "perspective", fov: 40 },
        focus: { distance: 2, blur: 0.04 },
      },
      light: { direction: [0.3, 1, 0.2], ambient: 1 },
      occlusion: { radius: 0.5 },
      things: [floor, { mesh: "cube", position: [0, 0.5, 0], color: "#FFFFFF" }],
    }
    const one = yield* drawn(world)
    const six = yield* drawn(shutter({ samples: 6 }, () => world))
    let apart = 0
    for (let index = 0; index < one.canvas.rgba.length; index++) {
      apart += Math.abs((one.canvas.rgba[index] ?? 0) - (six.canvas.rgba[index] ?? 0))
    }
    expect(apart / one.canvas.rgba.length).toBeLessThan(1.5)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "tells a world that doesn't decode what's wrong with it as a world, not that it lacks exposures",
  () =>
    Effect.gen(function* () {
      const bad: Space.World<keyof typeof meshes> = {
        camera: { position: [0, 0, 10], projection: { kind: "perspective", fov: 30 }, focus: { blur: -1 } },
        things: [],
      }
      // Where a film's view gives it, to the source's `with`; and where it's drawn.
      expect(() => World.with(bad)).toThrow(/\["camera"\]\["focus"\]\["blur"\]/)
      expect(() => World.with(bad)).not.toThrow(/exposures/)
      const failed = yield* Effect.flip(drawn(bad))
      expect(failed.message).toContain('["camera"]["focus"]["blur"]')
      expect(failed.message).not.toContain("exposures")
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("paints textures by texture coordinates, with holes where they're clear", () =>
  Effect.gen(function* () {
    const front: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 2 } }
    const { at } = yield* drawn({
      camera: front,
      light: { direction: [0, 0, 1], ambient: 1 },
      things: [{ mesh: "card", color: "#FFFFFF", texture: "flag" }],
    })
    expect(at(25, 25)).toEqual([255, 0, 0, 255])
    expect(at(75, 25)).toEqual([0, 0, 255, 255])
    expect(at(25, 75)[3]).toBe(0)
    expect(at(75, 75)).toEqual([255, 0, 0, 255])
    const missing = yield* Effect.flip(
      drawn({ camera: front, things: [{ mesh: "card", color: "#FFFFFF", texture: "plaid" }] }),
    )
    expect(missing.message).toContain('No texture is named "plaid"; there are flag')
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reads image files into textures with FFmpeg", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const directory = yield* fs.makeTempDirectoryScoped()
    const file = path.join(directory, "green.png")
    yield* spawner.exitCode(
      ChildProcess.make("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x00FF00:s=4x2",
        "-frames:v",
        "1",
        file,
      ]),
    )
    const Pictured = spaceSource("Pictured", {
      meshes,
      textures: {
        green: { kind: "image", path: file },
        gone: { kind: "image", path: path.join(directory, "gone.png") },
      },
    })
    const failed = yield* Effect.flip(Pictured[PrepareId])
    expect(failed).toMatchObject({
      _tag: "SourceError",
      source: "Pictured",
      reason: { _tag: "PartUnreadableError", part: "gone", cause: { reason: { _tag: "TextureUnreadableError" } } },
    })
    expect(failed.message).toContain('Cannot load "gone"')
    const Green = spaceSource("Green", { meshes, textures: { green: { kind: "image", path: file } } })
    const canvas = { width: 10, height: 10, rgba: new Uint8Array(400) }
    yield* (yield* Green[PrepareId]).fill(canvas, {
      camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 2 } },
      light: { direction: [0, 0, 1], ambient: 1 },
      things: [{ mesh: "card", color: "#FFFFFF", texture: "green" }],
    })
    // FFmpeg's color goes through YUV, so green comes back within a step of pure.
    const [r = 0, g = 0, b = 0, a = 0] = canvas.rgba.subarray(220, 224)
    expect([r, b, a]).toEqual([0, 0, 255])
    expect(g).toBeGreaterThanOrEqual(253)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "places a group's things relative to it, and draws a floor that runs behind the camera",
  () =>
    Effect.gen(function* () {
      const front: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
      const light = { direction: [0, 0, 1], ambient: 0.5 } as const
      const flat = yield* drawn({
        camera: front,
        light,
        things: [{ mesh: "cube", position: [1, 0, 0], rotation: [0, 0, 90], scale: [1, 0.5, 1], color: "#FFFFFF" }],
      })
      const grouped = yield* drawn({
        camera: front,
        light,
        things: [
          {
            position: [1, 0, 0],
            rotation: [0, 0, 90],
            things: [{ things: [{ mesh: "cube", scale: [1, 0.5, 1], color: "#FFFFFF" }] }],
          },
        ],
      })
      expect(grouped.canvas.rgba).toEqual(flat.canvas.rgba)

      // Standing on a floor that goes on behind it, the camera still sees the floor at its feet.
      const low: Space.Camera = {
        position: [0, 1, 0],
        target: [0, 0.6, -5],
        projection: { kind: "perspective", fov: 60 },
      }
      const { at } = yield* drawn({ camera: low, light, things: [floor] })
      expect(at(50, 98)[3]).toBe(255)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("averages exposures, so what moves blurs along its path", () =>
  Effect.gen(function* () {
    const front: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
    const at = (offset: number): Space.World => ({
      camera: front,
      light: { direction: [0, 0, 1], ambient: 1 },
      things: [{ mesh: "cube", position: [offset * 0.8, 0, 0], color: "#FFFFFF" }],
    })
    const still = yield* drawn(at(0))
    const moving = yield* drawn(shutter({ samples: 8, open: 1 }, at))
    const alphas = (rgba: Uint8Array) => rgba.filter((_, index) => index % 4 === 3)
    // Wider, and partly clear at the ends of its path.
    expect(alphas(moving.canvas.rgba).filter((alpha) => alpha > 0).length).toBeGreaterThan(
      alphas(still.canvas.rgba).filter((alpha) => alpha > 0).length,
    )
    expect(new Set(alphas(moving.canvas.rgba)).size).toBeGreaterThan(3)
    expect(moving.at(50, 50)[3]).toBe(255)
  }).pipe(Effect.provide(services)),
)
