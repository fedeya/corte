import { source as spaceSource } from "../src/internal/space-source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Assets, Pixels, Scene, Space, Video, VideoUI } from "corte-video"
import { fonts, skia, services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId, Using, UseId } from "../src/internal/sources.ts"

// Materials, lamps, glass, toon and outlines, the sky, low fog, bloom, rays, 3D text and the
// frame's own textures: each against a picture drawn with it and without it.

const inter = new URL("../../../examples/cuadro/assets/fonts/Inter-Bold.otf", import.meta.url)

const World = spaceSource("World", {
  meshes: {
    floor: Space.plane({ width: 40, height: 40 }),
    ball: Space.sphere({ radius: 0.5, segments: 48, rings: 24 }),
    cube: Space.box(),
    card: Space.plane({ width: 2, height: 2 }),
  },
})

const drawn = (shot: Space.World | Space.Exposures, inputs: Pixels.Inputs = new Map(), size = 100) =>
  Effect.gen(function* () {
    const canvas = { width: size, height: size, rgba: new Uint8Array(size * size * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, shot, inputs)
    const at = (x: number, y: number) => [...canvas.rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]
    const brightness = (x: number, y: number) => {
      const [r = 0, g = 0, b = 0] = at(x, y)
      return r + g + b
    }
    const total = () => canvas.rgba.reduce((sum, value, index) => (index % 4 === 3 ? sum : sum + value), 0)
    return { canvas, at, brightness, total }
  })

const front: Space.Camera = { position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "perspective", fov: 30 } }

it.effect.skipIf(!spaceReady)(
  "shines: smooth metal shows the sky round it, in its own color; no material stays matte",
  () =>
    Effect.gen(function* () {
      const world = (material?: Space.Material): Space.World => ({
        camera: front,
        light: { direction: [0, 0, 1], ambient: 0.3 },
        sky: { kind: "gradient", zenith: "#0000FF", horizon: "#0000FF", ground: "#0000FF" },
        things: [{ mesh: "ball", color: "#FFFFFF", scale: 2, ...(material === undefined ? {} : { material }) }],
      })
      const matte = yield* drawn(world())
      const metal = yield* drawn(world({ roughness: 0.05, metalness: 1 }))
      // Near its rim, the metal sphere is the blue it reflects; the matte one isn't.
      const [, , matteBlue = 0] = matte.at(50, 20)
      const [red = 0, , blue = 0] = metal.at(50, 20)
      expect(blue).toBeGreaterThan(red + 60)
      expect(blue).toBeGreaterThan(matteBlue)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "lacquers: a clear coat glints and reflects the sky over a rough color, more at its rim; none without strength",
  () =>
    Effect.gen(function* () {
      const world = (material?: Space.Material): Space.World => ({
        camera: front,
        light: { direction: [0, 0, 1], ambient: 0.3 },
        sky: { kind: "gradient", zenith: "#0000FF", horizon: "#0000FF", ground: "#0000FF" },
        things: [{ mesh: "ball", color: "#FF0000", scale: 2, ...(material === undefined ? {} : { material }) }],
      })
      const rough = yield* drawn(world({ roughness: 1 }))
      const coated = yield* drawn(world({ roughness: 1, coat: {} }))
      const none = yield* drawn(world({ roughness: 1, coat: { strength: 0 } }))
      // A coat doesn't make what's under it shine: on matte, without strength, it's as if absent.
      const matte = yield* drawn(world())
      expect((yield* drawn(world({ coat: { strength: 0 } }))).canvas.rgba).toEqual(matte.canvas.rgba)
      const [, , matteBlue = 0] = matte.at(50, 14)
      const [, , varnishedBlue = 0] = (yield* drawn(world({ coat: {} }))).at(50, 14)
      expect(varnishedBlue).toBeGreaterThan(matteBlue + 25)
      // At its middle, facing the sun, the coat's sharp glint is white over the red.
      const [, roughGreen = 0] = rough.at(50, 50)
      const [, coatedGreen = 0] = coated.at(50, 50)
      expect(coatedGreen).toBeGreaterThan(roughGreen + 60)
      // At its rim it reflects the blue sky, and hides more of the red under it.
      const [roughRed = 0, , roughBlue = 0] = rough.at(50, 14)
      const [coatedRed = 0, , coatedBlue = 0] = coated.at(50, 14)
      expect(coatedBlue).toBeGreaterThan(roughBlue + 25)
      expect(coatedRed).toBeLessThan(roughRed - 8)
      // Away from both, the red shows through almost as it was.
      const [red = 0, , blue = 0] = coated.at(50, 30)
      expect(red).toBeGreaterThan(blue + 100)
      expect(none.canvas.rgba).toEqual(rough.canvas.rgba)
      // Its own glow is under the coat too: lit from behind, the rim's red is dimmer coated.
      const glowing = (material: Space.Material): Space.World => ({
        ...world(material),
        light: { direction: [0, 0, -1], ambient: 0 },
      })
      const [glowRed = 0] = (yield* drawn(glowing({ emission: 1 }))).at(50, 14)
      const [coatedGlowRed = 0] = (yield* drawn(glowing({ emission: 1, coat: {} }))).at(50, 14)
      // A sixth less light at the rim; sRGB spaces bright values closely, so 17 levels of 255.
      expect(coatedGlowRed).toBeLessThan(glowRed - 12)
      // Lit from exactly behind, seen head on, there's no glint, coat or not, and the glow shows.
      const behind = (material: Space.Material): Space.World => ({
        ...glowing(material),
        camera: { position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "orthographic", height: 3 } },
      })
      for (const material of [
        { emission: 1, coat: {} },
        { emission: 1, roughness: 0.3, coat: {} },
      ]) {
        const [red = 0, green = 0] = (yield* drawn(behind(material))).at(50, 50)
        expect(red).toBeGreaterThan(200)
        expect(green).toBeLessThan(20)
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("glows in its own color, lit or not, and blooms past the threshold", () =>
  Effect.gen(function* () {
    const world = (bloom: boolean): Space.World => ({
      camera: front,
      light: { direction: [0, 0, 1], ambient: 0 },
      background: "#000000",
      things: [{ mesh: "cube", color: "#FF2020", scale: [1.5, 0.2, 0.2], material: { emission: 4 } }],
      ...(bloom ? { bloom: { strength: 1, threshold: 1, radius: 10 } } : {}),
    })
    const plain = yield* drawn(world(false))
    const bloomed = yield* drawn(world(true))
    expect(plain.at(50, 50)[0]).toBe(255)
    // Above the bar, the glow.
    expect(bloomed.at(50, 40)[0] ?? 0).toBeGreaterThan((plain.at(50, 40)[0] ?? 0) + 20)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lets what's behind glass show through, and a clear thing casts a light shadow", () =>
  Effect.gen(function* () {
    const world = (opacity: number): Space.World => ({
      camera: front,
      light: { direction: [0, 0, 1], ambient: 1 },
      background: "#000000",
      things: [
        { mesh: "cube", position: [0, 0, -1], color: "#FF0000" },
        { mesh: "ball", position: [0, 0, 1], color: "#FFFFFF", material: { opacity, roughness: 0.2 } },
      ],
    })
    const [r = 0, g = 0] = (yield* drawn(world(0.3))).at(50, 50)
    expect(r).toBeGreaterThan(g + 80)
    const [r2 = 0, g2 = 0] = (yield* drawn(world(1))).at(50, 50)
    expect(Math.abs(r2 - g2)).toBeLessThan(40)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "lights things with lamps in their color, and a spot's shadow falls behind what it lights",
  () =>
    Effect.gen(function* () {
      const above: Space.Camera = {
        position: [0, 10, 0.001],
        target: [0, 0, 0],
        projection: { kind: "orthographic", height: 8 },
      }
      const floor: Space.Thing = { mesh: "floor", rotation: [-90, 0, 0], color: "#FFFFFF", shadow: false }
      const dark = { direction: [0, 1, 0], ambient: 0, color: "#000000" } as const
      const lit = yield* drawn({
        camera: above,
        light: dark,
        lights: [{ kind: "point", position: [-2, 1, 0], color: "#FF0000", intensity: 2, range: 3 }],
        things: [floor],
      })
      const [r = 0, g = 0] = lit.at(25, 50)
      expect(r).toBeGreaterThan(g + 100)
      expect(lit.brightness(90, 50)).toBe(0)
      const spot = yield* drawn({
        camera: above,
        light: dark,
        lights: [
          {
            kind: "spot",
            position: [-3, 2, 0],
            target: [1, 0, 0],
            color: "#FFFFFF",
            range: 12,
            angle: 80,
            shadow: true,
          },
        ],
        things: [floor, { mesh: "cube", position: [-1, 0.5, 0], color: "#FFFFFF" }],
      })
      // Lit beside the cube; in its shadow beyond it.
      expect(spot.brightness(62, 30)).toBeGreaterThan(spot.brightness(62, 50) + 100)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lights a toon material in bands, and outlines what ends and what turns", () =>
  Effect.gen(function* () {
    const world = (toon: boolean): Space.World => ({
      camera: front,
      light: { direction: [-1, 1, 1], ambient: 0.3 },
      background: "#FFFFFF",
      things: [{ mesh: "ball", color: "#FFFFFF", scale: 2, ...(toon ? { material: { toon: 2 } } : {}) }],
      ...(toon ? { outline: { color: "#000000", width: 2 } } : {}),
    })
    // How often the light changes across the ball: from pixel to pixel when smooth, only between
    // bands when toon.
    const steps = (picture: { readonly brightness: (x: number, y: number) => number }) =>
      Array.from({ length: 49 }, (_, k) => picture.brightness(25 + k, 50) !== picture.brightness(26 + k, 50)).filter(
        Boolean,
      ).length
    const smooth = yield* drawn(world(false))
    const toon = yield* drawn(world(true))
    expect(steps(toon)).toBeLessThan(steps(smooth) / 2)
    // The rim of the ball, dark.
    const rim = Array.from({ length: 30 }, (_, k) => toon.brightness(k + 5, 50))
    expect(Math.min(...rim)).toBeLessThan(80)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws the sky where nothing covers, the sun in it, and fog that lies low", () =>
  Effect.gen(function* () {
    const camera: Space.Camera = {
      position: [0, 1, 6],
      target: [0, 1, 0],
      projection: { kind: "perspective", fov: 60 },
    }
    const sky = yield* drawn({
      camera,
      light: { direction: [0, 0.3, -1] },
      sky: { kind: "gradient", zenith: "#0000FF", horizon: "#FFFF00", ground: "#00FF00", sun: { size: 4 } },
      things: [],
    })
    const [r = 0, , b = 0] = sky.at(5, 2)
    expect(b).toBeGreaterThan(r)
    // The sun, ahead and a little up: white.
    const sun = Space.project(camera, { x: 0, y: 0, width: 100, height: 100 }, [0, 1 + 6 * 0.3 * 10, -60])
    const [sr = 0, sg = 0, sb = 0] = sky.at(Math.round(sun?.x ?? 50), Math.round(sun?.y ?? 0))
    expect(Math.min(sr, sg, sb)).toBeGreaterThan(200)
    const pillar = yield* drawn({
      camera: { position: [0, 2, 12], target: [0, 2, 0], projection: { kind: "perspective", fov: 40 } },
      light: { direction: [0, 0, 1], ambient: 1 },
      background: "#000000",
      fog: { color: "#FF0000", near: 0, far: 12, height: { base: 0, falloff: 1 } },
      things: [{ mesh: "cube", position: [0, 2, 0], scale: [1, 4, 1], color: "#0000FF" }],
    })
    // Low on the pillar the fog's red; high up, the pillar's blue.
    const [lowRed = 0] = pillar.at(50, 65)
    const [highRed = 0] = pillar.at(50, 30)
    expect(lowRed).toBeGreaterThan(highRed + 40)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("sends rays of sunlight past what stands in front of the sun", () =>
  Effect.gen(function* () {
    const world = (rays: boolean): Space.World => ({
      camera: { position: [0, 0, 6], target: [0, 0, 0], projection: { kind: "perspective", fov: 60 } },
      light: { direction: [0, 0, -1], ambient: 0.2 },
      sky: { kind: "gradient", zenith: "#203040", horizon: "#203040", ground: "#203040", sun: { size: 8, glow: 2 } },
      things: [{ mesh: "cube", scale: [1.5, 1.5, 0.2], color: "#202020" }],
      ...(rays ? { rays: { strength: 1 } } : {}),
    })
    const plain = yield* drawn(world(false))
    const rayed = yield* drawn(world(true))
    expect(rayed.total()).toBeGreaterThan(plain.total() * 1.02)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("makes text solid from a font's outlines, the hole in a letter left open", () =>
  Effect.gen(function* () {
    const { lit, at } = yield* Effect.gen(function* () {
      const face = Assets.font("Inter Bold", inter)
      const Title = Space.view({
        name: "Title",
        view: (h) =>
          h.world
            .camera({ position: [0, 0.35, 5], target: [0, 0.35, 0], projection: { kind: "orthographic", height: 1 } })
            .environment({ light: { direction: [0, 0, 1], ambient: 1 } })
            .children(h.text.geometry({ font: face }).children("O")),
      })
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Title(h, {})) })
      const { loaded, look } = yield* skia(fonts)
      const { scene } = yield* VideoUI.prerender(Shot, {}, { width: 200, height: 100 }).pipe(
        Effect.provideService(Using, loaded[UseId]),
      )
      const { pixels } = yield* look(scene)
      const at = (x: number, y: number) => pixels[(y * 200 + x) * 4 + 3] ?? 0
      let count = 0
      for (let index = 3; index < pixels.length; index += 4) if ((pixels[index] ?? 0) > 0) count++
      return { lit: count, at }
    })
    expect(lit).toBeGreaterThan(1000)
    // The "O"'s ring, and the hole it leaves open.
    expect(at(70, 50)).toBe(255)
    expect(at(100, 50)).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("paints a thing with a texture the frame gives the source, by name", () =>
  Effect.gen(function* () {
    const green = {
      width: 2,
      height: 2,
      rgba: Uint8Array.from({ length: 16 }, (_, index) => [0, 255, 0, 255][index % 4] ?? 0),
    }
    const { at } = yield* drawn(
      {
        camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 2 } },
        light: { direction: [0, 0, 1], ambient: 1 },
        things: [{ mesh: "card", color: "#FFFFFF", texture: "screen" }],
      },
      new Map([["screen", green]]),
    )
    expect(at(50, 50)).toEqual([0, 255, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("draws a pixels node's inputs before its source, and hands them over by name", () =>
  Effect.gen(function* () {
    const seen: Array<string> = []
    const Mirror = Pixels.source("Mirror", {
      params: Scene.Viewport,
      draw: ({ width, height, rgba }, _params, inputs) => {
        const input = inputs.get("in")
        seen.push(`${input?.width}x${input?.height}`)
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const from =
              (Math.floor((y * (input?.height ?? 1)) / height) * (input?.width ?? 1) +
                Math.floor((x * (input?.width ?? 1)) / width)) *
              4
            rgba.set(input?.rgba.subarray(from, from + 4) ?? [0, 0, 0, 0], (y * width + x) * 4)
          }
        }
      },
    })
    const { look } = yield* skia({ ...fonts, sources: [Mirror] })
    const { pixels } = yield* look(
      Scene.Frame({
        width: 40,
        height: 20,
        root: Scene.Group({
          children: [
            {
              _tag: "Pixels",
              at: { x: 0, y: 0 },
              ...Mirror.with({ width: 1, height: 1 }),
              width: 40,
              height: 20,
              inputs: [
                {
                  name: "in",
                  width: 4,
                  height: 2,
                  children: [
                    Scene.Rect({ at: { x: 0, y: 0 }, width: 2, height: 2, fill: "#FF0000" }),
                    Scene.Rect({ at: { x: 2, y: 0 }, width: 2, height: 2, fill: "#0000FF" }),
                  ],
                },
              ],
            },
          ],
        }),
      }),
    )
    expect(seen.length).toBeGreaterThan(0)
    expect(new Set(seen)).toEqual(new Set(["4x2"]))
    expect([pixels[(10 * 40 + 5) * 4], pixels[(10 * 40 + 5) * 4 + 2]]).toEqual([255, 0])
    expect([pixels[(10 * 40 + 35) * 4], pixels[(10 * 40 + 35) * 4 + 2]]).toEqual([0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "unlit: shows its color as it is, in the dark, by a lamp or crowded, and glows on top",
  () =>
    Effect.gen(function* () {
      const world = (material: Space.Material, extra: Partial<Space.World> = {}): Space.World => ({
        camera: front,
        light: { direction: [1, 0, 0.1], ambient: 0 },
        background: "#000000",
        things: [
          { mesh: "card", color: "#FF8040", scale: 2, material },
          // Standing on the card's right, close enough to crowd it.
          { mesh: "cube", color: "#FFFFFF", position: [0.9, 0, 0.45], scale: 0.8 },
        ],
        ...extra,
      })
      const lit = yield* drawn(world({}))
      const flat = yield* drawn(world({ unlit: true }))
      const crowded = yield* drawn(
        world(
          { unlit: true },
          {
            occlusion: { radius: 1, strength: 1 },
            lights: [{ kind: "point", position: [0, 0, 1], color: "#00FF00", intensity: 4, range: 5 }],
          },
        ),
      )
      const glowing = yield* drawn(world({ unlit: true, emission: 1 }))
      expect(lit.brightness(30, 50)).toBeLessThan(200)
      expect(flat.at(30, 50).slice(0, 3)).toEqual([255, 128, 64])
      expect(crowded.at(30, 50).slice(0, 3)).toEqual([255, 128, 64])
      // Right beside the cube, where occlusion would darken a lit card.
      expect(crowded.at(64, 50).slice(0, 3)).toEqual([255, 128, 64])
      // Glowing as much again: twice the light of 128 and 64, which, encoded as sRGB, is 176 and 90.
      const [, green = 0, blue = 0] = glowing.at(30, 50)
      expect([green, blue]).toEqual([176, 90])
    }).pipe(Effect.provide(services)),
)

it("places a thing's own points in the world, through its groups, as the source does", () => {
  const group: Space.Group = { position: [10, 0, 0], rotation: [0, 90, 0], things: [] }
  const thing: Space.Thing = { mesh: "cube", color: "#FFFFFF", position: [0, 1, 0], scale: 2 }
  const toWorld = Space.placement([group, thing])
  // (1, 0, 0) is scaled to 2, lifted to y 1, then turned a quarter round y to -z, then moved 10 along x.
  const [x, y, z] = toWorld([1, 0, 0])
  expect(x).toBeCloseTo(10)
  expect(y).toBeCloseTo(1)
  expect(z).toBeCloseTo(-2)
  expect(Space.placement([])([1, 2, 3])).toEqual([1, 2, 3])
})
