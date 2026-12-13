import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import type { Document } from "@gltf-transform/core"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"
import { model, paint } from "../../../tests/fixtures/gltf-surfaces.ts"

const card = (mode: "OPAQUE" | "MASK" | "BLEND") => (document: Document) => [
  document.createMaterial("Card").setAlphaMode(mode),
]

// A card two units across, whole along its bottom and clear along its top by its vertices' alpha,
// drawn white and unlit before nothing, ten pixels a unit: its rows from 10, its top, to 30.
it.effect.skipIf(!spaceReady)(
  "cuts and fades a glTF model by its vertices' alpha, as its material's alpha mode says",
  () =>
    Effect.gen(function* () {
      const [opaque, leaf, smoke] = yield* Effect.all([
        model(card("OPAQUE"), { faded: 0 }),
        model(card("MASK"), { faded: 0 }),
        model(card("BLEND"), { faded: 0 }),
      ])
      const drawer = yield* spaceSource("Faded", {
        meshes: { opaque, leaf, smoke, combined: Space.combine([{ mesh: smoke }]) },
      })[PrepareId]
      const column = Effect.fnUntraced(function* (mesh: string) {
        const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
        yield* drawer.fill(canvas, {
          antialias: false,
          camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh, color: "#FFFFFF", material: { unlit: true } }],
        })
        // The alpha down the card's middle, a row a pixel.
        return Array.from({ length: 20 }, (_, row) => canvas.rgba[((10 + row) * 40 + 20) * 4 + 3] ?? 0)
      })
      // An opaque material reads no alpha: the card is whole.
      expect(yield* column("opaque")).toEqual(new Array(20).fill(255))
      // A cutout cuts where its vertices' alpha is below a half: the card's top half.
      const cut = yield* column("leaf")
      expect(cut.slice(0, 9)).toEqual(new Array(9).fill(0))
      expect(cut.slice(11)).toEqual(new Array(9).fill(255))
      // A blend shows as much as its vertices' alpha says, clear at the top to whole at the bottom.
      const faded = yield* column("smoke")
      for (const [row, alpha] of faded.entries()) expect(Math.abs(alpha - ((row + 0.5) / 20) * 255)).toBeLessThan(6)
      // Combined, a mesh keeps its vertices' alpha.
      expect(yield* column("combined")).toEqual(faded)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("cuts the shadow of a glTF card by the same vertex alpha as its face", () =>
  Effect.gen(function* () {
    const opaque = yield* model(card("OPAQUE"), { faded: 0 })
    const leaf = yield* model(card("MASK"), { faded: 0 })
    const drawer = yield* spaceSource("Leaf", { meshes: { opaque, leaf, wall: Space.plane({ width: 8, height: 4 }) } })[
      PrepareId
    ]
    const shadow = Effect.fnUntraced(function* (mesh: string) {
      const canvas = { width: 80, height: 40, rgba: new Uint8Array(80 * 40 * 4) }
      yield* drawer.fill(canvas, {
        antialias: false,
        camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } },
        light: { direction: [1, 0, 1], ambient: 0.1, shadow: { softness: 0 } },
        things: [
          { mesh: "wall", color: "#FFFFFF", shadow: false },
          { mesh, position: [1, 0, 2], color: "#FFFFFF" },
        ],
      })
      // Light from the right puts the shadow two units left of the card, clear of its face.
      const red = (row: number) => canvas.rgba[(row * 80 + 30) * 4] ?? 0
      return { top: red(15), bottom: red(25) }
    })
    const whole = yield* shadow("opaque")
    const cut = yield* shadow("leaf")
    expect(cut.top).toBeGreaterThan(whole.top + 40)
    expect(cut.bottom).toBeLessThan(cut.top - 40)
    expect(cut.bottom).toBe(whole.bottom)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("prepares a fully cut-out textured model without requiring unused UVs", () =>
  Effect.gen(function* () {
    const hidden = yield* model((document) => {
      const map = document.createTexture().setImage(paint).setMimeType("image/png")
      return [
        document
          .createMaterial("Badge")
          .setAlphaMode("MASK")
          .setAlphaCutoff(0.6)
          .setBaseColorFactor([1, 1, 1, 0.5])
          .setBaseColorTexture(map)
          .setMetallicRoughnessTexture(map),
      ]
    })
    const drawer = yield* spaceSource("Hidden", { meshes: { hidden } })[PrepareId]
    const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
    yield* drawer.fill(canvas, {
      camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } },
      things: [{ mesh: "hidden", color: "#FFFFFF", materials: { Badge: { color: "#FF0000" } } }],
    })
    expect(canvas.rgba.some((value) => value !== 0)).toBe(false)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("names a glTF part its cutout hides everywhere, though it draws none of it", () =>
  Effect.gen(function* () {
    const badged = yield* model((document) => [
      document.createMaterial("Card"),
      document.createMaterial("Badge").setAlphaMode("MASK").setAlphaCutoff(0.6).setBaseColorFactor([1, 1, 1, 0.5]),
    ])
    expect(badged.surfaces?.map(({ name, triangles }) => [name, triangles])).toEqual([
      ["Card", 2],
      ["Badge", 0],
    ])
    const drawer = yield* spaceSource("Badged", { meshes: { badged } })[PrepareId]
    const draw = (materials: Space.Thing["materials"]) =>
      Effect.gen(function* () {
        const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
        yield* drawer.fill(canvas, {
          camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } },
          things: [
            { mesh: "badged", color: "#FFFFFF", material: { unlit: true }, ...(materials ? { materials } : {}) },
          ],
        })
        return canvas.rgba
      })
    // Named, it's found, and still draws nothing: the card is as it is without it.
    expect(yield* draw({ Badge: { color: "#FF0000" } })).toEqual(yield* draw(undefined))
    const misspelled = yield* Effect.flip(draw({ Bagde: {} }))
    expect(misspelled.message).toContain(`its surfaces are named Card, Badge`)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("hides a blended glTF part of no alpha at every angle, its reflections included", () =>
  Effect.gen(function* () {
    const clear = yield* model((document) => [
      document
        .createMaterial("Clear")
        .setAlphaMode("BLEND")
        .setBaseColorFactor([1, 1, 1, 0])
        .setRoughnessFactor(0)
        .setMetallicFactor(1),
    ])
    const drawer = yield* spaceSource("Clear", { meshes: { clear } })[PrepareId]
    const draw = (things: ReadonlyArray<Space.Thing>) =>
      Effect.gen(function* () {
        const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
        yield* drawer.fill(canvas, {
          camera: { position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } },
          light: { direction: [0.3, 0.5, 1], ambient: 0.3 },
          sky: { kind: "gradient", zenith: "#3060FF", horizon: "#FFFFFF", ground: "#202020" },
          things,
        })
        return canvas.rgba
      })
    const empty = yield* draw([])
    // Face on and turned nearly edge on, where a glass's reflection would be strongest.
    for (const turn of [0, 60, 85]) {
      expect(yield* draw([{ mesh: "clear", color: "#FFFFFF", rotation: [0, turn, 0] }])).toEqual(empty)
    }
  }).pipe(Effect.provide(services)),
)
