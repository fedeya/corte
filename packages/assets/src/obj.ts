import { toLinear as linearOf } from "@corte/runtime/Color"
import { unit as normalize } from "@corte/runtime/Vector"
import * as Result from "effect/Result"
import type { Mesh } from "./mesh-data.ts"
import { smoothNormals } from "./mesh-geometry.ts"
import { parse } from "./mesh-parser.ts"
import { InvalidObjError } from "./meshes.ts"

/**
 * A mesh from the text of an OBJ file: its vertices, with colors when they have them
 * (`v x y z r g b`), its faces, split into triangles, its texture coordinates, and its normals,
 * or smooth ones when it has none. Materials are left out.
 */
export const obj = (text: string) =>
  parse(
    (issue) => new InvalidObjError({ issue }),
    () => fromObj(text),
  )

const fromObj = (text: string): Result.Result<Mesh, InvalidObjError> =>
  Result.gen(function* () {
    const points: Array<number> = []
    const shades: Array<number> = []
    const given: Array<number> = []
    const coordinates: Array<number> = []
    const corners: Array<{
      readonly point: number
      readonly uv: number | undefined
      readonly normal: number | undefined
    }> = []
    let colored = false
    const resolve = (field: string | undefined, count: number): Result.Result<number | undefined, InvalidObjError> => {
      const index = Number.parseInt(field ?? "", 10)
      if (!Number.isInteger(index) || index === 0) return Result.succeed(undefined)
      const resolved = index > 0 ? index - 1 : count + index
      return resolved < 0 || resolved >= count
        ? Result.fail(new InvalidObjError({ issue: `A face names vertex ${index}, and there are ${count}` }))
        : Result.succeed(resolved)
    }
    for (const [number, raw] of text.split("\n").entries()) {
      const [tag, ...fields] = raw.trim().split(/\s+/)
      const values = fields.map(Number)
      if (tag === "v") {
        const [x, y, z, r, g, b] = values
        if (![x, y, z].every(Number.isFinite)) {
          return yield* Result.fail(
            new InvalidObjError({ issue: `Line ${number + 1} has a vertex without three numbers` }),
          )
        }
        points.push(x ?? 0, y ?? 0, z ?? 0)
        const shade = [r, g, b].every((value) => value !== undefined && Number.isFinite(value))
        colored ||= shade
        shades.push(...(shade ? [r ?? 1, g ?? 1, b ?? 1] : [1, 1, 1]))
      } else if (tag === "vn") {
        given.push(values[0] ?? 0, values[1] ?? 0, values[2] ?? 0)
      } else if (tag === "vt") {
        // OBJ counts v up from the bottom; textures here count it down from the top.
        coordinates.push(values[0] ?? 0, 1 - (values[1] ?? 0))
      } else if (tag === "f") {
        const refs: Array<(typeof corners)[number]> = []
        for (const field of fields) {
          const [point, uv, normal] = field.split("/")
          const resolved = yield* resolve(point, points.length / 3)
          if (resolved === undefined) {
            return yield* Result.fail(
              new InvalidObjError({ issue: `Line ${number + 1} has a face corner without a vertex` }),
            )
          }
          refs.push({
            point: resolved,
            uv: uv === undefined || uv === "" ? undefined : yield* resolve(uv, coordinates.length / 2),
            normal: normal === undefined || normal === "" ? undefined : yield* resolve(normal, given.length / 3),
          })
        }
        const [first] = refs
        // A face of any number of corners, as a fan of triangles from its first.
        for (let corner = 1; first !== undefined && corner + 1 < refs.length; corner++) {
          const [b, c] = [refs[corner], refs[corner + 1]]
          if (b !== undefined && c !== undefined) corners.push(first, b, c)
        }
      }
    }
    if (corners.length === 0) return yield* Result.fail(new InvalidObjError({ issue: "The OBJ has no faces" }))
    const smooth = smoothNormals(
      points,
      corners.map(({ point }) => point),
    )
    const positions = new Float32Array(corners.length * 3)
    const normals = new Float32Array(corners.length * 3)
    const colors = new Float32Array(corners.length * 3)
    const uvs = new Float32Array(corners.length * 2)
    const textured = corners.some(({ uv }) => uv !== undefined)
    corners.forEach(({ point, uv, normal }, index) => {
      if (uv !== undefined) uvs.set([coordinates[uv * 2] ?? 0, coordinates[uv * 2 + 1] ?? 0], index * 2)
      for (let axis = 0; axis < 3; axis++) {
        positions[index * 3 + axis] = points[point * 3 + axis] ?? 0
        // Written as sRGB, as three.js reads them; a mesh's colors are linear light.
        colors[index * 3 + axis] = linearOf(shades[point * 3 + axis] ?? 1)
      }
      const [x, y, z] =
        normal === undefined
          ? [smooth[point * 3] ?? 0, smooth[point * 3 + 1] ?? 0, smooth[point * 3 + 2] ?? 0]
          : normalize([given[normal * 3] ?? 0, given[normal * 3 + 1] ?? 0, given[normal * 3 + 2] ?? 0])
      normals.set([x, y, z], index * 3)
    })
    return {
      positions,
      normals,
      triangles: Uint32Array.from({ length: corners.length }, (_, index) => index),
      doubleSided: true,
      ...(colored ? { colors } : {}),
      ...(textured ? { uvs } : {}),
    } satisfies Mesh
  })
