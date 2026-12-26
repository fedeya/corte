import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { Assets, Space, Video, VideoUI } from "corte-video"
import type { Pixels } from "corte-video"
import { openExr } from "../../../tests/exr.ts"
import { fonts, services, skia } from "../../../tests/support.ts"
import { floatTiff } from "../../../tests/tiff.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId, Using, UseId } from "../../core/src/pixels/sources.ts"

// A sky from a picture: it lights a world from everywhere as the picture is bright, shines in what
// is smooth, is drawn where nothing covers unless it isn't shown, and turns, strengthens and blurs.

type Rgb = readonly [number, number, number]

/** The direction a point of a panorama shows: its middle toward -z, +x a quarter right, its top up. */
const directionOf = (u: number, v: number): Rgb => {
  const [azimuth, polar] = [(u - 0.5) * 2 * Math.PI, v * Math.PI]
  return [Math.sin(polar) * Math.sin(azimuth), Math.cos(polar), -Math.sin(polar) * Math.cos(azimuth)]
}

/** A panorama in code, each texel's sRGB color from the direction it shows. */
const painted = (paint: (direction: Rgb) => Rgb, width = 64, height = 32): Space.Texture => {
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(directionOf((x + 0.5) / width, (y + 0.5) / height))
      rgba.set([r, g, b, 255], (y * width + x) * 4)
    }
  }
  return { width, height, rgba }
}

/** A Radiance HDR file, flat, of linear light from the direction each texel shows. */
const radiance = (paint: (direction: Rgb) => Rgb, width = 64, height = 32) => {
  const header = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`)
  const body = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(directionOf((x + 0.5) / width, (y + 0.5) / height))
      const largest = Math.max(r, g, b)
      if (largest < 1e-30) continue
      const exponent = Math.ceil(Math.log2(largest) + 1e-9)
      const scale = 256 / 2 ** exponent
      body.set(
        [Math.floor(r * scale), Math.floor(g * scale), Math.floor(b * scale), exponent + 128],
        (y * width + x) * 4,
      )
    }
  }
  const bytes = new Uint8Array(header.length + body.length)
  bytes.set(header)
  bytes.set(body, header.length)
  return bytes
}

const red = (direction: Rgb): Rgb => (direction[0] > 0 ? [255, 0, 0] : [0, 0, 0])

const meshes = { ball: Space.sphere({ radius: 1, segments: 64, rings: 32 }) }

const Studio = spaceSource("Studio", {
  meshes,
  panoramas: {
    // Red all over the side toward +x, black toward -x.
    half: painted(red),
    grey: painted(() => [188, 188, 188]),
    black: painted(() => [0, 0, 0]),
  },
})

const front: Space.Camera = { position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "perspective", fov: 30 } }

const drawn = <Names extends string, Panoramas extends string>(
  source: Pixels.Source<Space.World<Names, Panoramas> | Space.Exposures<Names, Panoramas>>,
  world: Space.World<Names, Panoramas>,
  size = 100,
) =>
  Effect.gen(function* () {
    const canvas = { width: size, height: size, rgba: new Uint8Array(size * size * 4) }
    yield* (yield* source[PrepareId]).fill(canvas, world)
    const at = (x: number, y: number) => [...canvas.rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]
    return { canvas, at }
  })

const ball = (material?: Space.Material): Space.Thing<"ball"> => ({
  mesh: "ball",
  color: "#FFFFFF",
  ...(material === undefined ? {} : { material }),
})

it.effect.skipIf(!spaceReady)("lights a matte thing from the side its picture is bright, with no sun of its own", () =>
  Effect.gen(function* () {
    const lit = yield* drawn(Studio, {
      camera: front,
      sky: { kind: "panorama", panorama: "half", shown: false },
      things: [ball()],
    })
    // Near its right rim, facing +x, the ball is red; near its left, facing the black half, dark.
    const [rightRed = 0, rightGreen = 0] = lit.at(82, 50)
    const [leftRed = 0] = lit.at(18, 50)
    expect(rightRed).toBeGreaterThan(220)
    expect(rightGreen).toBeLessThan(20)
    expect(leftRed).toBeLessThan(rightRed / 2)
    // Under a black picture, without a light, there's no sun: black. With one, a sun lights it.
    const dark = yield* drawn(Studio, {
      camera: front,
      sky: { kind: "panorama", panorama: "black", shown: false },
      things: [ball()],
    })
    expect(dark.at(50, 50).slice(0, 3)).toEqual([0, 0, 0])
    const sunlit = yield* drawn(Studio, {
      camera: front,
      light: { direction: [0, 0, 1] },
      sky: { kind: "panorama", panorama: "black", shown: false },
      things: [ball()],
    })
    expect(sunlit.at(50, 50)[0]).toBeGreaterThan(200)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lights as the picture is: a grey sky of half light shows white as half light", () =>
  Effect.gen(function* () {
    // #BCBCBC is half light; light from everywhere of half shows a white matte surface as half.
    const { at } = yield* drawn(Studio, {
      camera: front,
      sky: { kind: "panorama", panorama: "grey", shown: false },
      things: [ball()],
    })
    for (const channel of at(50, 50).slice(0, 3)) expect(Math.abs(channel - 188)).toBeLessThan(6)
    // Twice the strength, twice the light: #FFFFFF, as white is 1.
    const strong = yield* drawn(Studio, {
      camera: front,
      sky: { kind: "panorama", panorama: "grey", strength: 2, shown: false },
      things: [ball()],
    })
    expect(strong.at(50, 50)[0]).toBeGreaterThan(250)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("turns round: half a turn puts the bright side behind the other way", () =>
  Effect.gen(function* () {
    const turned = yield* drawn(Studio, {
      camera: front,
      sky: { kind: "panorama", panorama: "half", rotation: [0, 180, 0], shown: false },
      things: [ball()],
    })
    expect(turned.at(18, 50)[0] ?? 0).toBeGreaterThan((turned.at(82, 50)[0] ?? 0) * 2)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reflects the picture sharp in a mirror, and its average in something rough", () =>
  Effect.gen(function* () {
    // A camera looking along +x: a chrome ball's middle reflects what's behind the camera, black,
    // and its rim the red ahead.
    const along: Space.Camera = {
      position: [-5, 0, 0],
      target: [0, 0, 0],
      projection: { kind: "perspective", fov: 30 },
    }
    const mirror = yield* drawn(Studio, {
      camera: along,
      sky: { kind: "panorama", panorama: "half", shown: false },
      things: [ball({ roughness: 0, metalness: 1 })],
    })
    const rough = yield* drawn(Studio, {
      camera: along,
      sky: { kind: "panorama", panorama: "half", shown: false },
      things: [ball({ roughness: 1, metalness: 1 })],
    })
    const [mirrorMiddle = 0] = mirror.at(50, 50)
    const [roughMiddle = 0] = rough.at(50, 50)
    expect(mirrorMiddle).toBeLessThan(40)
    expect(roughMiddle).toBeGreaterThan(mirrorMiddle + 30)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("is drawn where nothing covers; not shown, the background or nothing is", () =>
  Effect.gen(function* () {
    // Looking along +x, the sky behind the ball is the red half.
    const along: Space.Camera = {
      position: [-5, 0, 0],
      target: [0, 0, 0],
      projection: { kind: "perspective", fov: 30 },
    }
    const shown = yield* drawn(Studio, { camera: along, sky: { kind: "panorama", panorama: "half" }, things: [ball()] })
    expect(shown.at(3, 3)).toEqual([255, 0, 0, 255])
    const hidden = yield* drawn(Studio, {
      camera: along,
      sky: { kind: "panorama", panorama: "half", shown: false },
      things: [ball()],
    })
    expect(hidden.at(3, 3)[3]).toBe(0)
    const painted = yield* drawn(Studio, {
      camera: along,
      sky: { kind: "panorama", panorama: "half", shown: false },
      background: "#0000FF",
      things: [ball()],
    })
    expect(painted.at(3, 3)).toEqual([0, 0, 255, 255])
    // A blurred sky spreads the black into the red where they meet, and lights the ball as before.
    const edge: Space.Camera = { position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "perspective", fov: 60 } }
    const sharp = yield* drawn(Studio, { camera: edge, sky: { kind: "panorama", panorama: "half" }, things: [] })
    const blurred = yield* drawn(Studio, {
      camera: edge,
      sky: { kind: "panorama", panorama: "half", blur: 1 },
      things: [],
    })
    expect(sharp.at(60, 50)[0]).toBe(255)
    expect(blurred.at(60, 50)[0] ?? 255).toBeLessThan(240)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reads an HDR file's light brighter than white", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-sky-" })
      const file = path.join(directory, "bright.hdr")
      // Four times white all round: past what a PNG holds.
      yield* fs.writeFile(
        file,
        radiance(() => [4, 4, 4]),
      )
      const Bright = spaceSource("Bright", { meshes, panoramas: { bright: { kind: "image", path: file } } })
      const { at } = yield* drawn(Bright, {
        camera: front,
        sky: { kind: "panorama", panorama: "bright", strength: 0.125, shown: false },
        things: [ball()],
      })
      // Four eighths: half light, #BCBCBC.
      for (const channel of at(50, 50).slice(0, 3)) expect(Math.abs(channel - 188)).toBeLessThan(6)
    }),
  ).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reads an EXR's light brighter than white, whatever its floats and with an alpha", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-sky-" })
      const size = { width: 64, height: 32 }
      for (const bits of [16, 32] as const) {
        for (const channels of [["R", "G", "B"], ["R", "G", "B", "A"], ["Y"]] as const) {
          const file = path.join(directory, `${channels.join("")}-${bits}.exr`)
          yield* fs.writeFile(
            file,
            openExr({ ...size, bits }, channels, (channel) => (channel === "A" ? 1 : 4)),
          )
          const Bright = spaceSource("Bright", { meshes, panoramas: { bright: { kind: "image", path: file } } })
          const { at } = yield* drawn(Bright, {
            camera: front,
            sky: { kind: "panorama", panorama: "bright", strength: 0.125, shown: false },
            things: [ball()],
          })
          // Four eighths: half light, #BCBCBC. Clipped to white first, an eighth: #636363.
          for (const channel of at(50, 50).slice(0, 3)) {
            expect(Math.abs(channel - 188), `${channels.join("")}, ${bits} bits`).toBeLessThan(6)
          }
        }
      }
    }),
  ).pipe(Effect.provide(services)),
)

// Five bands of light side by side, 4 texels each in the middle of what a camera on +z sees, and
// the point of the frame that shows the middle of each.
const bands = 5
const bandAt = (x: number) => Math.min(Math.max(Math.floor((x - 22) / 4), 0), bands - 1)
const wide: Space.Camera = { position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "perspective", fov: 120 } }
const showsBand = (band: number) => {
  const turn = ((band - (bands - 1) / 2) * 4 * 2 * Math.PI) / 64
  return Math.round(50 + (50 * Math.tan(turn)) / Math.tan(Math.PI / 3))
}

it.effect.skipIf(!spaceReady)(
  "lights with an EXR's infinity as the most 16 bits hold, and with no other odd number",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-sky-" })
        for (const bits of [16, 32] as const) {
          const file = path.join(directory, `sun-${bits}.exr`)
          const light = [Infinity, -Infinity, Number.NaN, -4, 65_504]
          yield* fs.writeFile(
            file,
            openExr({ width: 64, height: 32, bits }, ["R", "G", "B"], (_, x) => light[bandAt(x)] ?? 0),
          )
          const Sunny = spaceSource("Sunny", { meshes, panoramas: { sunny: { kind: "image", path: file } } })
          // So dim a sky shows what a half holds at most as half light, #BCBCBC.
          const sky = { kind: "panorama", panorama: "sunny", strength: 0.5 / 65_504 } as const
          const { at } = yield* drawn(Sunny, { camera: wide, sky, things: [] })
          const [sun = 0, ...rest] = light.map((_, band) => at(showsBand(band), 50)[0] ?? 0)
          expect(Math.abs(sun - 188), `${bits} bits`).toBeLessThan(3)
          expect(rest.slice(0, 3), `${bits} bits`).toEqual([0, 0, 0])
          expect(rest[3], `${bits} bits`).toBe(sun)
        }
      }),
    ).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("takes an infinity in a panorama made in code as no light", () =>
  Effect.gen(function* () {
    const light = [Infinity, -Infinity, Number.NaN, -4, 1e5]
    const [width, height] = [64, 32]
    const rgb = Float32Array.from(
      { length: width * height * 3 },
      (_, at) => light[bandAt(Math.floor(at / 3) % width)] ?? 0,
    )
    const given = rgb.slice()
    const Coded = spaceSource("Coded", { meshes, panoramas: { coded: { width, height, rgb } } })
    const { at } = yield* drawn(Coded, { camera: wide, sky: { kind: "panorama", panorama: "coded" }, things: [] })
    expect(light.map((_, band) => at(showsBand(band), 50)[0])).toEqual([0, 0, 0, 0, 255])
    // It's the film's own: read, never written to.
    expect(rgb).toEqual(given)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a TIFF of floats in its colors, with an alpha and without", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-sky-" })
      const colors: ReadonlyArray<Rgb> = [
        [0.125, 0.5, 0.875],
        [1, 0, 0.25],
        [0, 0.75, 0],
        [0.5, 0.5, 0.5],
        [0.875, 0.625, 0.125],
      ]
      for (const channels of [3, 4] as const) {
        const file = path.join(directory, `colors-${channels}.tiff`)
        const color = (channel: number, x: number) => colors[bandAt(x)]?.[channel] ?? 1
        yield* fs.writeFile(file, floatTiff({ width: 64, height: 32, channels }, color))
        const Colors = spaceSource("Colors", { meshes, panoramas: { colors: { kind: "image", path: file } } })
        const { at } = yield* drawn(Colors, { camera: wide, sky: { kind: "panorama", panorama: "colors" }, things: [] })
        for (const [band, rgb] of colors.entries()) {
          const shown = at(showsBand(band), 50)
          for (const [channel, value] of rgb.entries()) {
            expect(Math.abs((shown[channel] ?? 0) - value * 255), `${channels} channels, ${rgb.join()}`).toBeLessThan(3)
          }
        }
      }
    }),
  ).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("names the panoramas a source has when a world names one it lacks", () =>
  Effect.gen(function* () {
    const failed = yield* drawn(Studio, {
      camera: front,
      // @ts-expect-error: a panorama the source doesn't have doesn't compile.
      sky: { kind: "panorama", panorama: "sunset" },
      things: [],
    }).pipe(Effect.flip)
    expect(String(failed.message)).toContain('No panorama is named "sunset"; there are half, grey, black')
  }).pipe(Effect.provide(services)),
)

it("takes a panorama sky only from a source with that panorama", () => {
  const Bare = spaceSource("Bare", { meshes })
  const world: Space.World<keyof typeof meshes, "black" | "half" | "grey"> = {
    camera: front,
    sky: { kind: "panorama", panorama: "grey" },
    things: [],
  }
  // A world without panoramas fits every source, a gradient sky and all.
  const plain: Space.World<"ball"> = { camera: front, sky: { kind: "gradient", zenith: "#000000" }, things: [] }
  expect([Studio.with(world), Studio.with(plain), Bare.with(plain)].map(({ source }) => source)).toEqual([
    "Studio",
    "Studio",
    "Bare",
  ])
  // @ts-expect-error: a source without panoramas names none.
  Bare.with({ camera: front, sky: { kind: "panorama", panorama: "grey" }, things: [] })
  // @ts-expect-error: a sky says its kind, so a gradient's colors can't slip into a panorama's.
  Studio.with({ camera: front, sky: { kind: "panorama", panorama: "grey", zenith: "#000000" }, things: [] })
})

it.effect.skipIf(!spaceReady)("refuses a panorama sky it can't draw as written, instead of another sky", () =>
  Effect.gen(function* () {
    const filler = yield* Studio[PrepareId]
    const canvas = { width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4) }
    const issue = (params: unknown) =>
      filler.fill(canvas, params).pipe(
        Effect.flip,
        Effect.map(({ message }) => message),
      )
    // Out of range: told so, not drawn as the default sky.
    expect(yield* issue({ camera: front, sky: { kind: "panorama", panorama: "half", blur: 2 }, things: [] })).toContain(
      "between 0 and 1",
    )
    // Without its kind, a sky isn't one.
    expect(yield* issue({ camera: front, sky: { panorama: "half" }, things: [] })).toContain("kind")
    // A light's ambient share would do nothing under a panorama.
    expect(
      yield* issue({
        camera: front,
        light: { direction: [0, 1, 0], ambient: 0.2 },
        sky: { kind: "panorama", panorama: "half" },
        things: [],
      }),
    ).toContain("set the sky's `strength` instead")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("refuses a panorama that isn't all round, and an HDR as a texture", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const square = spaceSource("Square", { meshes, panoramas: { square: painted(() => [9, 9, 9], 32, 32) } })
      const stretched = yield* square[PrepareId].pipe(Effect.flip)
      expect(stretched.message).toContain("twice as wide as it's high")
      expect(stretched.message).toContain("32 by 32")
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-sky-" })
      const file = path.join(directory, "bright.hdr")
      yield* fs.writeFile(
        file,
        radiance(() => [4, 4, 4]),
      )
      const Painted = spaceSource("Painted", { meshes, textures: { bright: { kind: "image", path: file } } })
      const clipped = yield* Painted[PrepareId].pipe(Effect.flip)
      expect(clipped.message).toContain("give it to a sky as its panorama")
    }),
  ).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("says to hide a shown sky to paint a background", () =>
  Effect.gen(function* () {
    const failed = yield* drawn(Studio, {
      camera: front,
      sky: { kind: "panorama", panorama: "half" },
      background: "#000000",
      things: [],
    }).pipe(Effect.flip)
    expect(String(failed.message)).toContain("give the sky `shown: false`")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lights a world with an HDR that is a film's image, and says where one can't go", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-sky-" })
      const file = path.join(directory, "bright.hdr")
      yield* fs.writeFile(
        file,
        radiance(() => [4, 4, 4]),
      )
      const Bright = Assets.image("Bright", file)
      const ball = Space.tags.sphere.geometry({ radius: 1, segments: 64, rings: 32 })
      const Lit = Video.view({
        name: "Lit",
        view: (h) =>
          h.space(
            Space.tags.world
              .camera(front)
              .environment({ sky: { kind: "panorama", panorama: Bright, strength: 0.125, shown: false } })
              .children(ball.material({ color: "#FFFFFF" })),
          ),
      })
      const { look, loaded } = yield* skia(fonts)
      const using = Effect.provideService(Using, loaded[UseId])
      const frame = { width: 100, height: 100 }
      const { scene } = yield* using(VideoUI.prerender(Lit, {}, frame))
      expect(yield* Assets.info(Bright).pipe(Effect.provideService(Assets.Assets, loaded))).toEqual({
        width: 64,
        height: 32,
      })
      // Four eighths: half light, #BCBCBC.
      for (const channel of (yield* look(scene)).at(50, 50)) expect(Math.abs(channel - 188)).toBeLessThan(6)

      const Clipped = Video.view({
        name: "Clipped",
        view: (h) => h.space(Space.tags.world.camera(front).children(ball.material({ texture: Bright }))),
      })
      expect((yield* Effect.flip(using(VideoUI.prerender(Clipped, {}, frame)))).message).toBe(
        `Image "Bright" is an HDR, which holds light brighter than white and would clip as a texture: give it to a world's sky as its panorama, or export it as a PNG`,
      )
      // A vector has no pixels of its own for a surface or a sky.
      const vector = path.join(directory, "mark.svg")
      yield* fs.writeFileString(
        vector,
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`,
      )
      const Mark = Assets.image("Mark", vector)
      const Vector = Video.view({
        name: "Vector",
        view: (h) => h.space(Space.tags.world.camera(front).children(ball.material({ normalMap: Mark }))),
      })
      expect((yield* Effect.flip(using(VideoUI.prerender(Vector, {}, frame)))).message).toBe(
        `Image "Mark" is an SVG, which has no pixels of its own for a 3D surface: draw it with h.image inside Video.texture({ width, height }, …) and paint the surface with that, or export it as a PNG`,
      )
      const Flat = Video.view({ name: "Flat", view: (h) => h.image.source(Bright) })
      expect((yield* Effect.flip(using(VideoUI.prerender(Flat, {}, frame)))).message).toBe(
        `Image "Bright" is an HDR, light for a 3D sky that h.image can't draw: give it to a world's sky as its panorama, or export it as a PNG`,
      )
    }),
  ).pipe(Effect.provide(services)),
)
