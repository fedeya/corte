import { expect, it } from "@effect/vitest"
import {
  type Anisotropy,
  type Iridescence,
  KHRMaterialsAnisotropy,
  KHRMaterialsDispersion,
  KHRMaterialsIridescence,
  KHRMaterialsSheen,
  KHRMaterialsSpecular,
  KHRMaterialsTransmission,
  KHRMaterialsVolume,
  KHRTextureTransform,
} from "@gltf-transform/extensions"
import { Effect } from "effect"
import { Space } from "corte-video"
import { model, lacquer, lights, rubber } from "../../../tests/fixtures/gltf-surfaces.ts"

it.effect("reads a glTF's anisotropy, thin film, sheen and dispersion, and their maps, as Space's layers", () =>
  Effect.gen(function* () {
    const mesh = yield* model((document) => {
      const picture = (bytes: Uint8Array) => document.createTexture().setImage(bytes).setMimeType("image/png")
      const [grain, film, fuzz] = [picture(lacquer), picture(lights), picture(rubber)]
      return [
        document
          .createMaterial("Brushed")
          .setMetallicFactor(1)
          .setRoughnessFactor(0.3)
          .setExtension(
            "KHR_materials_anisotropy",
            document
              .createExtension(KHRMaterialsAnisotropy)
              .createAnisotropy()
              .setAnisotropyStrength(0.6)
              .setAnisotropyRotation(Math.PI / 2)
              .setAnisotropyTexture(grain),
          ),
        document
          .createMaterial("Bubble")
          .setExtension(
            "KHR_materials_iridescence",
            document
              .createExtension(KHRMaterialsIridescence)
              .createIridescence()
              .setIridescenceFactor(0.8)
              .setIridescenceIOR(1.33)
              .setIridescenceThicknessMinimum(200)
              .setIridescenceThicknessMaximum(600)
              .setIridescenceThicknessTexture(film),
          )
          .setExtension(
            "KHR_materials_dispersion",
            document.createExtension(KHRMaterialsDispersion).createDispersion().setDispersion(0.33),
          ),
        document
          .createMaterial("Velvet")
          .setExtension(
            "KHR_materials_sheen",
            document
              .createExtension(KHRMaterialsSheen)
              .createSheen()
              .setSheenColorFactor([0.5, 0.25, 1])
              .setSheenRoughnessFactor(0.4)
              .setSheenColorTexture(fuzz)
              .setSheenRoughnessTexture(fuzz),
          ),
        // A film whose thickness has no map is as thick as its thickest, as glTF has it.
        document
          .createMaterial("Oil")
          .setExtension(
            "KHR_materials_iridescence",
            document.createExtension(KHRMaterialsIridescence).createIridescence().setIridescenceFactor(1),
          ),
      ]
    })
    const glTF = { roughness: 1, metalness: 1 }
    const [brushed, bubble, velvet, oil] = mesh.surfaces ?? []
    expect(brushed?.material).toEqual({ roughness: 0.3, metalness: 1, anisotropy: { strength: 0.6, rotation: 90 } })
    expect(brushed?.anisotropyMap).toBeInstanceOf(Uint8Array)
    expect(bubble?.material).toEqual({ ...glTF, iridescence: { strength: 0.8, ior: 1.33 }, dispersion: 0.33 })
    expect(bubble?.iridescenceThicknessMap).toBeInstanceOf(Uint8Array)
    expect(bubble?.iridescenceThickness).toEqual([200, 600])
    expect(bubble?.iridescenceMap).toBeUndefined()
    expect(velvet?.material).toEqual({ ...glTF, sheen: { strength: 1, roughness: 0.4 } })
    expect(velvet?.sheenColor).toEqual([0.5, 0.25, 1])
    // One picture can be both the sheen's colors and its roughness.
    expect(velvet?.sheenColorMap).toBe(velvet?.sheenRoughnessMap)
    expect(oil?.material).toEqual({ ...glTF, iridescence: { strength: 1, ior: 1.3, thickness: 400 } })
    expect(mesh.surfaces?.every((surface) => surface.unread === undefined)).toBe(true)
  }),
)

it.effect("says what it doesn't draw of a glTF material, rather than leaving it out silently", () =>
  Effect.gen(function* () {
    const mesh = yield* model((document) => {
      const picture = document.createTexture().setImage(lights).setMimeType("image/png")
      const transform = document.createExtension(KHRTextureTransform)
      const brushed = document
        .createMaterial("Brushed")
        .setExtension(
          "KHR_materials_anisotropy",
          document
            .createExtension(KHRMaterialsAnisotropy)
            .createAnisotropy()
            .setAnisotropyStrength(1)
            .setAnisotropyTexture(picture),
        )
      brushed.getExtension<Anisotropy>("KHR_materials_anisotropy")?.getAnisotropyTextureInfo()?.setTexCoord(1)
      const velvet = document
        .createMaterial("Velvet")
        .setBaseColorTexture(picture)
        .setExtension(
          "KHR_materials_sheen",
          document.createExtension(KHRMaterialsSheen).createSheen().setSheenColorFactor([1, 1, 1]),
        )
        .setExtension(
          "KHR_materials_specular",
          document.createExtension(KHRMaterialsSpecular).createSpecular().setSpecularFactor(0.5),
        )
      velvet
        .getBaseColorTextureInfo()
        ?.setExtension("KHR_texture_transform", transform.createTransform().setScale([2, 2]))
      const film = document
        .createMaterial("Film")
        .setExtension(
          "KHR_materials_iridescence",
          document
            .createExtension(KHRMaterialsIridescence)
            .createIridescence()
            .setIridescenceFactor(1)
            .setIridescenceTexture(picture),
        )
      film.getExtension<Iridescence>("KHR_materials_iridescence")?.getIridescenceTextureInfo()?.setTexCoord(1)
      const glass = document
        .createMaterial("Glass")
        .setExtension(
          "KHR_materials_transmission",
          document
            .createExtension(KHRMaterialsTransmission)
            .createTransmission()
            .setTransmissionFactor(1)
            .setTransmissionTexture(picture),
        )
        .setExtension(
          "KHR_materials_volume",
          document
            .createExtension(KHRMaterialsVolume)
            .createVolume()
            .setThicknessFactor(1)
            .setAttenuationDistance(2)
            .setAttenuationColor([0.5, 0.25, 1]),
        )
      return [brushed, velvet, film, glass]
    })
    const [brushed, velvet, film, glass] = mesh.surfaces ?? []
    // Its strength's picture can't be laid, so it draws none, as a coat's does.
    expect(brushed?.material?.anisotropy).toBeUndefined()
    expect(brushed?.unread).toEqual([
      "Its anisotropy texture isn't drawn: it's laid by texture coordinates 1, and Space lays pictures by the first",
    ])
    expect(velvet?.material?.sheen).toEqual({ strength: 1, roughness: 0 })
    expect(velvet?.unread).toEqual([
      "Its base color texture is laid as if unmoved: Space doesn't apply KHR_texture_transform",
      "Its material's KHR_materials_specular isn't drawn",
    ])
    expect(film?.material?.iridescence).toBeUndefined()
    expect(film?.unread).toHaveLength(1)
    // Its transmission's picture is its transmission map; its attenuation keeps its linear precision.
    expect(glass?.material).toMatchObject({
      transmission: 1,
      thickness: 1,
      volume: { absorption: { color: "color(srgb-linear 0.5 0.25 1)", distance: 2 } },
    })
    expect(glass?.transmissionMap).toBeInstanceOf(Uint8Array)
    expect(glass?.unread).toBeUndefined()
  }),
)

it.effect("keeps a part's sheen maps under `combine`, its color tinting the sheen map as a color tints a picture", () =>
  Effect.gen(function* () {
    const mesh = yield* model((document) => [
      document
        .createMaterial("Velvet")
        .setExtension(
          "KHR_materials_sheen",
          document
            .createExtension(KHRMaterialsSheen)
            .createSheen()
            .setSheenColorFactor([1, 0, 0])
            .setSheenColorTexture(document.createTexture().setImage(rubber).setMimeType("image/png")),
        ),
    ])
    expect(mesh.surfaces?.[0]?.material?.sheen).toEqual({ strength: 1, roughness: 0 })
    const [kept] = Space.combine([{ mesh }]).surfaces ?? []
    expect(kept?.sheenColorMap).toBeInstanceOf(Uint8Array)
    expect(kept?.sheenColor).toEqual([1, 0, 0])
    const [said] = Space.combine([{ mesh, material: { sheen: { color: "#FFFFFF", roughness: 0.8 } } }]).surfaces ?? []
    // Its roughness said all over leaves no roughness map to read; its color tints the color map.
    expect(said?.sheenColorMap).toBeInstanceOf(Uint8Array)
    expect(said?.material?.sheen).toEqual({ strength: 1, roughness: 0.8, color: "#FFFFFF" })
  }),
)

it.effect("reads a sheen's roughness from its picture's alpha, apart from its colors", () =>
  Effect.gen(function* () {
    const mesh = yield* model((document) => {
      const sheen = document
        .createExtension(KHRMaterialsSheen)
        .createSheen()
        .setSheenColorFactor([1, 1, 1])
        .setSheenRoughnessFactor(0.5)
        .setSheenRoughnessTexture(document.createTexture().setImage(lights).setMimeType("image/png"))
      return [document.createMaterial("Felt").setExtension("KHR_materials_sheen", sheen)]
    })
    const [felt] = mesh.surfaces ?? []
    expect(felt?.material?.sheen).toEqual({ strength: 1, roughness: 0.5 })
    expect(felt?.sheenRoughnessMap).toBeInstanceOf(Uint8Array)
    expect(felt?.sheenColorMap).toBeUndefined()
  }),
)
