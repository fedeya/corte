import { expect, it } from "@effect/vitest"
import type { Document } from "@gltf-transform/core"
import {
  type Clearcoat,
  KHRMaterialsClearcoat,
  KHRMaterialsEmissiveStrength,
  KHRMaterialsUnlit,
  KHRMaterialsIOR,
  KHRMaterialsVolume,
  KHRMaterialsTransmission,
} from "@gltf-transform/extensions"
import { Effect } from "effect"
import { Space } from "corte-video"
import { model, paint, rubber, lights, lacquer } from "../../../tests/fixtures/gltf-surfaces.ts"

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

it.effect("keeps glTF dielectric optics distinct from alpha coverage", () =>
  Effect.gen(function* () {
    const mesh = yield* model((doc) => [
      doc
        .createMaterial("Visor")
        .setMetallicFactor(0)
        .setAlphaMode("BLEND")
        .setBaseColorFactor([1, 1, 1, 0.4])
        .setExtension("KHR_materials_ior", doc.createExtension(KHRMaterialsIOR).createIOR().setIOR(1.33))
        .setExtension(
          "KHR_materials_volume",
          doc.createExtension(KHRMaterialsVolume).createVolume().setThicknessFactor(0.2),
        )
        .setExtension(
          "KHR_materials_transmission",
          doc.createExtension(KHRMaterialsTransmission).createTransmission().setTransmissionFactor(0.8),
        ),
    ])
    expect(mesh.surfaces?.[0]?.material).toMatchObject({ opacity: 0.4, transmission: 0.8, ior: 1.33, thickness: 0.2 })
  }),
)
