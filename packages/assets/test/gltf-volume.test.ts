import { expect, it } from "@effect/vitest"
import { KHRMaterialsTransmission, KHRMaterialsVolume } from "@gltf-transform/extensions"
import { Effect } from "effect"
import type { Space } from "corte-video"
import { lights, model } from "../../../tests/fixtures/gltf-surfaces.ts"
import { finishOf, materialOver } from "../../space/src/engine/surfaces.ts"

// A glTF's volume fills a surface only where glTF has one: past a `thicknessFactor` over 0, which
// its texture scales and can't replace. Where its transmission lets no light in, the surface stays
// opaque and keeps its volume, for a film that makes it glass.

/** A factor's texture: laid by the first texture coordinates, which Space draws, or by the second. */
type Picture = "laid" | "unlaid"

interface Glass {
  /** `KHR_materials_transmission`, or `"none"` without it. A field left out is glTF's default. */
  readonly transmission: "none" | { readonly factor?: number; readonly picture?: Picture }
  readonly thickness?: { readonly factor?: number; readonly picture?: Picture }
  readonly distance?: number
  readonly color?: readonly [number, number, number]
}

const read = ({ transmission, thickness = {}, distance = 2, color = [0.5, 0.25, 1] }: Glass) =>
  model((document) => {
    const picture = document.createTexture().setImage(lights).setMimeType("image/png")
    const material = document.createMaterial("Glass").setMetallicFactor(0)
    const volume = document
      .createExtension(KHRMaterialsVolume)
      .createVolume()
      .setAttenuationColor([...color])
      .setAttenuationDistance(distance)
    if (thickness.factor !== undefined) volume.setThicknessFactor(thickness.factor)
    if (thickness.picture !== undefined) {
      volume.setThicknessTexture(picture)
      volume.getThicknessTextureInfo()?.setTexCoord(thickness.picture === "laid" ? 0 : 1)
    }
    material.setExtension("KHR_materials_volume", volume)
    if (transmission === "none") return [material]
    const passes = document.createExtension(KHRMaterialsTransmission).createTransmission()
    if (transmission.factor !== undefined) passes.setTransmissionFactor(transmission.factor)
    if (transmission.picture !== undefined) {
      passes.setTransmissionTexture(picture)
      passes.getTransmissionTextureInfo()?.setTexCoord(transmission.picture === "laid" ? 0 : 1)
    }
    return [material.setExtension("KHR_materials_transmission", passes)]
  })

/** How much light the renderer lets through the model, with `material` said over it. */
const passing = ({ surfaces: [surface] = [] }: Space.Mesh, material?: Space.Material) =>
  finishOf(
    material,
    materialOver(material, surface?.material),
    { roughness: surface?.roughnessMap !== undefined, metalness: surface?.metalnessMap !== undefined },
    false,
  ).transmission

const fill = { absorption: { color: "color(srgb-linear 0.5 0.25 1)", distance: 2 } }
const thick = { factor: 0.5 }

it.effect.each<readonly [string, Glass, Space.Material["volume"]]>([
  ["a factor each", { transmission: { factor: 0.4 }, thickness: thick }, fill],
  [
    "both mapped",
    { transmission: { factor: 0.4, picture: "laid" }, thickness: { factor: 0.5, picture: "laid" } },
    fill,
  ],
  // How deep it is, Space measures, so a thickness texture it can't lay takes no volume away.
  [
    "a thickness texture not laid",
    { transmission: { factor: 0.4 }, thickness: { factor: 0.5, picture: "unlaid" } },
    fill,
  ],
  ["a transmission texture not laid", { transmission: { factor: 0.4, picture: "unlaid" }, thickness: thick }, fill],
  ["one not laid, of factor 0", { transmission: { factor: 0, picture: "unlaid" }, thickness: thick }, fill],
  ["one not laid, of no factor", { transmission: { picture: "unlaid" }, thickness: thick }, fill],
  [
    "neither laid",
    { transmission: { factor: 0.4, picture: "unlaid" }, thickness: { factor: 0.5, picture: "unlaid" } },
    fill,
  ],
  ["a transmission of 0", { transmission: { factor: 0 }, thickness: thick }, fill],
  ["a mapped transmission of 0", { transmission: { factor: 0, picture: "laid" }, thickness: thick }, fill],
  ["a transmission left at its default", { transmission: {}, thickness: thick }, fill],
  ["no transmission", { transmission: "none", thickness: thick }, fill],
  ["a thickness of 0", { transmission: { factor: 0.4 }, thickness: { factor: 0 } }, undefined],
  ["a mapped thickness of 0", { transmission: { factor: 0.4 }, thickness: { factor: 0, picture: "laid" } }, undefined],
  ["a mapped thickness of no factor", { transmission: { factor: 0.4 }, thickness: { picture: "laid" } }, undefined],
  ["a thickness left at its default", { transmission: { factor: 0.4 } }, undefined],
  ["an endless distance", { transmission: { factor: 0.4 }, thickness: thick, distance: Infinity }, undefined],
  ["a white fill", { transmission: { factor: 0.4 }, thickness: thick, color: [1, 1, 1] }, undefined],
])("fills a glTF surface as its transmission and thickness have it: %s", ([, glass, volume]) =>
  Effect.gen(function* () {
    const mesh = yield* read(glass)
    // As much light passes as its file says and Space can lay: never all of it for having a volume.
    const { transmission } = glass
    const passes = transmission === "none" || transmission.picture === "unlaid" ? 0 : (transmission.factor ?? 0)
    expect(passing(mesh)).toBe(passes)
    const mapped = passes > 0 && transmission !== "none" && transmission.picture === "laid"
    expect(mesh.surfaces?.[0]?.transmissionMap !== undefined && passing(mesh) > 0).toBe(mapped)
    expect(mesh.surfaces?.[0]?.material?.volume).toEqual(volume)
    // A film that lets light through sees it dimmed and colored as the file says.
    expect(passing(mesh, { transmission: 1 })).toBe(1)
    expect(materialOver({ transmission: 1 }, mesh.surfaces?.[0]?.material)?.volume).toEqual(volume)
  }),
)

it.effect("says a transmission texture it can't lay, and keeps its surface opaque until a film says", () =>
  Effect.gen(function* () {
    const mesh = yield* read({ transmission: { factor: 0.4, picture: "unlaid" }, thickness: thick })
    const [surface] = mesh.surfaces ?? []
    expect(surface?.material).toMatchObject({ transmission: 0, volume: fill })
    expect(surface?.transmissionMap).toBeUndefined()
    expect(surface?.unread).toEqual([
      "Its transmission texture isn't drawn: it's laid by texture coordinates 1, and Space lays pictures by the first",
    ])
    // A film's volume goes over the file's part by part, and light passes as the film says.
    const volume = { scattering: { tint: "#3C78B4", distance: 1 } }
    expect(materialOver({ volume }, surface?.material)?.volume).toEqual({ ...fill, ...volume })
    // And over what an earlier one scatters, field by field. What it absorbs is said whole.
    const clouded = materialOver({ volume }, surface?.material)
    expect(materialOver({ volume: { scattering: { distance: 3 } } }, clouded)?.volume).toEqual({
      ...fill,
      scattering: { tint: "#3C78B4", distance: 3 },
    })
    const absorption = { color: "#FFFFFF", distance: 1 }
    expect(materialOver({ volume: { absorption } }, clouded)?.volume).toEqual({ ...volume, absorption })
    // Either one off, the other stays. One said over a `false` brings back nothing from under it.
    expect(materialOver({ volume: { absorption: false } }, clouded)?.volume).toEqual({ ...volume, absorption: false })
    const cleared = materialOver({ volume: { scattering: false } }, clouded)
    expect(cleared?.volume).toEqual({ ...fill, scattering: false })
    expect(materialOver({ volume: { scattering: { distance: 3 } } }, cleared)?.volume).toEqual({
      ...fill,
      scattering: { tint: "#FFFFFF", distance: 3, forward: 0 },
    })
    expect(passing(mesh, { volume })).toBe(0)
    expect(passing(mesh, { volume, transmission: 0.4 })).toBe(0.4)
  }),
)

it.effect("leaves common glass, and a mapped transmission with no volume, without one", () =>
  Effect.gen(function* () {
    const glass = yield* read({ transmission: { factor: 1 }, thickness: thick, color: [1, 1, 1] })
    expect(glass.surfaces?.[0]?.material).toMatchObject({ transmission: 1, thickness: 0.5 })
    expect(glass.surfaces?.[0]?.material).not.toHaveProperty("volume")
    // With nothing to fill it, an unread transmission stays unsaid, and a film's volume lets light in.
    const unread = yield* read({ transmission: { factor: 1, picture: "unlaid" }, thickness: { factor: 0 } })
    expect(unread.surfaces?.[0]?.material).not.toHaveProperty("transmission")
    expect(passing(unread, { volume: { scattering: { distance: 1 } } })).toBe(1)
  }),
)
