import { source as spaceSource } from "../src/space/source.ts"
import { expect, it } from "@effect/vitest"
import { Document, type Material, WebIO } from "@gltf-transform/core"
import {
  ALL_EXTENSIONS,
  type Clearcoat,
  KHRMaterialsClearcoat,
  KHRMaterialsEmissiveStrength,
  KHRMaterialsUnlit,
} from "@gltf-transform/extensions"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import * as MeshFiles from "../src/space/mesh-files.ts"
import { encode } from "../src/assets/png.ts"
import { PrepareId } from "../src/pixels/sources.ts"

// What a glTF material says of a part besides its metal and roughness: its own picture, its glow,
// its coat's pictures, how its alpha shows and which sides it's drawn on. Read into surfaces, kept
// by `combine`, and drawn as they say.

type Rgba = readonly [number, number, number, number]

/** A picture eight pixels wide and one high, its left half `left` and its right half `right`. */
const strip = (left: Rgba, right: Rgba = left) => ({
  width: 8,
  height: 1,
  rgba: Uint8Array.from({ length: 32 }, (_, at) => (at < 16 ? left : right)[at % 4] ?? 0),
})

/** `strip` as a PNG, as a glTF holds a picture. */
const png = (left: Rgba, right: Rgba = left) => encode(strip(left, right))

/**
 * A model of cards two units across, facing +z, painted by their texture coordinates: a primitive
 * a material `make` makes, and one with none for `null`, on a node mirrored across x when
 * `mirrored`. Read as Space reads a GLB.
 */
const model = (
  make: (document: Document) => ReadonlyArray<Material | null>,
  { mirrored = false, painted }: { readonly mirrored?: boolean; readonly painted?: number } = {},
) => {
  const document = new Document()
  const buffer = document.createBuffer()
  const accessor = (type: "VEC2" | "VEC3" | "SCALAR", array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  const position = accessor("VEC3", new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]))
  const coordinates = accessor("VEC2", new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]))
  const indices = accessor("SCALAR", new Uint16Array([0, 1, 2, 0, 2, 3]))
  const mesh = document.createMesh()
  for (const [index, material] of make(document).entries()) {
    const primitive = document
      .createPrimitive()
      .setAttribute("POSITION", position)
      .setAttribute("TEXCOORD_0", coordinates)
      .setIndices(indices)
      .setMaterial(material)
    if (painted === index) primitive.setAttribute("COLOR_0", accessor("VEC3", new Float32Array(12).fill(0.25)))
    mesh.addPrimitive(primitive)
  }
  const node = document.createNode().setMesh(mesh)
  if (mirrored) node.setScale([-1, 1, 1])
  document.createScene().addChild(node)
  return Effect.promise(() => new WebIO().registerExtensions(ALL_EXTENSIONS).writeBinary(document)).pipe(
    Effect.flatMap((bytes) => MeshFiles.glb(bytes)),
  )
}

const paint = png([255, 0, 0, 255])
const rubber = png([0, 0, 255, 255])
const lights = png([255, 255, 255, 255], [0, 0, 0, 255])
const lacquer = png([255, 128, 0, 255])

it.effect("keeps base colors out of vertex paint, including unpainted primitives on either side", () =>
  Effect.gen(function* () {
    const mesh = yield* model(
      (document) => [null, document.createMaterial("Body").setBaseColorFactor([0, 0.5, 0, 1]), null],
      { painted: 1 },
    )
    expect(mesh.surfaces?.[1]?.baseColor).toEqual([0, 0.5, 0])
    expect(mesh.colors).toEqual(new Float32Array(36).fill(1).fill(0.25, 12, 24))
    const combined = Space.combine([{ mesh, color: "red" }])
    expect(combined.colors).toEqual(mesh.colors)
    expect(combined.surfaces?.[1]).toMatchObject({ name: "Body", baseColor: [1, 0, 0] })
  }),
)

it.effect.skipIf(!spaceReady)("repaints a black display without losing its picture or vertex paint", () =>
  Effect.gen(function* () {
    const display = (document: Document) => [
      document
        .createMaterial("Display")
        .setBaseColorFactor([0, 0, 0, 1])
        .setBaseColorTexture(document.createTexture().setImage(rubber).setMimeType("image/png"))
        .setExtension("KHR_materials_unlit", document.createExtension(KHRMaterialsUnlit).createUnlit()),
    ]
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

it.effect("reads each part's own picture, glow, coat pictures, alpha and sides from its glTF material", () =>
  Effect.gen(function* () {
    const mesh = yield* model((document) => {
      const picture = (bytes: Uint8Array) => document.createTexture().setImage(bytes).setMimeType("image/png")
      const [body, tires, lit, coat] = [picture(paint), picture(rubber), picture(lights), picture(lacquer)]
      const clearcoat = document.createExtension(KHRMaterialsClearcoat)
      const strength = document.createExtension(KHRMaterialsEmissiveStrength)
      const unlit = document.createExtension(KHRMaterialsUnlit)
      return [
        document
          .createMaterial("Body")
          .setBaseColorTexture(body)
          .setDoubleSided(true)
          .setExtension(
            "KHR_materials_clearcoat",
            clearcoat
              .createClearcoat()
              .setClearcoatFactor(0.75)
              .setClearcoatTexture(coat)
              .setClearcoatRoughnessFactor(0.25)
              .setClearcoatRoughnessTexture(coat),
          ),
        document.createMaterial("Tires").setBaseColorTexture(tires),
        document
          .createMaterial("Lights")
          .setEmissiveFactor([1, 0.5, 0])
          .setEmissiveTexture(lit)
          .setExtension("KHR_materials_emissive_strength", strength.createEmissiveStrength().setEmissiveStrength(4)),
        document.createMaterial("Glass").setAlphaMode("BLEND").setBaseColorFactor([1, 1, 1, 0.25]),
        // Cut where the picture's alpha times a half is below a fifth: where the picture's is below two fifths.
        document
          .createMaterial("Grille")
          .setAlphaMode("MASK")
          .setAlphaCutoff(0.2)
          .setBaseColorFactor([1, 1, 1, 0.5])
          .setBaseColorTexture(body),
        document
          .createMaterial("Screen")
          .setAlphaMode("BLEND")
          .setBaseColorFactor([1, 1, 1, 0.5])
          .setExtension("KHR_materials_unlit", unlit.createUnlit()),
        // Its base color's alpha never reaches its cutoff: glTF draws none of it.
        document.createMaterial("Hidden").setAlphaMode("MASK").setAlphaCutoff(0.6).setBaseColorFactor([1, 1, 1, 0.5]),
        null,
      ]
    })
    const glTF = { roughness: 1, metalness: 1 }
    expect(mesh.doubleSided).toBeUndefined()
    expect(mesh.triangles.length / 3).toBe(14)
    expect(mesh.surfaces).toEqual([
      // An opaque material's picture is read with no alpha, its coat's pictures as its coat.
      {
        triangles: 2,
        name: "Body",
        image: paint,
        alpha: "opaque",
        // Both sides in its material, as the file's says.
        material: { ...glTF, coat: { strength: 0.75, roughness: 0.25 }, doubleSided: true },
        coatMap: lacquer,
        coatRoughnessMap: lacquer,
      },
      { triangles: 2, name: "Tires", image: rubber, alpha: "opaque", material: glTF },
      // Its glow at its strength, in its factor's color, by its texture.
      {
        triangles: 2,
        name: "Lights",
        alpha: "opaque",
        material: { ...glTF, emission: 4 },
        glow: [1, 0.5, 0],
        glowMap: lights,
      },
      { triangles: 2, name: "Glass", alpha: "blend", material: { ...glTF, opacity: 0.25 } },
      { triangles: 2, name: "Grille", image: paint, alpha: { cutoff: 0.4 }, material: glTF },
      { triangles: 2, name: "Screen", alpha: "blend", material: { unlit: true, opacity: 0.5 } },
      // No material is glTF's default, opaque and drawn on one side.
      { triangles: 2, alpha: "opaque" },
    ])
    // Parts that share a picture share its bytes, which their source decodes once.
    expect(mesh.surfaces?.[4]?.image).toBe(mesh.surfaces?.[0]?.image)
  }),
)

it.effect("leaves a glow or a coat out when its picture can't be laid, rather than spread it all over", () =>
  Effect.gen(function* () {
    const mesh = yield* model((document) => {
      const picture = document.createTexture().setImage(lights).setMimeType("image/png")
      const clearcoat = document.createExtension(KHRMaterialsClearcoat)
      const glowing = document.createMaterial("Glowing").setEmissiveFactor([1, 1, 1]).setEmissiveTexture(picture)
      glowing.getEmissiveTextureInfo()?.setTexCoord(1)
      const coated = document
        .createMaterial("Coated")
        .setMetallicFactor(0)
        .setExtension(
          "KHR_materials_clearcoat",
          clearcoat.createClearcoat().setClearcoatFactor(1).setClearcoatTexture(picture),
        )
      coated.getExtension<Clearcoat>("KHR_materials_clearcoat")?.getClearcoatTextureInfo()?.setTexCoord(1)
      // A glow of black glows nothing, whatever its picture.
      const dark = document.createMaterial("Dark").setEmissiveTexture(picture)
      return [glowing, coated, dark]
    })
    expect(mesh.surfaces).toEqual([
      { triangles: 2, name: "Glowing", alpha: "opaque", material: { roughness: 1, metalness: 1 } },
      { triangles: 2, name: "Coated", alpha: "opaque", material: { roughness: 1, metalness: 0 } },
      { triangles: 2, name: "Dark", alpha: "opaque", material: { roughness: 1, metalness: 1 } },
    ])
  }),
)

it.effect("reads a model all cut out as one that draws nothing, and one with no triangles as broken", () =>
  Effect.gen(function* () {
    const hidden = (document: Document) => [
      document.createMaterial("Hidden").setAlphaMode("MASK").setAlphaCutoff(0.6).setBaseColorFactor([1, 1, 1, 0.5]),
    ]
    const empty = yield* model(hidden)
    expect([empty.positions.length, empty.triangles.length, empty.surfaces]).toEqual([0, 0, undefined])
    const none = yield* Effect.flip(model(() => []))
    expect(none.message).toBe("The glTF has no triangles")
  }),
)

it.effect("turns a mirrored node's triangles back, so they face as its normals do", () =>
  Effect.gen(function* () {
    const facing = (mesh: Space.Mesh) =>
      Array.from({ length: mesh.triangles.length / 3 }, (_, triangle) => {
        const point = (corner: number) => {
          const index = mesh.triangles[triangle * 3 + corner] ?? 0
          return [0, 1, 2].map((axis) => mesh.positions[index * 3 + axis] ?? 0)
        }
        const [a = [], b = [], c = []] = [point(0), point(1), point(2)]
        const [u, v] = [b.map((value, axis) => value - (a[axis] ?? 0)), c.map((value, axis) => value - (a[axis] ?? 0))]
        // The winding's normal's z: toward +z where the card faces it.
        const z = (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0)
        const index = mesh.triangles[triangle * 3] ?? 0
        return Math.sign(z) === Math.sign(mesh.normals[index * 3 + 2] ?? 0)
      })
    const plain = (document: Document) => [document.createMaterial("Card")]
    expect(facing(yield* model(plain))).toEqual([true, true])
    expect(facing(yield* model(plain, { mirrored: true }))).toEqual([true, true])
  }),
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
      const half = png([255, 0, 0, 255], [255, 0, 0, 100])
      const World = spaceSource("Surfaced", {
        meshes: {
          card,
          painted,
          glowing: made({ glow: [0, 1, 0] }),
          mapped: made({ glow: [0, 1, 0], glowMap: lights }),
          coated: made({ coatMap: lights, material: { roughness: 0.6, coat: { strength: 1 } } }),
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
          shiny: made({ name: "Paint", finish: png([0, 40, 255, 255]), material: { roughness: 0.3, metalness: 1 } }),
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
