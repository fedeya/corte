import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { KHRMaterialsTransmission, KHRMaterialsVolume } from "@gltf-transform/extensions"
import { Effect } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services } from "../../../tests/support.ts"
import { model } from "../../../tests/fixtures/gltf-surfaces.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

// A material's volume: what's seen through it dimmed by as much of it as each pixel sees through,
// measured to its far side or to what's solid behind it, and lit where it scatters.

const slab = Space.box({ width: 2, height: 2, depth: 0.5 })
const meshes = {
  slab,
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

const size = 64
const drawn = (shot: Space.World, source: typeof World = World) =>
  Effect.gen(function* () {
    const canvas = { width: size, height: size, rgba: new Uint8Array(size * size * 4) }
    yield* (yield* source[PrepareId]).fill(canvas, shot)
    const at = (x: number, y: number) => [...canvas.rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]
    return { at }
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
    const once = (yield* drawn(through("slab", { volume: { color, distance: 0.5 } }))).at(32, 32)
    // Twice as deep, twice through.
    const twice = (yield* drawn(through("slab", { volume: { color, distance: 0.25 } }))).at(32, 32)
    // Two slabs in one mesh, each half a unit deep: as much as the one at a quarter.
    const pair = (yield* drawn(through("pair", { volume: { color, distance: 0.5 } }))).at(32, 32)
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
    const material = { volume: { color, distance: 1 } }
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
    const plain = (yield* drawn(through("slab", { volume: { color: "#FFFFFF" } }))).at(32, 32)
    const tinted = (yield* drawn({
      ...through("slab", { volume: { color: "#FFFFFF" } }),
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
            volume: { color: "#2E8C8A", distance: 1, ...(scatter === undefined ? {} : { scatter }) },
          },
        },
      ],
    })
    const bright = (pixel: ReadonlyArray<number>) => linear(pixel[0]!) + linear(pixel[1]!) + linear(pixel[2]!)
    const unlit = (yield* drawn(sea(undefined, 4))).at(32, 32)
    const shallow = (yield* drawn(sea("#0E4F5C", 0.1))).at(32, 32)
    const deep = (yield* drawn(sea("#0E4F5C", 4))).at(32, 32)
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
      through("ball", { ior: 1.35, roughness: 0.1, volume: { color: "#8A0010", distance: 0.5 } }, 3),
    )).at
    // Its middle sees through two units of it, its rim through little.
    expect(linear(ball(32, 32)[0]!)).toBeLessThan(linear(ball(32, 6)[0]!))
    expect(ball(32, 32)[0]!).toBeGreaterThan(ball(32, 32)[1]!)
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

it.effect("inspects a volume as its setters merge it, and whether light reaches it", () =>
  Effect.gen(function* () {
    const blood = h.sphere.material({ volume: { color: "#5A0008", distance: 0.002 } })
    const film = yield* prepare(
      h.world
        .camera(front)
        .children(
          blood.material({ volume: { scatter: "#4A0006" } }),
          h.box.material({ transmission: 0, volume: { color: "#336699" } }),
        ),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.optics ?? [])).toMatchObject([
      {
        transmission: 1,
        volume: { color: "#5A0008", distance: 0.002, scatter: "#4A0006", forward: 0 },
        effectiveVolume: true,
      },
      { transmission: 0, volume: { color: "#336699", distance: 1, forward: 0 }, effectiveVolume: false },
    ])
  }).pipe(Effect.provide(services)),
)

it("refuses keys a volume doesn't have", () => {
  // @ts-expect-error a volume has no density
  h.sphere.material({ volume: { color: "#336699", density: 3 } })
  // @ts-expect-error its forwardness is `forward`
  h.sphere.material({ volume: { scatter: "#336699", anisotropy: 0.5 } })
})
