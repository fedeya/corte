import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Base64 from "effect/encoding/Base64"
import type { Bone, Clip, Material, Mesh, MeshFile, Skin, Surface, Track, Vec3 } from "../space.ts"
import { laysBy, decoded as linearOf } from "./space-math.ts"
import {
  InvalidGltfError,
  InvalidObjError,
  MeshUnreadableError,
  SpaceError,
  UnknownMeshFormatError,
} from "./space-errors.ts"

// Mesh files read into meshes, apart from the public module: OBJ, glTF and GLB, each parsed from
// its text or bytes, and sized as `Space.file`'s `size` asks. `Space.file` names one for a source to
// read when it gets ready, and `Space.read` reads one into a film's own code.

const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const normalize = (a: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2])
  return length === 0 ? [0, 0, 0] : [a[0] / length, a[1] / length, a[2] / length]
}

const spaceError = (reason: SpaceError["reason"]) => new SpaceError({ reason })

/**
 * Runs a parser. It returns what's wrong with its input as a `Result`; a throw is input it didn't
 * expect, such as a buffer cut short under a `DataView`, and says what wasn't read.
 */
const parse = <A>(
  format: "obj" | "gltf",
  run: () => Result.Result<A, InvalidObjError | InvalidGltfError>,
): Effect.Effect<A, SpaceError> =>
  Effect.try({
    try: run,
    catch: (cause) => {
      const issue = `It couldn't be read: ${Predicate.isError(cause) ? cause.message : String(cause)}`
      return spaceError(format === "obj" ? new InvalidObjError({ issue }) : new InvalidGltfError({ issue }))
    },
  }).pipe(
    Effect.flatMap((parsed) =>
      Result.isSuccess(parsed) ? Effect.succeed(parsed.success) : Effect.fail(spaceError(parsed.failure)),
    ),
  )

/** Normals for every point, each the sum of the faces around it, so the surface shades smooth. */
const smoothNormals = (positions: ArrayLike<number>, triangles: ArrayLike<number>): Float32Array => {
  const normals = new Float32Array(positions.length)
  const point = (index: number): Vec3 => [
    positions[index * 3] ?? 0,
    positions[index * 3 + 1] ?? 0,
    positions[index * 3 + 2] ?? 0,
  ]
  for (let triangle = 0; triangle + 2 < triangles.length; triangle += 3) {
    const corners = [triangles[triangle] ?? 0, triangles[triangle + 1] ?? 0, triangles[triangle + 2] ?? 0]
    const [a = 0, b = 0, c = 0] = corners
    const facing = cross(subtract(point(b), point(a)), subtract(point(c), point(a)))
    for (const index of corners) {
      for (let axis = 0; axis < 3; axis++) {
        normals[index * 3 + axis] = (normals[index * 3 + axis] ?? 0) + (facing[axis] ?? 0)
      }
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const [x, y, z] = normalize([normals[index] ?? 0, normals[index + 1] ?? 0, normals[index + 2] ?? 0])
    normals.set([x, y, z], index)
  }
  return normals
}

/**
 * A mesh from the text of an OBJ file: its vertices, with colors when they have them
 * (`v x y z r g b`), its faces, split into triangles, its texture coordinates, and its normals,
 * or smooth ones when it has none. Materials are left out.
 */
export const obj = (text: string): Effect.Effect<Mesh, SpaceError> => parse("obj", () => fromObj(text))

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

// glTF: the parts of the JSON a mesh is read from, decoded with a Schema, and its binary buffers.
const Indices = Schema.Array(Schema.Int)
const Numbers = Schema.Array(Schema.Finite)
const GltfDocument = Schema.Struct({
  scene: Schema.optionalKey(Schema.Int),
  scenes: Schema.optionalKey(Schema.Array(Schema.Struct({ nodes: Schema.optionalKey(Indices) }))),
  nodes: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        mesh: Schema.optionalKey(Schema.Int),
        skin: Schema.optionalKey(Schema.Int),
        children: Schema.optionalKey(Indices),
        matrix: Schema.optionalKey(Numbers),
        translation: Schema.optionalKey(Numbers),
        rotation: Schema.optionalKey(Numbers),
        scale: Schema.optionalKey(Numbers),
      }),
    ),
  ),
  meshes: Schema.Array(
    Schema.Struct({
      primitives: Schema.Array(
        Schema.Struct({
          attributes: Schema.Record(Schema.String, Schema.Int),
          indices: Schema.optionalKey(Schema.Int),
          material: Schema.optionalKey(Schema.Int),
          mode: Schema.optionalKey(Schema.Int),
        }),
      ),
    }),
  ),
  accessors: Schema.Array(
    Schema.Struct({
      bufferView: Schema.optionalKey(Schema.Int),
      byteOffset: Schema.optionalKey(Schema.Int),
      componentType: Schema.Int,
      normalized: Schema.optionalKey(Schema.Boolean),
      count: Schema.Int,
      type: Schema.Literals(["SCALAR", "VEC2", "VEC3", "VEC4", "MAT2", "MAT3", "MAT4"]),
      sparse: Schema.optionalKey(Schema.Unknown),
    }),
  ),
  bufferViews: Schema.Array(
    Schema.Struct({
      buffer: Schema.Int,
      byteOffset: Schema.optionalKey(Schema.Int),
      byteLength: Schema.Int,
      byteStride: Schema.optionalKey(Schema.Int),
    }),
  ),
  buffers: Schema.Array(Schema.Struct({ uri: Schema.optionalKey(Schema.String), byteLength: Schema.Int })),
  materials: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        pbrMetallicRoughness: Schema.optionalKey(
          Schema.Struct({
            baseColorFactor: Schema.optionalKey(Numbers),
            baseColorTexture: Schema.optionalKey(Schema.Struct({ index: Schema.Int })),
            metallicFactor: Schema.optionalKey(Schema.Finite),
            roughnessFactor: Schema.optionalKey(Schema.Finite),
            metallicRoughnessTexture: Schema.optionalKey(
              Schema.Struct({ index: Schema.Int, texCoord: Schema.optionalKey(Schema.Int) }),
            ),
          }),
        ),
        normalTexture: Schema.optionalKey(
          Schema.Struct({
            index: Schema.Int,
            texCoord: Schema.optionalKey(Schema.Int),
            scale: Schema.optionalKey(Schema.Finite),
          }),
        ),
        extensions: Schema.optionalKey(
          Schema.Struct({
            KHR_materials_clearcoat: Schema.optionalKey(
              Schema.Struct({
                clearcoatFactor: Schema.optionalKey(Schema.Finite),
                clearcoatTexture: Schema.optionalKey(Schema.Struct({ index: Schema.Int })),
                clearcoatRoughnessFactor: Schema.optionalKey(Schema.Finite),
                clearcoatRoughnessTexture: Schema.optionalKey(Schema.Struct({ index: Schema.Int })),
              }),
            ),
            KHR_materials_unlit: Schema.optionalKey(Schema.Struct({})),
          }),
        ),
      }),
    ),
  ),
  textures: Schema.optionalKey(Schema.Array(Schema.Struct({ source: Schema.optionalKey(Schema.Int) }))),
  images: Schema.optionalKey(
    Schema.Array(Schema.Struct({ bufferView: Schema.optionalKey(Schema.Int), uri: Schema.optionalKey(Schema.String) })),
  ),
  skins: Schema.optionalKey(
    Schema.Array(Schema.Struct({ joints: Indices, inverseBindMatrices: Schema.optionalKey(Schema.Int) })),
  ),
  animations: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        channels: Schema.Array(
          Schema.Struct({
            sampler: Schema.Int,
            target: Schema.Struct({ node: Schema.optionalKey(Schema.Int), path: Schema.String }),
          }),
        ),
        samplers: Schema.Array(
          Schema.Struct({
            input: Schema.Int,
            output: Schema.Int,
            interpolation: Schema.optionalKey(Schema.Literals(["LINEAR", "STEP", "CUBICSPLINE"])),
          }),
        ),
      }),
    ),
  ),
})
type GltfDocument = typeof GltfDocument.Type

const decodeGltf = Schema.decodeUnknownEffect(Schema.fromJsonString(GltfDocument))
const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 } as const
// glTF's component types: how many bytes each takes, and the largest it holds, for normalized ones.
const componentBytes = new Map([
  [5120, 1],
  [5121, 1],
  [5122, 2],
  [5123, 2],
  [5125, 4],
  [5126, 4],
])
const componentMaxima = new Map([
  [5120, 127],
  [5121, 255],
  [5122, 32_767],
  [5123, 65_535],
  [5125, 4_294_967_295],
])

/** A column-major 4 by 4 matrix, as glTF writes them. */
type Matrix4 = ReadonlyArray<number>
const identity4: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const multiply4 = (a: Matrix4, b: Matrix4): Matrix4 =>
  Array.from({ length: 16 }, (_, index) => {
    const [column, row] = [Math.floor(index / 4), index % 4]
    let sum = 0
    for (let k = 0; k < 4; k++) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0)
    return sum
  })

/** A node's matrix, or its translation, rotation (a quaternion) and scale, as one matrix. */
const nodeMatrix = (node: NonNullable<GltfDocument["nodes"]>[number]): Matrix4 => {
  if (node.matrix !== undefined && node.matrix.length === 16) return node.matrix
  const [tx = 0, ty = 0, tz = 0] = node.translation ?? []
  const [x = 0, y = 0, z = 0, w = 1] = node.rotation ?? []
  const [sx = 1, sy = 1, sz = 1] = node.scale ?? []
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ]
}

/**
 * Every mesh of a glTF document's scene, placed by its nodes, colored by its materials, as one
 * mesh. Meshes with a skin keep their vertices where the skin expects them, and bring the
 * skeleton, every node a bone, and the document's animations as its clips.
 */
/** An accessor's items, read from its buffer. */
interface Accessor {
  readonly count: number
  readonly size: number
  readonly value: (item: number, component: number) => number
}

const fromGltf = (
  document: GltfDocument,
  buffers: ReadonlyArray<Uint8Array>,
): Result.Result<Mesh, InvalidGltfError> => {
  const read = (index: number | undefined): Result.Result<Accessor, InvalidGltfError> => {
    const accessor = index === undefined ? undefined : document.accessors[index]
    if (accessor === undefined) {
      return Result.fail(new InvalidGltfError({ issue: `The glTF names accessor ${index}, which it doesn't have` }))
    }
    if (accessor.sparse !== undefined) {
      return Result.fail(new InvalidGltfError({ issue: "Sparse glTF accessors aren't read" }))
    }
    const view = accessor.bufferView === undefined ? undefined : document.bufferViews[accessor.bufferView]
    const buffer = view === undefined ? undefined : buffers[view.buffer]
    if (view === undefined || buffer === undefined) {
      return Result.fail(new InvalidGltfError({ issue: `Accessor ${index} has no buffer to read` }))
    }
    const size = components[accessor.type]
    const bytes = componentBytes.get(accessor.componentType)
    if (bytes === undefined) {
      return Result.fail(
        new InvalidGltfError({ issue: `Accessor ${index} has component type ${accessor.componentType}` }),
      )
    }
    const stride = view.byteStride ?? size * bytes
    const start = buffer.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
    if (start - buffer.byteOffset + stride * (accessor.count - 1) + size * bytes > buffer.byteLength) {
      return Result.fail(new InvalidGltfError({ issue: `Accessor ${index} reads past the end of its buffer` }))
    }
    const data = new DataView(buffer.buffer, start)
    const maximum = componentMaxima.get(accessor.componentType) ?? 1
    const value = (item: number, component: number): number => {
      const at = item * stride + component * bytes
      const raw =
        accessor.componentType === 5126
          ? data.getFloat32(at, true)
          : accessor.componentType === 5125
            ? data.getUint32(at, true)
            : accessor.componentType === 5123
              ? data.getUint16(at, true)
              : accessor.componentType === 5122
                ? data.getInt16(at, true)
                : accessor.componentType === 5121
                  ? data.getUint8(at)
                  : data.getInt8(at)
      return accessor.normalized === true ? Math.max(-1, raw / maximum) : raw
    }
    return Result.succeed({ count: accessor.count, size, value })
  }
  const positions: Array<number> = []
  const normals: Array<number> = []
  const colors: Array<number> = []
  const uvs: Array<number> = []
  let textured = false
  // Tangents, kept when every primitive holds its own; otherwise they're made for the whole mesh.
  const tangents: Array<number> = []
  let everyTangent = true
  const triangles: Array<number> = []
  // Each primitive's triangles, in order, and the material it names.
  const drawn: Array<{
    readonly triangles: number
    readonly material: number | undefined
    /** Whether it has texture coordinates for a finish to be painted by. */
    readonly coordinates: boolean
  }> = []
  const joints: Array<number> = []
  const weights: Array<number> = []
  // Every skin's joints, one after another: where each skin's start.
  const skinStarts: Array<number> = []
  let jointCount = 0
  for (const skin of document.skins ?? []) {
    skinStarts.push(jointCount)
    jointCount += skin.joints.length
  }
  let skinned = false
  const place = (meshIndex: number, placement: Matrix4, skin: number | undefined) =>
    Result.gen(function* () {
      const mesh = document.meshes[meshIndex]
      if (mesh === undefined) {
        return yield* Result.fail(
          new InvalidGltfError({ issue: `A node names mesh ${meshIndex}, which the glTF doesn't have` }),
        )
      }
      for (const primitive of mesh.primitives) {
        // Only triangles: points and lines draw nothing here.
        if (primitive.mode !== undefined && primitive.mode !== 4) continue
        const position = yield* read(primitive.attributes["POSITION"])
        // A skinned primitive's vertices stay where its skin expects them: its node doesn't move them.
        const bound =
          skin !== undefined &&
          primitive.attributes["JOINTS_0"] !== undefined &&
          primitive.attributes["WEIGHTS_0"] !== undefined
        const matrix = bound ? identity4 : placement
        const m = (index: number) => matrix[index] ?? 0
        if (bound) {
          skinned = true
          const own = yield* read(primitive.attributes["JOINTS_0"])
          const share = yield* read(primitive.attributes["WEIGHTS_0"])
          const start = skinStarts[skin] ?? 0
          for (let item = 0; item < position.count; item++) {
            const values = [0, 1, 2, 3].map((k) => share.value(item, k))
            const total = values.reduce((sum, value) => sum + value, 0) || 1
            for (let k = 0; k < 4; k++) {
              joints.push(start + own.value(item, k))
              weights.push((values[k] ?? 0) / total)
            }
          }
        } else {
          for (let item = 0; item < position.count; item++) {
            joints.push(0, 0, 0, 0)
            weights.push(0, 0, 0, 0)
          }
        }
        const base = positions.length / 3
        const local: Array<number> = []
        for (let item = 0; item < position.count; item++) {
          const [x, y, z] = [position.value(item, 0), position.value(item, 1), position.value(item, 2)]
          local.push(x, y, z)
          positions.push(
            m(0) * x + m(4) * y + m(8) * z + m(12),
            m(1) * x + m(5) * y + m(9) * z + m(13),
            m(2) * x + m(6) * y + m(10) * z + m(14),
          )
        }
        const indices = primitive.indices === undefined ? undefined : yield* read(primitive.indices)
        const corners =
          indices === undefined
            ? Array.from({ length: position.count }, (_, index) => index)
            : Array.from({ length: indices.count }, (_, index) => indices.value(index, 0))
        const given =
          primitive.attributes["NORMAL"] === undefined ? undefined : yield* read(primitive.attributes["NORMAL"])
        const own = given === undefined ? smoothNormals(local, corners) : undefined
        for (let item = 0; item < position.count; item++) {
          const [x, y, z] =
            given === undefined
              ? [own?.[item * 3] ?? 0, own?.[item * 3 + 1] ?? 0, own?.[item * 3 + 2] ?? 0]
              : [given.value(item, 0), given.value(item, 1), given.value(item, 2)]
          normals.push(
            ...normalize([
              m(0) * x + m(4) * y + m(8) * z,
              m(1) * x + m(5) * y + m(9) * z,
              m(2) * x + m(6) * y + m(10) * z,
            ]),
          )
        }
        const along =
          primitive.attributes["TANGENT"] === undefined ? undefined : yield* read(primitive.attributes["TANGENT"])
        everyTangent &&= along !== undefined && along.size >= 4
        if (everyTangent && along !== undefined) {
          // A tangent lies along the surface, so it turns as its points do; mirrored, `v` goes the other way.
          const mirror =
            m(0) * (m(5) * m(10) - m(6) * m(9)) -
              m(4) * (m(1) * m(10) - m(2) * m(9)) +
              m(8) * (m(1) * m(6) - m(2) * m(5)) <
            0
          for (let item = 0; item < position.count; item++) {
            const [x = 0, y = 0, z = 0, w = 1] = [0, 1, 2, 3].map((k) => along.value(item, k))
            const turned: Vec3 = [
              m(0) * x + m(4) * y + m(8) * z,
              m(1) * x + m(5) * y + m(9) * z,
              m(2) * x + m(6) * y + m(10) * z,
            ]
            const at = (base + item) * 3
            const normal: Vec3 = [normals[at] ?? 0, normals[at + 1] ?? 0, normals[at + 2] ?? 0]
            // A file's tangent that can't lay a map, no direction as on a degenerate triangle, one
            // along the normal, or a side that's neither 1 nor -1, makes its mesh's tangents be made
            // instead, as MikkTSpace makes them.
            if (!laysBy([...turned, w], normal)) {
              everyTangent = false
              break
            }
            tangents.push(...normalize(turned), w < 0 !== mirror ? -1 : 1)
          }
        }
        const material = primitive.material === undefined ? undefined : document.materials?.[primitive.material]
        const [r = 1, g = 1, b = 1] = material?.pbrMetallicRoughness?.baseColorFactor ?? []
        const shade =
          primitive.attributes["COLOR_0"] === undefined ? undefined : yield* read(primitive.attributes["COLOR_0"])
        for (let item = 0; item < position.count; item++) {
          colors.push(
            r * (shade?.value(item, 0) ?? 1),
            g * (shade?.value(item, 1) ?? 1),
            b * (shade?.value(item, 2) ?? 1),
          )
        }
        const coordinates =
          primitive.attributes["TEXCOORD_0"] === undefined ? undefined : yield* read(primitive.attributes["TEXCOORD_0"])
        textured ||= coordinates !== undefined
        for (let item = 0; item < position.count; item++) {
          uvs.push(coordinates?.value(item, 0) ?? 0, coordinates?.value(item, 1) ?? 0)
        }
        for (const corner of corners) {
          if (corner < 0 || corner >= position.count) {
            return yield* Result.fail(
              new InvalidGltfError({
                issue: `A glTF triangle names vertex ${corner}, and there are ${position.count}`,
              }),
            )
          }
          triangles.push(base + corner)
        }
        drawn.push({
          triangles: Math.floor(corners.length / 3),
          material: primitive.material,
          coordinates: coordinates !== undefined,
        })
      }
    })
  const visit = (index: number, parent: Matrix4, depth: number): Result.Result<void, InvalidGltfError> =>
    Result.gen(function* () {
      const node = document.nodes?.[index]
      if (node === undefined || depth > 64) {
        return yield* Result.fail(new InvalidGltfError({ issue: `The glTF's nodes name node ${index}, or loop` }))
      }
      const matrix = multiply4(parent, nodeMatrix(node))
      if (node.mesh !== undefined) yield* place(node.mesh, matrix, node.skin)
      for (const child of node.children ?? []) yield* visit(child, matrix, depth + 1)
    })
  return Result.gen(function* () {
    const roots = document.scenes?.[document.scene ?? 0]?.nodes
    if (roots !== undefined) for (const root of roots) yield* visit(root, identity4, 0)
    else for (const index of document.meshes.keys()) yield* place(index, identity4, undefined)
    if (triangles.length === 0) return yield* Result.fail(new InvalidGltfError({ issue: "The glTF has no triangles" }))
    const image = textured ? imageOf(document, buffers) : undefined
    const skin = skinned
      ? yield* skinOf(document, read, Float32Array.from(joints), Float32Array.from(weights))
      : undefined
    // A surface a primitive, as glTF draws them: each its own, and sorted by where it is when clear.
    // A finish is read from a material's metallic-roughness texture once, however many use it.
    const pictures = new Map<number, Uint8Array | undefined>()
    const pictureAt = (texture: number) => {
      if (!pictures.has(texture)) pictures.set(texture, bytesOf(document, buffers, texture))
      return pictures.get(texture)
    }
    const surfaces = drawn.map(({ triangles: count, material: index, coordinates }): Surface => {
      const material = index === undefined ? undefined : document.materials?.[index]
      const texture = material?.pbrMetallicRoughness?.metallicRoughnessTexture
      const finish =
        coordinates && texture !== undefined && (texture.texCoord ?? 0) === 0 ? pictureAt(texture.index) : undefined
      const relief = material?.normalTexture
      const normalMap =
        coordinates && relief !== undefined && (relief.texCoord ?? 0) === 0 ? pictureAt(relief.index) : undefined
      const made = materialOf(material, finish !== undefined, normalMap !== undefined)
      const lit = made?.unlit !== true
      return {
        triangles: count,
        ...(material?.name === undefined ? {} : { name: material.name }),
        ...(made === undefined ? {} : { material: made }),
        ...(finish === undefined || !lit ? {} : { finish }),
        ...(normalMap === undefined || !lit ? {} : { normalMap }),
      }
    })
    const mesh: Mesh = {
      positions: Float32Array.from(positions),
      normals: Float32Array.from(normals),
      colors: Float32Array.from(colors),
      triangles: Uint32Array.from(triangles),
      doubleSided: true,
      ...(textured ? { uvs: Float32Array.from(uvs) } : {}),
      ...(textured && everyTangent && tangents.length > 0 ? { tangents: Float32Array.from(tangents) } : {}),
      ...(image === undefined ? {} : { image }),
      ...(skin === undefined ? {} : { skin }),
      ...(surfaces.some((surface) => Object.keys(surface).length > 1) ? { surfaces } : {}),
    }
    return mesh
  })
}

type GltfMaterial = NonNullable<GltfDocument["materials"]>[number]

const share = (value: number) => Math.min(1, Math.max(0, value))

/**
 * What a glTF material is made of, as Space's materials say it: its metalness and roughness, as
 * glTF's defaults of 1 have them when it doesn't say, its clear coat, or unlit. None without one.
 * Its metallic-roughness texture is the surface's finish, which these scale, when `finished`; one
 * that can't be read, from other texture coordinates or another file, leaves the surface matte
 * unless a thing says, as its factors alone would make it a dull metal. A coat from a texture,
 * which a surface can't hold, leaves it uncoated, and a coat's roughness from one Space's default.
 * Its normal map's `scale` is its `normalScale` when the map is read, `relieved`.
 */
const materialOf = (material: GltfMaterial | undefined, finished: boolean, relieved: boolean): Material | undefined => {
  if (material === undefined) return undefined
  if (material.extensions?.KHR_materials_unlit !== undefined) return { unlit: true }
  const pbr = material.pbrMetallicRoughness
  const coat = material.extensions?.KHR_materials_clearcoat
  const strength = coat?.clearcoatTexture === undefined ? share(coat?.clearcoatFactor ?? 0) : 0
  const scale = material.normalTexture?.scale
  const made: Material = {
    ...(relieved && scale !== undefined && scale !== 1 ? { normalScale: scale } : {}),
    ...(pbr?.metallicRoughnessTexture === undefined || finished
      ? { roughness: share(pbr?.roughnessFactor ?? 1), metalness: share(pbr?.metallicFactor ?? 1) }
      : {}),
    ...(strength > 0
      ? {
          coat: {
            strength,
            ...(coat?.clearcoatRoughnessTexture === undefined
              ? { roughness: share(coat?.clearcoatRoughnessFactor ?? 0) }
              : {}),
          },
        }
      : {}),
  }
  return Object.keys(made).length === 0 ? undefined : made
}

/** The bytes of a glTF's texture's image, in a buffer or a data URI. */
const bytesOf = (
  document: GltfDocument,
  buffers: ReadonlyArray<Uint8Array>,
  texture: number,
): Uint8Array | undefined => {
  const source = document.textures?.[texture]?.source
  const image = source === undefined ? undefined : document.images?.[source]
  if (image === undefined) return undefined
  if (image.bufferView !== undefined) {
    const view = document.bufferViews[image.bufferView]
    const buffer = view === undefined ? undefined : buffers[view.buffer]
    if (view !== undefined && buffer !== undefined) {
      return buffer.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)
    }
  }
  const embedded = image.uri === undefined ? null : /^data:[^,]*;base64,(.*)$/.exec(image.uri)
  if (embedded !== null) {
    const decoded = Base64.decode(embedded[1] ?? "")
    if (decoded._tag === "Success") return decoded.success
  }
  return undefined
}

/** The bytes of the first base color texture a glTF's materials use. */
const imageOf = (document: GltfDocument, buffers: ReadonlyArray<Uint8Array>): Uint8Array | undefined => {
  for (const material of document.materials ?? []) {
    const texture = material.pbrMetallicRoughness?.baseColorTexture?.index
    const bytes = texture === undefined ? undefined : bytesOf(document, buffers, texture)
    if (bytes !== undefined) return bytes
  }
  return undefined
}

/** A glTF document's skeleton, every node a bone, its skins' joints in a row, and its animations. */
const skinOf = (
  document: GltfDocument,
  read: (index: number | undefined) => Result.Result<Accessor, InvalidGltfError>,
  joints: Float32Array,
  weights: Float32Array,
): Result.Result<Skin, InvalidGltfError> =>
  Result.gen(function* () {
    const nodes = document.nodes ?? []
    const parents = nodes.map(() => -1)
    nodes.forEach((node, index) => {
      for (const child of node.children ?? []) parents[child] = index
    })
    const bones = nodes.map((node, index): Bone => {
      if (node.matrix !== undefined && node.matrix.length === 16) {
        // A matrix, split into a move, a turn and a size, so its animations can replace each.
        const m = (k: number) => node.matrix?.[k] ?? 0
        const scale: Vec3 = [Math.hypot(m(0), m(1), m(2)), Math.hypot(m(4), m(5), m(6)), Math.hypot(m(8), m(9), m(10))]
        const r = (column: number, row: number) => m(column * 4 + row) / (scale[column] || 1)
        const trace = r(0, 0) + r(1, 1) + r(2, 2)
        const w = Math.sqrt(Math.max(0, 1 + trace)) / 2
        const quaternion =
          w > 1e-6
            ? ([
                (r(1, 2) - r(2, 1)) / (4 * w),
                (r(2, 0) - r(0, 2)) / (4 * w),
                (r(0, 1) - r(1, 0)) / (4 * w),
                w,
              ] as const)
            : ([0, 0, 0, 1] as const)
        return {
          name: node.name ?? `node ${index}`,
          parent: parents[index] ?? -1,
          translation: [m(12), m(13), m(14)],
          rotation: quaternion,
          scale,
        }
      }
      const [tx = 0, ty = 0, tz = 0] = node.translation ?? []
      const [x = 0, y = 0, z = 0, w = 1] = node.rotation ?? []
      const [sx = 1, sy = 1, sz = 1] = node.scale ?? []
      return {
        name: node.name ?? `node ${index}`,
        parent: parents[index] ?? -1,
        translation: [tx, ty, tz],
        rotation: [x, y, z, w],
        scale: [sx, sy, sz],
      }
    })
    const jointBones: Array<number> = []
    const inverseBind: Array<number> = []
    for (const skin of document.skins ?? []) {
      const matrices = skin.inverseBindMatrices === undefined ? undefined : yield* read(skin.inverseBindMatrices)
      skin.joints.forEach((bone, joint) => {
        jointBones.push(bone)
        for (let k = 0; k < 16; k++) {
          inverseBind.push(matrices === undefined ? (identity4[k] ?? 0) : matrices.value(joint, k))
        }
      })
    }
    const clips: Record<string, Clip> = {}
    for (const [index, animation] of (document.animations ?? []).entries()) {
      const tracks: Array<Track> = []
      let duration = 0
      for (const channel of animation.channels) {
        const sampler = animation.samplers[channel.sampler]
        const path = channel.target.path
        if (
          sampler === undefined ||
          channel.target.node === undefined ||
          (path !== "translation" && path !== "rotation" && path !== "scale")
        ) {
          continue
        }
        const input = yield* read(sampler.input)
        const output = yield* read(sampler.output)
        const times = Float32Array.from({ length: input.count }, (_, item) => input.value(item, 0))
        const values = Float32Array.from({ length: output.count * output.size }, (_, at) =>
          output.value(Math.floor(at / output.size), at % output.size),
        )
        duration = Math.max(duration, times.at(-1) ?? 0)
        tracks.push({
          bone: channel.target.node,
          path,
          times,
          values,
          interpolation: sampler.interpolation ?? "LINEAR",
        })
      }
      clips[animation.name ?? `clip ${index}`] = { duration, tracks }
    }
    const skin: Skin = { joints, weights, bones, jointBones, inverseBind: Float32Array.from(inverseBind), clips }
    return skin
  })

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length))

/**
 * A mesh from a binary glTF file, a GLB: its JSON and its one binary buffer, in one file.
 */
export const glb = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== "glTF") {
    return yield* spaceError(new InvalidGltfError({ issue: "This isn't a GLB: it doesn't start with glTF" }))
  }
  const jsonLength = view.getUint32(12, true)
  if (ascii(bytes, 16, 4) !== "JSON" || 20 + jsonLength > bytes.length) {
    return yield* spaceError(new InvalidGltfError({ issue: "The GLB's first chunk isn't its JSON" }))
  }
  const json = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))
  const binaryAt = 20 + jsonLength
  const binary =
    binaryAt + 8 <= bytes.length && ascii(bytes, binaryAt + 4, 3) === "BIN"
      ? bytes.subarray(binaryAt + 8, binaryAt + 8 + view.getUint32(binaryAt, true))
      : new Uint8Array()
  const document = yield* decodeGltf(json).pipe(
    Effect.mapError(({ message }) =>
      spaceError(new InvalidGltfError({ issue: `The GLB's JSON isn't glTF: ${message}` })),
    ),
  )
  return yield* parse("gltf", () =>
    fromGltf(
      document,
      document.buffers.map(() => binary),
    ),
  )
})

const notEmbedded = (uri: string) =>
  Effect.fail(spaceError(new InvalidGltfError({ issue: `The glTF's buffer "${uri}" isn't embedded` })))

/**
 * A mesh from a glTF file's JSON. Its buffers are embedded as data URIs, or `buffer` reads the
 * ones it names by URI, such as a `.bin` beside it, and may fail with errors of its own.
 */
export const gltf = Effect.fnUntraced(function* <E = never, R = never>(
  json: string,
  buffer?: (uri: string) => Effect.Effect<Uint8Array, E, R>,
) {
  const document = yield* decodeGltf(json).pipe(
    Effect.mapError(({ message }) => spaceError(new InvalidGltfError({ issue: `This JSON isn't glTF: ${message}` }))),
  )
  const buffers = yield* Effect.forEach(document.buffers, ({ uri }): Effect.Effect<Uint8Array, SpaceError | E, R> => {
    if (uri === undefined) return Effect.succeed(new Uint8Array())
    const embedded = /^data:[^,]*;base64,(.*)$/.exec(uri)
    if (embedded === null) return buffer === undefined ? notEmbedded(uri) : buffer(uri)
    const decoded = Base64.decode(embedded[1] ?? "")
    return decoded._tag === "Success"
      ? Effect.succeed(decoded.success)
      : Effect.fail(spaceError(new InvalidGltfError({ issue: "An embedded glTF buffer isn't base64" })))
  })
  return yield* parse("gltf", () => fromGltf(document, buffers))
})

/**
 * A mesh made `size` units across its longest side, centered on the y axis, and standing on the
 * ground at y = 0: models come in any size, and this is the one to place them by.
 */
export const fit = (mesh: Mesh, { size = 1 }: { readonly size?: number } = {}): Mesh => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let index = 0; index < mesh.positions.length; index++) {
    const axis = index % 3
    low[axis] = Math.min(low[axis] ?? 0, mesh.positions[index] ?? 0)
    high[axis] = Math.max(high[axis] ?? 0, mesh.positions[index] ?? 0)
  }
  const extent = Math.max(...[0, 1, 2].map((axis) => (high[axis] ?? 0) - (low[axis] ?? 0)))
  const factor = extent > 0 ? size / extent : 1
  const shift = [((low[0] ?? 0) + (high[0] ?? 0)) / 2, low[1] ?? 0, ((low[2] ?? 0) + (high[2] ?? 0)) / 2]
  // A skinned mesh's vertices are where its skeleton expects them: it's moved after it's bent.
  if (mesh.skin !== undefined) {
    const [x = 0, y = 0, z = 0] = shift
    return { ...mesh, placed: [factor, 0, 0, -x * factor, 0, factor, 0, -y * factor, 0, 0, factor, -z * factor] }
  }
  return { ...mesh, positions: mesh.positions.map((value, index) => (value - (shift[index % 3] ?? 0)) * factor) }
}

/** Reads a mesh file, and the buffers a glTF names beside it. */
export const load = Effect.fnUntraced(function* (reference: MeshFile) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const location =
    typeof reference.path === "string"
      ? path.resolve(reference.path)
      : yield* path
          .fromFileUrl(reference.path)
          .pipe(
            Effect.mapError((cause) => spaceError(new MeshUnreadableError({ path: String(reference.path), cause }))),
          )
  const readFile = (file: string) =>
    fs.readFile(file).pipe(Effect.mapError((cause) => spaceError(new MeshUnreadableError({ path: file, cause }))))
  const extension = path.extname(location).toLowerCase()
  const bytes = yield* readFile(location)
  const mesh =
    extension === ".obj"
      ? yield* obj(new TextDecoder().decode(bytes))
      : extension === ".glb"
        ? yield* glb(bytes)
        : extension === ".gltf"
          ? yield* gltf(new TextDecoder().decode(bytes), (uri) =>
              readFile(path.join(path.dirname(location), decodeURIComponent(uri))),
            )
          : yield* spaceError(new UnknownMeshFormatError({ path: location }))
  return reference.size === undefined ? mesh : fit(mesh, { size: reference.size })
})
