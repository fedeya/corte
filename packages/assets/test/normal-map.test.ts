import { glb } from "../src/gltf.ts"
import { fit } from "../src/mesh-files.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { bumps, relieved, rounded } from "../../../tests/fixtures/normal-map.ts"

it.effect("reads a glTF material's normal map, its scale, and the tangents its mesh holds", () =>
  Effect.gen(function* () {
    const mesh = yield* glb(relieved({ scale: 0.5, tangents: true }))
    expect(mesh.surfaces).toEqual([
      {
        triangles: 2,
        name: "Hull",
        alpha: "opaque",
        material: { normalScale: 0.5, roughness: 0.6, metalness: 0 },
        normalMap: bumps,
      },
    ])
    expect(rounded(mesh.tangents)).toEqual([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1])
    // glTF's scale of 1, said or not, is the map as it was made: nothing to say.
    expect((yield* glb(relieved())).surfaces?.[0]?.material).toEqual({ roughness: 0.6, metalness: 0 })
    // Without tangents of its own, it holds none, and they're made when it's drawn; so too when
    // one of the file's is no direction, as on a degenerate triangle, points along the normal, or
    // has no side.
    expect((yield* glb(relieved())).tangents).toBeUndefined()
    expect((yield* glb(relieved({ tangents: true, degenerate: true }))).tangents).toBeUndefined()
    expect((yield* glb(relieved({ tangents: true, upright: true }))).tangents).toBeUndefined()
    expect((yield* glb(relieved({ tangents: true, sideless: true }))).tangents).toBeUndefined()
    // A node turns its tangents as it turns its points, and mirrored, `v` goes the other way.
    const turned = yield* glb(relieved({ tangents: true, node: "turns" }))
    expect(rounded(turned.tangents).slice(0, 4)).toEqual([0, 1, 0, 1])
    const mirrored = yield* glb(relieved({ tangents: true, node: "mirrors" }))
    expect(rounded(mirrored.tangents).slice(0, 4)).toEqual([-1, 0, 0, -1])
    // A map read by other texture coordinates can't be laid, and nothing tilts an unlit surface.
    const other = yield* glb(relieved({ texCoord: 1, scale: 0.5 }))
    expect(other.surfaces?.[0]).toEqual({
      triangles: 2,
      name: "Hull",
      alpha: "opaque",
      material: { roughness: 0.6, metalness: 0 },
      unread: [
        "Its normal texture isn't drawn: it's laid by texture coordinates 1, and Space lays pictures by the first",
      ],
    })
    const unlit = yield* glb(relieved({ unlit: true }))
    expect(unlit.surfaces?.[0]).toEqual({ triangles: 2, name: "Hull", alpha: "opaque", material: { unlit: true } })
    // Sized, a model keeps them.
    expect(fit(mesh, { size: 2 }).tangents).toEqual(mesh.tangents)
  }),
)
