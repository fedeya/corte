import { packedGrid } from "../src/engine/surfaces.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { encode } from "../../core/src/assets/png.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"
import { model, display, paint, rubber, lights, lacquer, strip, png } from "../../../tests/fixtures/gltf-surfaces.ts"

it.effect.skipIf(!spaceReady)("repaints a black display without losing its picture or vertex paint", () =>
  Effect.gen(function* () {
    const panel = yield* model(display)
    const shaded = yield* model(display, { painted: 0 })
    const built = Space.combine([{ mesh: Space.plane(), color: "red", name: "Display" }])
    const drawer = yield* spaceSource("Monitor", {
      meshes: { panel, shaded, built, combined: Space.combine([{ mesh: shaded }]) },
      textures: { face: strip([0, 255, 0, 255]) },
    })[PrepareId]
    const draw = Effect.fnUntraced(function* (thing: Space.Thing) {
      const canvas = { width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) }
      yield* drawer.fill(canvas, {
        camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 3 } },
        things: [thing],
      })
      const at = (8 * 16 + 8) * 4
      return Array.from(canvas.rgba.subarray(at, at + 4))
    })
    const face = { Display: { texture: "face" } }
    const white = { Display: { color: "white", texture: "face" } }
    expect(yield* draw({ mesh: "panel", materials: face })).toEqual([0, 0, 0, 255])
    expect(yield* draw({ mesh: "panel", color: "white" })).toEqual([0, 0, 255, 255])
    expect(yield* draw({ mesh: "panel", color: "white", materials: face })).toEqual([0, 255, 0, 255])
    expect(yield* draw({ mesh: "panel", color: "red", materials: white })).toEqual([0, 255, 0, 255])
    for (const mesh of ["shaded", "combined"]) {
      expect(yield* draw({ mesh, materials: white })).toEqual([0, 137, 0, 255])
    }
    expect(yield* draw({ mesh: "built", materials: { Display: { color: "blue", unlit: true } } })).toEqual([
      0, 0, 255, 255,
    ])
    expect(yield* draw({ mesh: "panel" })).toEqual([0, 0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it("combines parts keeping each one's pictures and sides", () => {
  const card: Space.Mesh = Space.plane({ width: 2, height: 2 })
  const box = Space.box()
  const pictured: Space.Mesh = {
    ...card,
    surfaces: [{ triangles: 2, image: paint, glow: [0, 1, 0], glowMap: lights, alpha: "blend" }],
  }
  // Both sides only where a part's mesh is, said in its material: the card, not the box.
  expect(Space.combine([{ mesh: box }, { mesh: pictured, name: "Sign" }])).toMatchObject({
    surfaces: [
      { triangles: 12 },
      {
        triangles: 2,
        name: "Sign",
        image: paint,
        glow: [0, 1, 0],
        glowMap: lights,
        alpha: "blend",
        material: { doubleSided: true },
      },
    ],
  })
  expect(Space.combine([{ mesh: box }, { mesh: pictured }]).doubleSided).toBeUndefined()
  // Every part on both sides: the whole is, and no surface needs to say it.
  const cards = Space.combine([{ mesh: card }, { mesh: card, position: [0, 0, 1] }])
  expect(cards.doubleSided).toBe(true)
  expect(cards.surfaces).toBeUndefined()
  // A surface whose material says its own sides keeps them, and so does a part's material.
  const oneSided: Space.Mesh = { ...card, surfaces: [{ triangles: 2, material: { doubleSided: false } }] }
  expect(Space.combine([{ mesh: card }, { mesh: oneSided }]).surfaces).toEqual([
    { triangles: 2 },
    { triangles: 2, material: { doubleSided: false } },
  ])
  expect(Space.combine([{ mesh: box }, { mesh: card, material: { doubleSided: false } }]).surfaces).toEqual([
    { triangles: 12 },
    { triangles: 2, material: { doubleSided: false } },
  ])
  // A coat a part says is its coat, as a thing's is: its surfaces' coat maps no longer scale it.
  const lacquered: Space.Mesh = {
    ...card,
    surfaces: [{ triangles: 2, coatMap: lights, coatRoughnessMap: lacquer, material: { coat: {} } }],
  }
  const surfaceOf = (coat: NonNullable<Space.Material["coat"]>) =>
    Space.combine([{ mesh: lacquered, material: { coat } }]).surfaces?.[0]
  expect(surfaceOf({ strength: 1 })).toMatchObject({ coatRoughnessMap: lacquer })
  expect(surfaceOf({ strength: 1 })?.coatMap).toBeUndefined()
  expect(surfaceOf({ roughness: 0.2 })).toMatchObject({ coatMap: lights })
  expect(surfaceOf({ roughness: 0.2 })?.coatRoughnessMap).toBeUndefined()
  expect(surfaceOf({})).toMatchObject({ coatMap: lights, coatRoughnessMap: lacquer })
})

it.effect.skipIf(!spaceReady)(
  "draws each surface's own picture, glow, coat, alpha and sides as it says, and matte when a thing says",
  () =>
    Effect.gen(function* () {
      const card: Space.Mesh = Space.plane({ width: 2, height: 2 })
      const made = (surface: Omit<Space.Surface, "triangles">, mesh: Space.Mesh = card): Space.Mesh => ({
        ...mesh,
        surfaces: [{ triangles: 2, ...surface }],
      })
      // Two cards side by side, each its own picture, the left at x -1 and the right at 1.
      const painted = Space.combine([
        { mesh: made({ image: paint }), position: [-1, 0, 0] },
        { mesh: made({ image: rubber }), position: [1, 0, 0] },
      ])
      const lacquerPaint = { roughness: 0.6, coat: { strength: 1, roughness: 0.8 } }
      const packed = png([255, 128, 0, 255], [0, 128, 0, 255])
      const onePixel = encode({ width: 1, height: 1, rgba: new Uint8Array([0, 128, 0, 255]) })
      const half = png([255, 0, 0, 255], [255, 0, 0, 100])
      const worn = png([0, 40, 255, 255])
      const World = spaceSource("Surfaced", {
        meshes: {
          card,
          painted,
          glowing: made({ glow: [0, 1, 0] }),
          mapped: made({ glow: [0, 1, 0], glowMap: lights }),
          coated: made({ coatMap: lights, material: { roughness: 0.6, coat: { strength: 1 } } }),
          shared: made({ coatMap: packed, coatRoughnessMap: packed, material: lacquerPaint }),
          separate: made({ coatMap: lights, coatRoughnessMap: lacquer, material: lacquerPaint }),
          differentSizes: made({ coatMap: lights, coatRoughnessMap: onePixel, material: lacquerPaint }),
          roughCoat: made({
            coatRoughnessMap: lights,
            material: { roughness: 0.6, coat: { strength: 1, roughness: 0.8 } },
          }),
          cut: made({ image: half }),
          opaque: made({ image: half, alpha: "opaque" }),
          lower: made({ image: half, alpha: { cutoff: 0.3 } }),
          full: made({ image: half, alpha: { cutoff: 1 } }),
          blended: made({ image: half, alpha: "blend" }),
          faint: made({ image: png([255, 0, 0, 4]), alpha: "blend" }),
          oneSided: made({ name: "Leaf", material: { doubleSided: false } }),
          twoSided: made({ material: { doubleSided: true } }, { ...card, doubleSided: false }),
          shiny: made({
            name: "Paint",
            roughnessMap: worn,
            metalnessMap: worn,
            material: { roughness: 0.3, metalness: 1 },
          }),
        },
        textures: { green: strip([0, 255, 0, 255]) },
      })
      const drawer = yield* World[PrepareId]
      // Ten pixels a unit, the card's middle at x 40, row 20: its left half at 33, its right at 46.
      // Lit by a sun and a sky, or in the dark before nothing, where what isn't drawn is clear.
      const draw = (
        thing: Space.Thing,
        {
          z = 6,
          lit = true,
          antialias = true,
        }: { readonly z?: number; readonly lit?: boolean; readonly antialias?: boolean } = {},
      ) =>
        Effect.gen(function* () {
          const canvas = { width: 80, height: 40, rgba: new Uint8Array(80 * 40 * 4) }
          yield* drawer.fill(canvas, {
            antialias,
            camera: { position: [0, 0, z], target: [0, 0, 0], projection: { kind: "orthographic", height: 4 } },
            ...(lit
              ? {
                  light: { direction: [0, 0.3, 1], ambient: 0.3 },
                  sky: { kind: "gradient", zenith: "#3060FF", horizon: "#FFFFFF", ground: "#202020" },
                }
              : { light: { direction: [0, 0, -1], ambient: 0 } }),
            things: [thing],
          })
          const at = (x: number) => [...canvas.rgba.subarray((20 * 80 + x) * 4, (20 * 80 + x) * 4 + 4)]
          return { at, rgba: canvas.rgba }
        })
      const near = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
        a.every((value, index) => Math.abs(value - (b[index] ?? 0)) <= 1)

      // Each card its own picture, as it is when unlit; a thing's texture over both.
      const flat = { unlit: true } as const
      const pictures = yield* draw({ mesh: "painted", color: "#FFFFFF", material: flat })
      expect([pictures.at(30), pictures.at(50)]).toEqual([
        [255, 0, 0, 255],
        [0, 0, 255, 255],
      ])
      const textured = yield* draw({ mesh: "painted", color: "#FFFFFF", texture: "green", material: flat })
      expect([textured.at(30), textured.at(50)]).toEqual([
        [0, 255, 0, 255],
        [0, 255, 0, 255],
      ])

      // A red thing glows in its surface's green, at 1 unless its emission says, by its glow map.
      const dark = { lit: false }
      expect((yield* draw({ mesh: "glowing", color: "#FF0000" }, dark)).at(40)).toEqual([0, 255, 0, 255])
      expect((yield* draw({ mesh: "glowing", color: "#FF0000", material: { emission: 0.5 } }, dark)).at(40)).toEqual([
        0, 188, 0, 255,
      ])
      const mapped = yield* draw({ mesh: "mapped", color: "#FF0000" }, dark)
      expect([mapped.at(33), mapped.at(46)]).toEqual([
        [0, 255, 0, 255],
        [0, 0, 0, 255],
      ])
      // Unlit, it glows on top of its color.
      expect((yield* draw({ mesh: "glowing", color: "#FF0000", material: flat }, dark)).at(40)).toEqual([
        255, 255, 0, 255,
      ])

      // A coat by its map: all of it on the left, none on the right, unless a thing says how much.
      const coat = (strength: number) =>
        draw({ mesh: "card", color: "#C04020", material: { roughness: 0.6, coat: { strength } } })
      const [full, none] = [yield* coat(1), yield* coat(0)]
      const coated = yield* draw({ mesh: "coated", color: "#C04020" })
      expect(near(coated.at(33), full.at(33))).toBe(true)
      expect(near(coated.at(46), none.at(46))).toBe(true)
      expect(near(full.at(46), none.at(46))).toBe(false)
      const said = yield* draw({ mesh: "coated", color: "#C04020", material: { coat: { strength: 1 } } })
      expect(near(said.at(46), full.at(46))).toBe(true)
      // Its roughness by its map, times the coat's own.
      const rough = (roughness: number) =>
        draw({ mesh: "card", color: "#C04020", material: { roughness: 0.6, coat: { strength: 1, roughness } } })
      const roughCoat = yield* draw({ mesh: "roughCoat", color: "#C04020" })
      expect(near(roughCoat.at(33), (yield* rough(0.8)).at(33))).toBe(true)
      expect(near(roughCoat.at(46), (yield* rough(0)).at(46))).toBe(true)

      // The two channels must give the same coat whether the maps share an image or arrive separately.
      const shared = yield* draw({ mesh: "shared", color: "#C04020" })
      for (const mesh of ["separate", "differentSizes"]) {
        expect((yield* draw({ mesh, color: "#C04020" })).rgba).toEqual(shared.rgba)
      }
      expect(near(shared.at(33), (yield* rough((0.8 * 128) / 255)).at(33))).toBe(true)
      expect(near(shared.at(46), none.at(46))).toBe(true)

      // A picture's alpha below the cutoff cuts it out: at half by default, not at all when opaque,
      // and all of it but what's fully opaque at 1, which is all there, as without antialiasing.
      const alpha = (mesh: string, antialias = true) =>
        Effect.map(draw({ mesh, color: "#FFFFFF", material: flat }, { ...dark, antialias }), ({ at }) => [
          at(33)[3],
          at(46)[3],
        ])
      expect(yield* alpha("cut")).toEqual([255, 0])
      expect(yield* alpha("opaque")).toEqual([255, 255])
      expect(yield* alpha("lower")).toEqual([255, 255])
      expect(yield* alpha("full")).toEqual([255, 0])
      expect(yield* alpha("full", false)).toEqual([255, 0])
      // Blended, it lets light through where its alpha is below 1.
      const [solid = 0, through = 0] = yield* alpha("blended")
      expect(solid).toBe(255)
      expect(through).toBeGreaterThan(70)
      expect(through).toBeLessThan(130)
      // However little of it shows, some does.
      expect((yield* alpha("faint"))[0]).toBeGreaterThan(0)
      // And what it reflects shows only as much: a metal that's barely there is the color the same
      // metal is where it's solid, only less of it, not lit up by a shine it no longer has.
      const metal = (mesh: string, x: number) =>
        Effect.map(draw({ mesh, color: "#FFFFFF", material: { metalness: 1, roughness: 0.4 } }, dark), ({ at }) =>
          at(x).slice(0, 3),
        )
      const [solidMetal, faintMetal] = [yield* metal("blended", 33), yield* metal("faint", 40)]
      expect(faintMetal.every((value, channel) => Math.abs(value - (solidMetal[channel] ?? 0)) <= 4)).toBe(true)
      // Faded by a thing's opacity, each reads its alpha as it says: a cutout stays cut where it was
      // and whole where it wasn't, an opaque one reads none, and only a blended one lets it through.
      const faded = (mesh: string) =>
        Effect.map(
          draw({ mesh, color: "#FFFFFF", material: { unlit: true, opacity: 0.5 } }, dark),
          ({ at }) => [at(33)[3] ?? 0, at(46)[3] ?? 0] as const,
        )
      const [fadedSolid, fadedCut] = yield* faded("cut")
      expect(fadedSolid).toBeGreaterThan(0)
      expect(fadedCut).toBe(0)
      for (const whole of ["opaque", "lower"]) {
        const [left, right] = yield* faded(whole)
        expect(right).toBe(left)
      }
      const [fadedLeft, fadedThrough] = yield* faded("blended")
      expect(fadedThrough).toBeLessThan(fadedLeft)

      // Its sides as its surface's material says, over its mesh, and a thing's material over both,
      // all of it or a part by name.
      const seen = (mesh: string, z: number, more: Pick<Space.Thing, "material" | "materials"> = {}) =>
        Effect.map(draw({ mesh, color: "#FFFFFF", ...more }, { z, lit: false }), ({ at }) => at(40)[3])
      expect(yield* seen("oneSided", 6)).toBe(255)
      expect(yield* seen("oneSided", -6)).toBe(0)
      expect(yield* seen("twoSided", -6)).toBe(255)
      expect(yield* seen("oneSided", -6, { material: { doubleSided: true } })).toBe(255)
      expect(yield* seen("oneSided", -6, { materials: { Leaf: { doubleSided: true } } })).toBe(255)
      expect(yield* seen("twoSided", -6, { material: { doubleSided: false } })).toBe(0)
      expect(yield* seen("card", -6)).toBe(255)
      expect(yield* seen("card", -6, { material: { doubleSided: false } })).toBe(0)
      // Two things of one mesh in one frame, each its own way.
      const pair = { width: 80, height: 40, rgba: new Uint8Array(80 * 40 * 4) }
      yield* drawer.fill(pair, {
        camera: { position: [0, 0, -6], target: [0, 0, 0], projection: { kind: "orthographic", height: 4 } },
        light: { direction: [0, 0, 1], ambient: 0 },
        things: [
          { mesh: "oneSided", color: "#FFFFFF", position: [1.5, 0, 0] },
          { mesh: "oneSided", color: "#FFFFFF", position: [-1.5, 0, 0], material: { doubleSided: true } },
        ],
      })
      // Seen from behind, the camera's right is the world's -x.
      const alphaAt = (x: number) => pair.rgba[(20 * 80 + x) * 4 + 3]
      expect([alphaAt(25), alphaAt(55)]).toEqual([0, 255])

      // Matte, whatever else says it shines: as a card with no material at all.
      const matte = (yield* draw({ mesh: "card", color: "#C04020" })).rgba
      expect((yield* draw({ mesh: "shiny", color: "#C04020" })).rgba).not.toEqual(matte)
      expect((yield* draw({ mesh: "shiny", color: "#C04020", material: { matte: true } })).rgba).toEqual(matte)
      expect((yield* draw({ mesh: "shiny", color: "#C04020", materials: { Paint: { matte: true } } })).rgba).toEqual(
        matte,
      )
      // A misspelled part fails with an error of its own, naming the parts there are.
      const misspelled = yield* Effect.flip(draw({ mesh: "shiny", color: "#C04020", materials: { Pain: {} } }))
      expect(misspelled.reason).toMatchObject({
        _tag: "InvalidPartError",
        at: "things[0].materials",
        field: "materials",
        named: "Pain",
      })
      expect(misspelled.message).toContain(`its surfaces are named Paint`)

      // A picture on a mesh with no texture coordinates to lay it by is refused, not left unread.
      const { uvs: _, ...bare } = card
      const unlaid = yield* Effect.flip(
        spaceSource("Unlaid", { meshes: { bare: { ...bare, surfaces: [{ triangles: 2, image: paint }] } } })[PrepareId],
      )
      expect(unlaid.reason).toMatchObject({ _tag: "PartUnreadableError", part: "bare" })
      expect(String(unlaid.reason.cause)).toContain("has a texture, and its mesh has no uvs")
    }).pipe(Effect.provide(services)),
)

it("bounds packed material maps by their combined pixel count", () => {
  const row = { width: 16_384, height: 1 }
  const column = { width: 1, height: 16_384 }
  const grid = packedGrid(row, column)
  expect(grid.width * grid.height).toBeLessThanOrEqual(32_768)
  expect(grid.width).toBe(grid.height)
  expect(packedGrid(column, row)).toEqual(grid)
  expect(packedGrid(row, { width: 1, height: 1 })).toEqual(row)
  expect(packedGrid({ width: 4, height: 3 }, { width: 3, height: 4 })).toEqual({ width: 4, height: 4 })
})
