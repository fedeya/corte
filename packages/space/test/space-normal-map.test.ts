import { glb } from "../../assets/src/gltf.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import type { Pixels } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

import { bumps, relieved, rounded } from "../../../tests/fixtures/normal-map.ts"

it.effect("combines tangents when every part has its own, turned and mirrored with the part", () =>
  Effect.gen(function* () {
    const mesh = yield* glb(relieved({ tangents: true }))
    const combined = Space.combine([{ mesh }, { mesh, rotation: [0, 0, 90] }, { mesh, scale: [-1, 1, 1] }])
    const tangents = rounded(combined.tangents)
    expect(tangents.slice(0, 4)).toEqual([1, 0, 0, 1])
    expect(tangents.slice(16, 20)).toEqual([0, 1, 0, 1])
    expect(tangents.slice(32, 36)).toEqual([-1, 0, 0, -1])
    // Its surfaces keep their normal maps.
    expect(combined.surfaces?.map(({ normalMap }) => normalMap)).toEqual([bumps, bumps, bumps])
    // A part without tangents leaves them all to be made, as MikkTSpace makes them, when it's drawn.
    expect(Space.combine([{ mesh }, { mesh: Space.box() }]).tangents).toBeUndefined()
  }),
)

/** A normal map one color all over, a direction: red across the picture, green up it, blue out. */
const flat = (red: number, green: number, blue: number): Space.Texture => ({
  width: 2,
  height: 2,
  rgba: new Uint8Array([red, green, blue, 255, red, green, blue, 255, red, green, blue, 255, red, green, blue, 255]),
})

it.effect.skipIf(!spaceReady)(
  "tilts a surface's light as its normal map says: across the picture, up it, mirrored, and by its scale",
  () =>
    Effect.gen(function* () {
      const { uvs: _, ...bare } = Space.plane()
      const card: Space.Mesh = Space.plane({ width: 2, height: 2 })
      // A glTF square, with the tangents its file holds and with them made, its own map left out.
      const { surfaces: _filed, ...filed } = yield* glb(relieved({ tangents: true }))
      const { surfaces: _made, ...made } = yield* glb(relieved())
      const vertices = card.positions.length / 3
      const World = spaceSource("Relief", {
        // A card whose own surface says to lay its map at no depth.
        meshes: {
          card,
          bare,
          shallow: { ...card, surfaces: [{ triangles: 2, material: { normalScale: 0 } }] },
          filed,
          made,
          // Tangents given as short as can be, along +x.
          tiny: {
            ...card,
            tangents: Float32Array.from({ length: vertices * 4 }, (_, index) => [1e-8, 0, 0, 1][index % 4] ?? 0),
          },
        },
        textures: { paper: flat(255, 255, 255) },
        // Tilted halfway toward where the picture's `u` grows, and halfway up the picture.
        normalMaps: { right: flat(218, 128, 218), up: flat(128, 218, 218), level: flat(128, 128, 255) },
      })
      const drawer = yield* World[PrepareId]
      // The card ten pixels a unit, lit by a sun from `toward`, read at its middle, with the
      // frame's own pictures, `inputs`.
      const lit = (toward: Space.Vec3, thing: Partial<Space.Thing> = {}, inputs: Pixels.Inputs = new Map()) =>
        Effect.gen(function* () {
          const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
          yield* drawer.fill(
            canvas,
            {
              camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
              light: { direction: toward, ambient: 0 },
              things: [{ mesh: "card", color: "#FFFFFF", ...thing }],
            },
            inputs,
          )
          return canvas.rgba[(20 * 40 + 20) * 4] ?? 0
        })
      const left: Space.Vec3 = [-1, 0, 1]
      const right: Space.Vec3 = [1, 0, 1]
      const above: Space.Vec3 = [0, 1, 1]
      // Without a map the card faces the camera, and lights alike from either side.
      expect(yield* lit(left)).toBe(yield* lit(right))
      // Tilted toward +x, where `u` grows, it turns to a sun on the right and away from one on the left.
      expect(yield* lit(right, { normalMap: "right" })).toBeGreaterThan(yield* lit(right))
      expect(yield* lit(left, { normalMap: "right" })).toBeLessThan(yield* lit(left))
      // Green tilts it up the picture, toward the card's top.
      expect(yield* lit(above, { normalMap: "up" })).toBeGreaterThan(yield* lit(above))
      // Mirrored, its picture is, and so is the tilt: toward -x.
      expect(yield* lit(left, { normalMap: "right", scale: [-1, 1, 1] })).toBeGreaterThan(
        yield* lit(left, { scale: [-1, 1, 1] }),
      )
      // A glTF's tangents, from its file or made as MikkTSpace makes them, lay its map alike.
      for (const [toward, map] of [
        [right, "right"],
        [above, "up"],
      ] as const) {
        expect(yield* lit(toward, { mesh: "made", normalMap: map })).toBe(
          yield* lit(toward, { mesh: "filed", normalMap: map }),
        )
        expect(yield* lit(toward, { mesh: "made", normalMap: map })).toBeGreaterThan(
          yield* lit(toward, { mesh: "made" }),
        )
      }
      // A tangent's length doesn't count, only its way.
      expect(yield* lit(right, { mesh: "tiny", normalMap: "right" })).toBeGreaterThan(
        yield* lit(right, { mesh: "tiny" }),
      )
      // Turned a quarter round z, `u` grows up the world, and the tilt turns with it.
      expect(yield* lit(above, { normalMap: "right", rotation: [0, 0, 90] })).toBeGreaterThan(
        yield* lit(above, { rotation: [0, 0, 90] }),
      )
      // Seen from behind, a card drawn on both sides is its front turned round, tilt and all:
      // turned half round y, `u` grows toward -x, and the back's tilt is the front's, reversed.
      const behind = (toward: Space.Vec3, map?: string) =>
        lit(toward, { rotation: [0, 180, 0], ...(map === undefined ? {} : { normalMap: map }) })
      expect(yield* behind(right, "right")).toBeGreaterThan(yield* behind(right))
      // Its scale says how much: none is flat, below zero the other way. The flat blue is flat.
      const level = yield* lit(right)
      expect(yield* lit(right, { normalMap: "right", material: { normalScale: 0 } })).toBe(level)
      expect(Math.abs((yield* lit(right, { normalMap: "level" })) - level)).toBeLessThanOrEqual(1)
      expect(yield* lit(left, { normalMap: "right", material: { normalScale: -1 } })).toBeGreaterThan(yield* lit(left))
      // However deep, past where the normals lie flat along the surface, it draws as that.
      expect(yield* lit(right, { normalMap: "right", material: { normalScale: 1e40 } })).toBe(
        yield* lit(right, { normalMap: "right", material: { normalScale: 1e6 } }),
      )
      // Painted over, the map still tilts the paint.
      expect(yield* lit(right, { normalMap: "right", texture: "paper" })).toBe(
        yield* lit(right, { normalMap: "right" }),
      )
      // A thing's own map is as deep as the thing says, whatever depth the surface gave its own.
      expect(yield* lit(right, { mesh: "shallow", normalMap: "right" })).toBe(yield* lit(right, { normalMap: "right" }))
      // A clear coat lies smooth over the relief: with nothing under it, a black card, the coat
      // alone shows, and shows alike with the map or without it.
      const coated = { color: "#000000", material: { coat: { roughness: 0.3 } } }
      expect(yield* lit(right, { ...coated, normalMap: "right" })).toBe(yield* lit(right, coated))
      expect(yield* lit(right, coated)).toBeGreaterThan(0)

      // A picture drawn for the frame, as a texture input, is a normal map when a thing lays it as
      // one, read as directions, as the source's are: ripples on water move.
      const ripples = new Map([["ripples", flat(218, 128, 218)]])
      expect(yield* lit(right, { normalMap: "ripples" }, ripples)).toBe(yield* lit(right, { normalMap: "right" }))
      expect(yield* lit(right, { texture: "ripples" }, ripples)).toBeGreaterThan(0)
      // So it is in a source that holds no normal map of its own: its meshes have tangents anyway.
      const plain = yield* spaceSource("Plain", { meshes: { card } })[PrepareId]
      const plainLit = (thing: Partial<Space.Thing>) =>
        Effect.gen(function* () {
          const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
          yield* plain.fill(
            canvas,
            {
              camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
              light: { direction: right, ambient: 0 },
              things: [{ mesh: "card", color: "#FFFFFF", ...thing }],
            },
            ripples,
          )
          return canvas.rgba[(20 * 40 + 20) * 4] ?? 0
        })
      expect(yield* plainLit({ normalMap: "ripples" })).toBe(yield* lit(right, { normalMap: "right" }))
      expect(yield* plainLit({ normalMap: "ripples" })).toBeGreaterThan(yield* plainLit({}))
      const both = yield* Effect.flip(
        drawer.fill(
          { width: 4, height: 4, rgba: new Uint8Array(64) },
          {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            things: [
              { mesh: "card", color: "#FFFFFF", normalMap: "ripples" },
              { mesh: "card", color: "#FFFFFF", texture: "ripples" },
            ],
          },
          ripples,
        ),
      )
      expect(both.message).toContain(
        `"ripples" is drawn once a frame, and things use it both as a texture and as a normal map`,
      )

      // What a thing names that isn't there says what to change.
      const failed = (thing: Omit<Space.Thing, "color">) =>
        Effect.flip(
          drawer.fill(
            { width: 4, height: 4, rgba: new Uint8Array(64) },
            {
              camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
              things: [{ color: "#FFFFFF", ...thing }],
            },
          ),
        )
      expect((yield* failed({ mesh: "card", normalMap: "rigth" })).message).toContain(
        `No normal map is named "rigth"; there are right, up, level, and the frame draws none of its own of that name`,
      )
      expect((yield* failed({ mesh: "card", normalMap: "paper" })).message).toContain(
        `"paper" is a texture of colors; a normal map goes in the source's normalMaps`,
      )
      expect((yield* failed({ mesh: "card", texture: "right" })).message).toContain(
        `"right" is a normal map, which tilts a surface's light, not a texture of colors: give it as the thing's normalMap`,
      )
      expect((yield* failed({ mesh: "bare", normalMap: "right" })).message).toContain(
        `The mesh "bare" has no texture coordinates to lay "right" by`,
      )
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("refuses tangents that aren't four numbers a vertex, a direction and a side", () =>
  Effect.gen(function* () {
    const card: Space.Mesh = Space.plane()
    const wrong = (tangents: Float32Array) =>
      Effect.flip(spaceSource("Tangents", { meshes: { card: { ...card, tangents } } })[PrepareId])
    const three = yield* wrong(new Float32Array(12).fill(1))
    expect(three.message).toContain("Its tangents are 12 numbers; its 4 vertices need four each")
    const none = yield* wrong(new Float32Array(16))
    expect(none.message).toContain("Vertex 0's tangent is [0, 0, 0, 0]: it needs a direction")
    // One that isn't a finite number, or points along the normal, lays no map either.
    const [nx = 0, ny = 0, nz = 0] = card.normals
    const endless = yield* wrong(Float32Array.from({ length: 16 }, (_, index) => [Infinity, 0, 0, 1][index % 4] ?? 0))
    expect(endless.message).toContain(
      "Vertex 0's tangent is [Infinity, 0, 0, 1]: it needs a direction along the surface",
    )
    const upright = yield* wrong(Float32Array.from({ length: 16 }, (_, index) => [nx, ny, nz, 1][index % 4] ?? 0))
    expect(upright.message).toContain("not along its normal")
    // Four a vertex, each a direction and a side, draw.
    const given = Float32Array.from({ length: 16 }, (_, index) => (index % 4 === 1 ? 0 : 1))
    yield* spaceSource("Tangents", { meshes: { card: { ...card, tangents: given } } })[PrepareId]
  }).pipe(Effect.provide(services)),
)
