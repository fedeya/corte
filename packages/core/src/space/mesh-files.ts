import {
  type Accessor,
  type Document,
  type GLTF,
  type JSONDocument,
  type Material as GltfMaterial,
  type Mesh as GltfMesh,
  type Node,
  type Skin as GltfSkin,
  type Texture,
  type TextureInfo,
  Logger,
  MathUtils,
  PlatformIO,
  Primitive,
} from "@gltf-transform/core"
import { ALL_EXTENSIONS, type Clearcoat, type EmissiveStrength } from "@gltf-transform/extensions"
import { createDecoderModule } from "draco3dgltf"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { mat3, mat4, type ReadonlyMat4, vec3 } from "gl-matrix"
import { MeshoptDecoder } from "meshoptimizer/decoder"
import type { ModelNode, ModelScene, Clip, Material, Mesh, MeshFile, Skin, Surface, Track } from "../space.ts"
import { atNode, decodeObjects } from "./gltf-objects.ts"
import { blend, smoothNormals, type Morph } from "./morph.ts"
import { laysBy, unit as normalize, decoded as linearOf } from "./math.ts"
import { InvalidGltfError, InvalidObjError, MeshUnreadableError, SpaceError, UnknownMeshFormatError } from "./errors.ts"

// Mesh files read into meshes, apart from the public module: OBJ, glTF and GLB, each parsed from
// its text or bytes, and sized as `Space.file`'s `size` asks. `Space.file` names one for a source to
// read when it gets ready, and `Space.read` reads one into a film's own code. glTF Transform reads
// glTF, compressed meshes included; this module turns its document into a Space mesh.

const spaceError = (reason: SpaceError["reason"]) => new SpaceError({ reason })
const unreadable = (cause: unknown) => (Predicate.isError(cause) ? cause.message : String(cause))
const gltfError = (issue: string) => spaceError(new InvalidGltfError({ issue }))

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
      const issue = `It couldn't be read: ${unreadable(cause)}`
      return spaceError(format === "obj" ? new InvalidObjError({ issue }) : new InvalidGltfError({ issue }))
    },
  }).pipe(
    Effect.flatMap((parsed) =>
      Result.isSuccess(parsed) ? Effect.succeed(parsed.success) : Effect.fail(spaceError(parsed.failure)),
    ),
  )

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

// glTF, read by glTF Transform. Its reader takes a file's JSON and every resource it names already
// in memory: this module reads the buffers and pictures beside a file itself, as Effects, so this
// reader never touches a file.

/** glTF Transform's reader for what's already in memory. */
class Held extends PlatformIO {
  protected override readURI(uri: string): Promise<never> {
    return Promise.reject(new Error(`"${uri}" wasn't read before the glTF`))
  }
  protected override resolve(_base: string, path: string): string {
    return path
  }
  protected override dirname(_uri: string): string {
    return ""
  }
}

/** The parts of a glTF's JSON this module reads before glTF Transform: what it names beside it. */
const Named = Schema.Struct({
  buffers: Schema.optionalKey(Schema.Array(Schema.Struct({ uri: Schema.optionalKey(Schema.String) }))),
  images: Schema.optionalKey(Schema.Array(Schema.Struct({ uri: Schema.optionalKey(Schema.String) }))),
  extensionsUsed: Schema.optionalKey(Schema.Array(Schema.String)),
})
const decodeNamed = Schema.decodeUnknownEffect(Named)

/** A glTF's JSON, an object; glTF Transform reads the rest of it and says what's wrong. */
const GltfJson = Schema.declare((input: unknown): input is GLTF.IGLTF => Predicate.isObject(input))
const decodeGltfJson = Schema.decodeUnknownEffect(Schema.fromJsonString(GltfJson))

const embedded = (uri: string) => uri.startsWith("data:")

/** Reads a file a glTF names beside it, by its URI. */
type Beside<E, R> = (uri: string) => Effect.Effect<Uint8Array, E, R>

const notEmbedded = (uri: string) => Effect.fail(gltfError(`The glTF's buffer "${uri}" isn't embedded`))

/**
 * A glTF document from its JSON and the resources it holds, with the buffers and pictures it names
 * beside it read by `beside`. Without one, a buffer beside it fails and a picture is left out.
 * The decoders of compressed meshes start only for a file that uses them.
 */
const documentOf = Effect.fnUntraced(function* <E, R>(held: JSONDocument, beside: Beside<E, R> | undefined) {
  const named = yield* decodeNamed(held.json).pipe(
    Effect.mapError(({ message }) => gltfError(`This JSON isn't glTF: ${message}`)),
  )
  const objects = yield* decodeObjects(held.json).pipe(Effect.mapError(({ message }) => gltfError(message)))
  // glTF Transform holds its resources in buffers of their own.
  const resources = { ...held.resources }
  for (const { uri } of named.buffers ?? []) {
    if (uri === undefined || embedded(uri) || uri in resources) continue
    if (beside === undefined) return yield* notEmbedded(uri)
    resources[uri] = new Uint8Array(yield* beside(uri))
  }
  for (const { uri } of named.images ?? []) {
    if (uri === undefined || embedded(uri) || uri in resources || beside === undefined) continue
    resources[uri] = new Uint8Array(yield* beside(uri))
  }
  const io = new Held().setLogger(new Logger(Logger.Verbosity.SILENT)).registerExtensions(ALL_EXTENSIONS)
  const used = new Set(named.extensionsUsed ?? [])
  const starting = (decoder: string) => (cause: unknown) =>
    gltfError(`The ${decoder} decoder for its compressed meshes didn't start: ${unreadable(cause)}`)
  if (used.has("KHR_draco_mesh_compression")) {
    const draco = yield* Effect.tryPromise({ try: () => createDecoderModule(), catch: starting("Draco") })
    io.registerDependencies({ "draco3d.decoder": draco })
  }
  if (used.has("EXT_meshopt_compression") || used.has("KHR_meshopt_compression")) {
    yield* Effect.tryPromise({ try: () => MeshoptDecoder.ready, catch: starting("meshopt") })
    io.registerDependencies({ "meshopt.decoder": MeshoptDecoder })
  }
  const document = yield* Effect.tryPromise({
    try: () => io.readJSON({ json: held.json, resources }),
    catch: (cause) => gltfError(`It couldn't be read: ${unreadable(cause)}`),
  })
  const attached = new Map(
    document
      .getRoot()
      .listNodes()
      .map((node, index) => [node, atNode(objects, index)]),
  )
  return { document, attached }
})

/** An accessor's items, each component as a number, normalized integers as shares. */
interface Values {
  readonly count: number
  readonly size: number
  readonly value: (item: number, component: number) => number
}

const valuesOf = (accessor: Accessor): Values => {
  const array = accessor.getArray() ?? new Float32Array()
  const size = accessor.getElementSize()
  const normalized = accessor.getNormalized()
  const type = accessor.getComponentType()
  return {
    count: accessor.getCount(),
    size,
    value: (item, component) => {
      const raw = array[item * size + component] ?? 0
      return normalized ? MathUtils.decodeNormalizedInt(raw, type) : raw
    },
  }
}

const morphsOf = (mesh: GltfMesh, node: Node | undefined) =>
  Result.gen(function* () {
    const lists = mesh.listPrimitives().map((primitive) => primitive.listTargets())
    const targets = lists.find((list) => list.length > 0) ?? []
    const defaults = mesh.getWeights()
    const overrides = node?.getWeights() ?? []
    if (
      lists.some((list) => list.length !== 0 && list.length !== targets.length) ||
      [defaults, overrides].some(
        (weights) => weights.length !== 0 && (weights.length !== targets.length || !weights.every(Number.isFinite)),
      )
    ) {
      return yield* Result.fail(
        new InvalidGltfError({
          issue: `Check the morph targets and weights of "${mesh.getName()}". Each list needs ${targets.length} entries.`,
        }),
      )
    }
    // Names are optional glTF extras. The reader substitutes numeric strings
    // for omissions, which can collide with names the artist actually supplied.
    const names = mesh.getExtras()["targetNames"]
    const authored = Schema.is(Schema.Array(Schema.String))(names) ? names : []
    return keysOf(
      targets.map((_, i) => authored[i] ?? ""),
      "target",
    ).map((name, i) => ({ name, weight: overrides[i] ?? defaults[i] ?? 0 }))
  })

const targetsOf = (primitive: Primitive, count: number) =>
  Result.gen(function* () {
    const targets: Array<Morph["targets"][number]> = []
    for (const target of primitive.listTargets()) {
      const attribute = (semantic: string, width: number) =>
        Result.gen(function* () {
          const accessor = target.getAttribute(semantic)
          if (accessor === null) return undefined
          const stream = valuesOf(accessor)
          if (
            !primitive.getAttribute(semantic) ||
            stream.count !== count ||
            (stream.size !== width && !(semantic === "COLOR_0" && stream.size === 3))
          ) {
            return yield* Result.fail(
              new InvalidGltfError({
                issue: `Morph target "${target.getName()}" needs a matching base ${semantic} and ${count} offsets of the right size.`,
              }),
            )
          }
          const delta = Float32Array.from({ length: count * width }, (_, i) =>
            i % width < stream.size ? stream.value(Math.floor(i / width), i % width) : 0,
          )
          if (!delta.every(Number.isFinite)) {
            return yield* Result.fail(
              new InvalidGltfError({ issue: `Non-finite ${semantic} in morph target "${target.getName()}"` }),
            )
          }
          return delta
        })
      const positions = yield* attribute("POSITION", 3)
      const normals = yield* attribute("NORMAL", 3)
      const tangents = yield* attribute("TANGENT", 3)
      const uvs = yield* attribute("TEXCOORD_0", 2)
      const colors = yield* attribute("COLOR_0", 4)
      targets.push({
        ...(positions ? { positions } : {}),
        ...(normals ? { normals } : {}),
        ...(tangents ? { tangents } : {}),
        ...(uvs ? { uvs } : {}),
        ...(colors ? { colors } : {}),
      })
    }
    return targets
  })

interface ImportedPrimitive {
  readonly local: Mesh
  readonly morph?: Morph
}

// Decode each primitive once, before any node placement or default expression.
const primitiveOf = (primitive: Primitive, position: Values): Result.Result<ImportedPrimitive, InvalidGltfError> =>
  Result.gen(function* () {
    const { count } = position
    const attribute = (semantic: string) => {
      const accessor = primitive.getAttribute(semantic)
      return accessor === null ? undefined : valuesOf(accessor)
    }
    const indexAccessor = primitive.getIndices()
    const indices = indexAccessor === null ? undefined : valuesOf(indexAccessor)
    const length = indices?.count ?? count
    if (length % 3 !== 0) {
      return yield* Result.fail(
        new InvalidGltfError({ issue: "A triangle primitive needs three indices per triangle" }),
      )
    }
    const triangles = new Uint32Array(length)
    for (let i = 0; i < length; i++) {
      const corner = indices?.value(i, 0) ?? i
      if (!Number.isInteger(corner) || corner < 0 || corner >= count) {
        return yield* Result.fail(
          new InvalidGltfError({ issue: `A glTF triangle names vertex ${corner}, and there are ${count}` }),
        )
      }
      triangles[i] = corner
    }
    const stream = (values: Values, width: number) =>
      Float32Array.from({ length: count * width }, (_, i) => values.value(Math.floor(i / width), i % width))
    const positions = stream(position, 3)
    const given = attribute("NORMAL")
    const normals = given === undefined ? smoothNormals(positions, triangles) : stream(given, 3)
    const along = attribute("TANGENT")
    let tangents = along && along.size === 4 ? stream(along, 4) : undefined
    if (tangents) {
      for (let i = 0; i < count; i++) {
        const t = i * 4,
          n = i * 3
        if (
          !laysBy(
            [tangents[t] ?? 0, tangents[t + 1] ?? 0, tangents[t + 2] ?? 0, tangents[t + 3] ?? 0],
            [normals[n] ?? 0, normals[n + 1] ?? 0, normals[n + 2] ?? 0],
          )
        ) {
          tangents = undefined
          break
        }
      }
    }
    const shade = attribute("COLOR_0")
    const coordinates = attribute("TEXCOORD_0")
    const local: Mesh = {
      positions,
      normals,
      triangles,
      ...(shade ? { colors: stream(shade, 3) } : {}),
      ...(coordinates ? { uvs: stream(coordinates, 2) } : {}),
      ...(tangents ? { tangents } : {}),
    }
    if (primitive.listTargets().length === 0) return { local }
    const morph: Morph = {
      base: local,
      targets: yield* targetsOf(primitive, count),
      generateNormals: given === undefined,
      ...(shade?.size === 4 ? { alpha: Float32Array.from({ length: count }, (_, i) => shade.value(i, 3)) } : {}),
    }
    return { local, morph }
  })

type Attachments = ReadonlyMap<Node, Pick<ModelNode, "camera" | "light">>
const identity = mat4.create()

/**
 * Keep the placed rest mesh for static geometry operations and the local primitives
 * for posing. A pivot may start at scale zero, so its local geometry cannot in
 * general be recovered by inverting a placement.
 */
const fromDocument = ({
  document,
  attached,
}: {
  document: Document
  attached: Attachments
}): Result.Result<Mesh, InvalidGltfError> => {
  const root = document.getRoot()
  const nodes: Array<Node> = []
  const parts: Array<ModelScene["parts"][number]> = []
  const primitives = new Map<Primitive, ImportedPrimitive>()
  const defaults = new Map<Node, NonNullable<ModelNode["morphs"]>>()
  const positions: Array<number> = []
  const normals: Array<number> = []
  let colors: Array<number> | undefined
  const uvs: Array<number> = []
  let textured = false
  // Tangents, kept when every primitive holds its own; otherwise they're made for the whole mesh.
  const tangents: Array<number> = []
  let everyTangent = true
  const triangles: Array<number> = []
  // Whether any primitive was left out as cut out everywhere: a file of nothing else is a model
  // that draws nothing, not one with no triangles.
  let cutOut = false
  // Each primitive's triangles, in order, and the material it names.
  const drawn: Array<{
    readonly triangles: number
    readonly material: GltfMaterial | null
    /** Whether it has texture coordinates for a finish to be painted by. */
    readonly coordinates: boolean
  }> = []
  const joints: Array<number> = []
  const weights: Array<number> = []
  // Every skin's joints, one after another: where each skin's start.
  const skinStarts = new Map<GltfSkin, number>()
  let jointCount = 0
  const place = (mesh: GltfMesh, placement: ReadonlyMat4, skin: GltfSkin | null, owner?: number) =>
    Result.gen(function* () {
      const node = owner === undefined ? undefined : nodes[owner]
      const targets = yield* morphsOf(mesh, node)
      const restWeights = targets.map(({ weight }) => weight)
      if (node && targets.length > 0) defaults.set(node, targets)
      for (const primitive of mesh.listPrimitives()) {
        // Only triangles: points, lines, strips and fans draw nothing here.
        if (primitive.getMode() !== Primitive.Mode.TRIANGLES) continue
        // A cutout whose base color's alpha is below its cutoff is cut out everywhere: glTF draws
        // none of it, nor its shadow.
        const made = primitive.getMaterial()
        if (made !== null && made.getAlphaMode() === "MASK" && made.getAlpha() < made.getAlphaCutoff()) {
          cutOut = true
          continue
        }
        const positionAccessor = primitive.getAttribute("POSITION")
        if (positionAccessor === null) {
          return yield* Result.fail(new InvalidGltfError({ issue: "A glTF primitive has no positions" }))
        }
        const position = valuesOf(positionAccessor)
        const ownJoints = primitive.getAttribute("JOINTS_0")
        const ownWeights = primitive.getAttribute("WEIGHTS_0")
        // A skinned primitive's vertices stay where its skin expects them: its node doesn't move them.
        const rigid = skin === null || ownJoints === null || ownWeights === null
        const matrix = rigid ? placement : identity
        if (skin !== null && ownJoints !== null && ownWeights !== null) {
          const [own, share] = [valuesOf(ownJoints), valuesOf(ownWeights)]
          let start = skinStarts.get(skin)
          if (start === undefined) {
            start = jointCount
            skinStarts.set(skin, start)
            jointCount += skin.listJoints().length
          }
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
        // Fit and combine see the authored rest shape. The GPU starts from
        // the shared primitive and applies this occurrence's sampled weights.
        let decoded = primitives.get(primitive)
        if (decoded === undefined) {
          decoded = yield* primitiveOf(primitive, position)
          primitives.set(primitive, decoded)
        }
        const { local, morph } = decoded
        const rest = morph === undefined ? undefined : blend(morph, restWeights)
        const points = rest?.positions ?? local.positions
        const directions = rest?.normals ?? local.normals
        const shades = rest?.colors ?? local.colors
        const coordinates = rest?.uvs ?? local.uvs
        const turn = mat3.fromMat4(mat3.create(), matrix)
        const mirror = mat3.determinant(turn) < 0
        const across = mat3.determinant(turn) === 0 ? turn : mat3.normalFromMat4(mat3.create(), matrix)
        const base = positions.length / 3
        // Fill earlier primitives with white only when the first painted vertex turns up.
        if (shades && !colors) colors = new Array<number>(positions.length).fill(1)
        const point = vec3.create()
        const normal = vec3.create()
        const tangent = vec3.create()
        textured ||= coordinates !== undefined
        everyTangent &&= local.tangents !== undefined
        for (let i = 0; i < position.count; i++) {
          const j = 3 * i
          vec3.set(point, points[j] ?? 0, points[j + 1] ?? 0, points[j + 2] ?? 0)
          vec3.transformMat4(point, point, matrix)
          positions.push(point[0], point[1], point[2])
          vec3.set(normal, directions[j] ?? 0, directions[j + 1] ?? 0, directions[j + 2] ?? 0)
          vec3.normalize(normal, vec3.transformMat3(normal, normal, across))
          normals.push(normal[0], normal[1], normal[2])
          colors?.push(shades?.[j] ?? 1, shades?.[j + 1] ?? 1, shades?.[j + 2] ?? 1)
          uvs.push(coordinates?.[i * 2] ?? 0, coordinates?.[i * 2 + 1] ?? 0)
          if (everyTangent && local.tangents) {
            const t = 4 * i
            const side = local.tangents[t + 3] ?? 0
            vec3.set(
              tangent,
              (local.tangents[t] ?? 0) + (rest?.tangents?.[j] ?? 0),
              (local.tangents[t + 1] ?? 0) + (rest?.tangents?.[j + 1] ?? 0),
              (local.tangents[t + 2] ?? 0) + (rest?.tangents?.[j + 2] ?? 0),
            )
            vec3.transformMat3(tangent, tangent, turn)
            everyTangent = laysBy([tangent[0], tangent[1], tangent[2], side], [normal[0], normal[1], normal[2]])
            vec3.normalize(tangent, tangent)
            tangents.push(tangent[0], tangent[1], tangent[2], side < 0 !== mirror ? -1 : 1)
          }
        }
        const from = triangles.length / 3
        // Restore the winding of a mirrored node.
        const corners = local.triangles
        for (let at = 0; at + 2 < corners.length; at += 3) {
          const [a = 0, b = 0, c = 0] = [corners[at], corners[at + 1], corners[at + 2]]
          if (mirror) triangles.push(base + a, base + c, base + b)
          else triangles.push(base + a, base + b, base + c)
        }
        const to = triangles.length / 3
        if (owner !== undefined && to > from) {
          parts.push({
            node: owner,
            from,
            to,
            ...(rigid ? { local } : {}),
            ...(morph ? { morph: { geometry: morph, firstVertex: base } } : {}),
          })
        }
        drawn.push({ triangles: to - from, material: made, coordinates: coordinates !== undefined })
      }
    })
  const visit = (node: Node, parent: ReadonlyMat4, depth: number): Result.Result<void, InvalidGltfError> =>
    Result.gen(function* () {
      if (depth > 64) {
        return yield* Result.fail(new InvalidGltfError({ issue: "The glTF's nodes nest over 64 deep, or loop" }))
      }
      const matrix = mat4.multiply(mat4.create(), parent, node.getMatrix())
      const mesh = node.getMesh()
      const owner = nodes.push(node) - 1
      if (mesh !== null) yield* place(mesh, matrix, node.getSkin(), owner)
      for (const child of node.listChildren()) yield* visit(child, matrix, depth + 1)
    })
  return Result.gen(function* () {
    const scene = root.getDefaultScene() ?? root.listScenes()[0]
    if (scene !== undefined) for (const node of scene.listChildren()) yield* visit(node, identity, 0)
    else if (root.listNodes().length > 0) {
      for (const node of root.listNodes()) if (node.getParentNode() === null) yield* visit(node, identity, 0)
    } else for (const mesh of root.listMeshes()) yield* place(mesh, identity, null)
    if (triangles.length === 0 && !cutOut && !nodes.some((n) => attached.get(n)?.camera || attached.get(n)?.light)) {
      return yield* Result.fail(new InvalidGltfError({ issue: "The glTF has no triangles" }))
    }
    const numbered = new Map(nodes.map((node, index) => [node, index]))
    for (const skin of skinStarts.keys()) {
      for (const joint of skin.listJoints()) {
        if (!numbered.has(joint)) {
          return yield* Result.fail(
            new InvalidGltfError({ issue: `The joint "${joint.getName()}" is outside the selected scene` }),
          )
        }
      }
    }
    const skin =
      skinStarts.size === 0
        ? undefined
        : skinOf(skinStarts.keys(), numbered, Float32Array.from(joints), Float32Array.from(weights))
    // A surface a primitive, as glTF draws them: each its own, and sorted by where it is when clear.
    // Surfaces that use one texture share its picture.
    const surfaces = drawn.map(({ triangles: count, material, coordinates }): Surface => ({
      triangles: count,
      ...(material === null ? { alpha: "opaque" } : surfaceOf(material, coordinates)),
    }))
    // Each surface's material says whether it's drawn on both sides, as the file's does; one with
    // no material is drawn on one and opaque, as glTF's default material is.
    const model =
      nodes.length === 0 ? undefined : yield* sceneOf(document, attached, nodes, numbered, parts, skin, defaults)
    const mesh: Mesh = {
      positions: Float32Array.from(positions),
      normals: Float32Array.from(normals),
      ...(colors ? { colors: Float32Array.from(colors) } : {}),
      triangles: Uint32Array.from(triangles),
      ...(textured ? { uvs: Float32Array.from(uvs) } : {}),
      ...(textured && everyTangent && tangents.length > 0 ? { tangents: Float32Array.from(tangents) } : {}),
      ...(model === undefined ? {} : { scene: model }),
      ...(surfaces.some((surface) => Object.keys(surface).length > 1) ? { surfaces } : {}),
    }
    return mesh
  })
}

const share = (value: number) => Math.min(1, Math.max(0, value))

/**
 * The picture of a texture a material names, when it can be laid: by the first texture
 * coordinates, which a primitive with `coordinates` has. One by other coordinates, or with no
 * picture glTF Transform read, can't.
 */
const laid = (texture: Texture | null, info: TextureInfo | null, coordinates: boolean): Uint8Array | undefined =>
  coordinates && texture !== null && (info?.getTexCoord() ?? 0) === 0 ? (texture.getImage() ?? undefined) : undefined

/**
 * What a glTF material makes a surface: its name, its pictures, and what it's made of, as Space's
 * materials say it, an unlit one only its picture and how its alpha shows.
 *
 * Its metalness and roughness are as glTF's defaults of 1 have them when it doesn't say, and its
 * metallic-roughness texture is the surface's finish, which these scale; one that can't be laid
 * leaves the surface matte unless a thing says, as its factors alone would make it a dull metal.
 * Its emissive factor is the surface's glow, at its `emissive_strength`, and its emissive texture
 * the glow map; one that can't be laid leaves it dark, rather than glowing all over. Its clear coat
 * is its coat, and the coat's textures its coat maps; a coat's texture that can't be laid leaves it
 * uncoated, and a coat roughness's leaves Space's default. Its normal map's `scale` is its
 * `normalScale`, and its `doubleSided` its own. Its alpha mode is its surface's `alpha`: a blended
 * material's base color alpha is its opacity, and a cutout's alpha cutoff is the surface's over its
 * base color's alpha, which Space's cutoff doesn't read.
 */
const surfaceOf = (material: GltfMaterial, coordinates: boolean): Omit<Surface, "triangles"> => {
  const name = material.getName()
  const image = laid(material.getBaseColorTexture(), material.getBaseColorTextureInfo(), coordinates)
  const [r, g, b] = material.getBaseColorFactor()
  const alpha = material.getAlpha()
  const mode = material.getAlphaMode()
  // A cutout cuts where the picture's alpha times the base color's is below its cutoff: where the
  // picture's is below the cutoff over the base color's. One that can never reach it isn't read.
  const cutoff = alpha > 0 ? share(material.getAlphaCutoff() / alpha) : 0
  const shown: Omit<Surface, "triangles"> = {
    ...(name === "" ? {} : { name }),
    ...(r === 1 && g === 1 && b === 1 ? {} : { baseColor: [r, g, b] }),
    ...(image === undefined ? {} : { image }),
    alpha: mode === "OPAQUE" ? "opaque" : mode === "BLEND" ? "blend" : { cutoff },
  }
  const opacity = mode === "BLEND" && alpha < 1 ? { opacity: share(alpha) } : {}
  const sided = material.getDoubleSided() ? { doubleSided: true } : {}
  if (material.getExtension("KHR_materials_unlit") !== null) {
    return { ...shown, material: { unlit: true, ...opacity, ...sided } }
  }
  const finish = laid(material.getMetallicRoughnessTexture(), material.getMetallicRoughnessTextureInfo(), coordinates)
  const normalMap = laid(material.getNormalTexture(), material.getNormalTextureInfo(), coordinates)
  const scale = material.getNormalScale()
  const [red = 0, green = 0, blue = 0] = material.getEmissiveFactor()
  const glowMap = laid(material.getEmissiveTexture(), material.getEmissiveTextureInfo(), coordinates)
  const glows = red + green + blue > 0 && (material.getEmissiveTexture() === null || glowMap !== undefined)
  const strength =
    material.getExtension<EmissiveStrength>("KHR_materials_emissive_strength")?.getEmissiveStrength() ?? 1
  const coat = material.getExtension<Clearcoat>("KHR_materials_clearcoat")
  const coatMap =
    coat === null ? undefined : laid(coat.getClearcoatTexture(), coat.getClearcoatTextureInfo(), coordinates)
  const coatRoughnessMap =
    coat === null
      ? undefined
      : laid(coat.getClearcoatRoughnessTexture(), coat.getClearcoatRoughnessTextureInfo(), coordinates)
  const coated = coat !== null && (coat.getClearcoatTexture() === null || coatMap !== undefined)
  const coatStrength = coated ? share(coat.getClearcoatFactor()) : 0
  const made: Material = {
    ...(normalMap !== undefined && scale !== 1 ? { normalScale: scale } : {}),
    ...(material.getMetallicRoughnessTexture() === null || finish !== undefined
      ? { roughness: share(material.getRoughnessFactor()), metalness: share(material.getMetallicFactor()) }
      : {}),
    ...(coat !== null && coatStrength > 0
      ? {
          coat: {
            strength: coatStrength,
            ...(coat.getClearcoatRoughnessTexture() === null || coatRoughnessMap !== undefined
              ? { roughness: share(coat.getClearcoatRoughnessFactor()) }
              : {}),
          },
        }
      : {}),
    ...(glows && strength > 0 ? { emission: strength } : {}),
    ...opacity,
    ...sided,
  }
  return {
    ...shown,
    ...(Object.keys(made).length === 0 ? {} : { material: made }),
    ...(finish === undefined ? {} : { finish }),
    ...(normalMap === undefined ? {} : { normalMap }),
    ...(made.emission === undefined ? {} : { glow: [red, green, blue] as const }),
    ...(made.emission === undefined || glowMap === undefined ? {} : { glowMap }),
    ...(made.coat === undefined || coatMap === undefined ? {} : { coatMap }),
    ...(made.coat?.roughness === undefined || coatRoughnessMap === undefined ? {} : { coatRoughnessMap }),
  }
}

const skinOf = (
  skins: Iterable<GltfSkin>,
  numbered: ReadonlyMap<Node, number>,
  joints: Float32Array,
  weights: Float32Array,
): Skin => {
  const jointNodes: Array<number> = []
  const inverseBind: Array<number> = []
  for (const skin of skins) {
    const matricesAccessor = skin.getInverseBindMatrices()
    const matrices = matricesAccessor === null ? undefined : valuesOf(matricesAccessor)
    skin.listJoints().forEach((bone, joint) => {
      jointNodes.push(numbered.get(bone) ?? 0)
      for (let k = 0; k < 16; k++) {
        inverseBind.push(matrices === undefined ? (identity[k] ?? 0) : matrices.value(joint, k))
      }
    })
  }
  return { joints, weights, jointNodes, inverseBind: Float32Array.from(inverseBind) }
}

// Reserve all unique names first, even ones that look like generated keys.
const keysOf = (items: ReadonlyArray<string>, kind: string) => {
  const counts = new Map<string, number>()
  for (const name of items) counts.set(name, (counts.get(name) ?? 0) + 1)
  return items.map((name, index) => {
    if (name !== "" && counts.get(name) === 1) return name
    let key = name === "" ? `${kind} ${index}` : `${name} [${index}]`
    while (counts.has(key)) key += "#"
    counts.set(key, 1)
    return key
  })
}

const sceneOf = (
  document: Document,
  attached: Attachments,
  nodes: ReadonlyArray<Node>,
  numbered: ReadonlyMap<Node, number>,
  parts: ModelScene["parts"],
  skin: Skin | undefined,
  defaults: ReadonlyMap<Node, NonNullable<ModelNode["morphs"]>>,
): Result.Result<ModelScene, InvalidGltfError> => {
  const root = document.getRoot()
  const names = keysOf(
    nodes.map((node) => node.getName()),
    "node",
  )
  const animations = root.listAnimations()
  const clipNames = keysOf(
    animations.map((clip) => clip.getName()),
    "clip",
  )
  // glTF Transform splits a node's matrix into a move, a turn and a size, so its animations can
  // replace each.
  const parentOf = (node: Node) => {
    const parent = node.getParentNode()
    return parent === null ? -1 : (numbered.get(parent) ?? -1)
  }
  const hierarchy = nodes.map((node, index): ModelNode => ({
    name: names[index] ?? node.getName(),
    ...(defaults.has(node) ? { morphs: defaults.get(node) ?? [] } : {}),
    parent: parentOf(node),
    ...attached.get(node),
    translation: node.getTranslation(),
    rotation: node.getRotation(),
    scale: node.getScale(),
  }))
  const clips = new Map<string, Clip>()
  for (const [index, animation] of animations.entries()) {
    const tracks: Array<Track> = []
    let duration = 0
    for (const channel of animation.listChannels()) {
      const node = channel.getTargetNode()
      const path = channel.getTargetPath()
      const sampler = channel.getSampler()
      const input = sampler?.getInput() ?? null
      const output = sampler?.getOutput() ?? null
      const target = node === null ? undefined : numbered.get(node)
      if (
        sampler === null ||
        input === null ||
        output === null ||
        target === undefined ||
        (path !== "translation" && path !== "rotation" && path !== "scale" && path !== "weights")
      ) {
        continue
      }
      const [keys, values] = [valuesOf(input), valuesOf(output)]
      if (path === "weights") {
        const count = hierarchy[target]?.morphs?.length ?? 0
        const expected = keys.count * count * (sampler.getInterpolation() === "CUBICSPLINE" ? 3 : 1)
        if (count === 0 || keys.count === 0 || values.size !== 1 || values.count !== expected) {
          return Result.fail(
            new InvalidGltfError({
              issue: `Clip "${animation.getName()}" needs ${expected} scalar morph weights for "${hierarchy[target]?.name}". Check the target count and keys.`,
            }),
          )
        }
      }
      const times = Float32Array.from({ length: keys.count }, (_, item) => keys.value(item, 0))
      const samples = Float32Array.from({ length: values.count * values.size }, (_, at) =>
        values.value(Math.floor(at / values.size), at % values.size),
      )
      if (
        path === "weights" &&
        (!samples.every(Number.isFinite) ||
          !times.every((t, i) => Number.isFinite(t) && t >= 0 && t > (times[i - 1] ?? -1)))
      ) {
        return Result.fail(
          new InvalidGltfError({
            issue: `Clip "${animation.getName()}" needs finite morph weights and increasing key times.`,
          }),
        )
      }
      duration = Math.max(duration, times.at(-1) ?? 0)
      tracks.push({ node: target, path, times, values: samples, interpolation: sampler.getInterpolation() })
    }
    if (tracks.length > 0) clips.set(clipNames[index] ?? animation.getName(), { duration, tracks })
  }
  return Result.succeed({
    nodes: hierarchy,
    parts,
    clips: Object.fromEntries(clips),
    ...(skin === undefined ? {} : { skin }),
  })
}

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length))

/**
 * A mesh from a binary glTF file, a GLB: its JSON and its one binary buffer, in one file, and any
 * picture it names beside it, read by `beside`.
 */
export const glb = Effect.fnUntraced(function* <E = never, R = never>(bytes: Uint8Array, beside?: Beside<E, R>) {
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== "glTF") {
    return yield* gltfError("This isn't a GLB: it doesn't start with glTF")
  }
  // glTF Transform reads the GLB's header as 32-bit numbers, which need bytes that start on four.
  const aligned = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice()
  const held = yield* Effect.tryPromise({
    try: () => new Held().binaryToJSON(aligned),
    catch: (cause) => gltfError(`The GLB couldn't be read: ${unreadable(cause)}`),
  })
  const document = yield* documentOf(held, beside)
  return yield* parse("gltf", () => fromDocument(document))
})

/**
 * A mesh from a glTF file's JSON. Its buffers are embedded as data URIs, or `beside` reads the
 * ones it names by URI, such as a `.bin` beside it, and its pictures, and may fail with errors of
 * its own.
 */
export const gltf = Effect.fnUntraced(function* <E = never, R = never>(json: string, beside?: Beside<E, R>) {
  const parsed = yield* decodeGltfJson(json).pipe(
    Effect.mapError(({ message }) => gltfError(`This JSON isn't glTF: ${message}`)),
  )
  const document = yield* documentOf({ json: parsed, resources: {} }, beside)
  return yield* parse("gltf", () => fromDocument(document))
})

/**
 * A mesh made `size` units across its longest side, centered on the y axis, and standing on the
 * ground at y = 0: models come in any size, and this is the one to place them by.
 */
export const fit = (mesh: Mesh, { size = 1 }: { readonly size?: number } = {}): Mesh => {
  if (mesh.positions.length === 0) return mesh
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
  const [x = 0, y = 0, z = 0] = shift
  const placed = [factor, 0, 0, -x * factor, 0, factor, 0, -y * factor, 0, 0, factor, -z * factor]
  if (mesh.scene?.skin !== undefined) return { ...mesh, scene: { ...mesh.scene, fit: placed } }
  return {
    ...mesh,
    ...(mesh.scene === undefined ? {} : { scene: { ...mesh.scene, fit: placed } }),
    positions: mesh.positions.map((value, index) => (value - (shift[index % 3] ?? 0)) * factor),
  }
}

/** Reads a mesh file, and the buffers and pictures a glTF names beside it. */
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
  const beside = (uri: string) => readFile(path.join(path.dirname(location), decodeURIComponent(uri)))
  const extension = path.extname(location).toLowerCase()
  const bytes = yield* readFile(location)
  const mesh =
    extension === ".obj"
      ? yield* obj(new TextDecoder().decode(bytes))
      : extension === ".glb"
        ? yield* glb(bytes, beside)
        : extension === ".gltf"
          ? yield* gltf(new TextDecoder().decode(bytes), beside)
          : yield* spaceError(new UnknownMeshFormatError({ path: location }))
  return reference.size === undefined ? mesh : fit(mesh, { size: reference.size })
})
