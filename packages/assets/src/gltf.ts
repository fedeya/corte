import {
  type Accessor,
  type Animation,
  type AnimationChannel,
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
import {
  ALL_EXTENSIONS,
  type Anisotropy,
  type Clearcoat,
  type Dispersion,
  type EmissiveStrength,
  type IOR,
  type Iridescence,
  type Sheen,
  type Transmission,
  type Volume,
} from "@gltf-transform/extensions"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { mat3, mat4, type ReadonlyMat4, vec3 } from "gl-matrix"
import type { ModelNode, ModelScene, Mesh, Surface } from "./mesh-data.ts"
import { type Clip, type ClipSet, type Skin, type Track, InvalidGltfError } from "./meshes.ts"
import { atNode, decodeObjects } from "./gltf-objects.ts"
import { blend, laysBy, smoothNormals, type MorphGeometry as Morph } from "./mesh-geometry.ts"
import { parse, unreadable } from "./mesh-parser.ts"

const gltfError = (issue: string) => new InvalidGltfError({ issue })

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
    const draco = yield* Effect.tryPromise({
      try: async () => (await import("draco3dgltf")).createDecoderModule(),
      catch: starting("Draco"),
    })
    io.registerDependencies({ "draco3d.decoder": draco })
  }
  if (used.has("EXT_meshopt_compression") || used.has("KHR_meshopt_compression")) {
    const MeshoptDecoder = yield* Effect.tryPromise({
      try: async () => {
        const { MeshoptDecoder } = await import("meshoptimizer/decoder")
        await MeshoptDecoder.ready
        return MeshoptDecoder
      },
      catch: starting("meshopt"),
    })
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
    // glTF multiplies `COLOR_0`'s alpha into the base color's, which a cutout or a blend reads.
    const alphas = shade?.size === 4 ? Float32Array.from({ length: count }, (_, i) => shade.value(i, 3)) : undefined
    const local: Mesh = {
      positions,
      normals,
      triangles,
      ...(shade ? { colors: stream(shade, 3) } : {}),
      ...(alphas?.some((alpha) => alpha < 1) ? { alphas } : {}),
      ...(coordinates ? { uvs: stream(coordinates, 2) } : {}),
      ...(tangents ? { tangents } : {}),
    }
    if (primitive.listTargets().length === 0) return { local }
    const morph: Morph = {
      base: local,
      targets: yield* targetsOf(primitive, count),
      generateNormals: given === undefined,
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
  let alphas: Array<number> | undefined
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
        // A cutout whose base color's alpha is below its cutoff is cut out everywhere, whatever its
        // texture's and its vertices' alpha, which can only lower it: glTF draws none of it, nor its
        // shadow. Its surface stays, of no triangles, for `materials` to name.
        const made = primitive.getMaterial()
        if (made !== null && made.getAlphaMode() === "MASK" && made.getAlpha() < made.getAlphaCutoff()) {
          cutOut = true
          // No vertices survive to carry UVs, so none of its texture bindings survive either.
          drawn.push({ triangles: 0, material: made, coordinates: false })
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
        const shown = rest?.alphas ?? local.alphas
        const coordinates = rest?.uvs ?? local.uvs
        const turn = mat3.fromMat4(mat3.create(), matrix)
        const mirror = mat3.determinant(turn) < 0
        const across = mat3.determinant(turn) === 0 ? turn : mat3.normalFromMat4(mat3.create(), matrix)
        const base = positions.length / 3
        // Fill earlier primitives with white only when the first painted vertex turns up.
        if (shades && !colors) colors = new Array<number>(positions.length).fill(1)
        if (shown && !alphas) alphas = new Array<number>(positions.length / 3).fill(1)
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
          alphas?.push(shown?.[i] ?? 1)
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
    // A part its cutout hides everywhere draws nothing, so nothing of it goes undrawn.
    const surfaces = drawn.map(({ triangles: count, material, coordinates }): Surface => {
      if (material === null) return { triangles: count, alpha: "opaque" }
      const { unread, ...surface } = surfaceOf(material, coordinates)
      return { triangles: count, ...surface, ...(count > 0 && unread !== undefined ? { unread } : {}) }
    })
    // Each surface's material says whether it's drawn on both sides, as the file's does; one with
    // no material is drawn on one and opaque, as glTF's default material is.
    const model =
      nodes.length === 0 ? undefined : yield* sceneOf(document, attached, nodes, numbered, parts, skin, defaults)
    const mesh: Mesh = {
      positions: Float32Array.from(positions),
      normals: Float32Array.from(normals),
      ...(colors ? { colors: Float32Array.from(colors) } : {}),
      ...(alphas ? { alphas: Float32Array.from(alphas) } : {}),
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
 * Reads the pictures a material names, when they can be laid: by the first texture coordinates,
 * which a primitive with `coordinates` has. One by other coordinates, on a primitive without
 * them, or with no picture glTF Transform read, can't, and `unread` says so in a sentence, as it
 * does of a picture `KHR_texture_transform` moves, which is laid as if unmoved.
 */
const pictures = (coordinates: boolean, unread: Array<string>) => {
  const laid = (texture: Texture | null, info: TextureInfo | null, what: string): Uint8Array | undefined => {
    if (texture === null) return undefined
    const set = info?.getTexCoord() ?? 0
    if (!coordinates) {
      unread.push(`Its ${what} isn't drawn: its primitive has no texture coordinates to lay it by`)
      return undefined
    }
    if (set !== 0) {
      unread.push(
        `Its ${what} isn't drawn: it's laid by texture coordinates ${set}, and Space lays pictures by the first`,
      )
      return undefined
    }
    const image = texture.getImage()
    if (image === null) {
      unread.push(`Its ${what} isn't drawn: its picture wasn't read with the file`)
      return undefined
    }
    if (info !== null && info.getExtension("KHR_texture_transform") !== null) {
      unread.push(`Its ${what} is laid as if unmoved: Space doesn't apply KHR_texture_transform`)
    }
    return image
  }
  return laid
}

// The material extensions this reader draws, the parts of them it leaves out said apart.
const readExtensions = new Set([
  "KHR_materials_unlit",
  "KHR_materials_emissive_strength",
  "KHR_materials_clearcoat",
  "KHR_materials_transmission",
  "KHR_materials_volume",
  "KHR_materials_ior",
  "KHR_materials_anisotropy",
  "KHR_materials_iridescence",
  "KHR_materials_sheen",
  "KHR_materials_dispersion",
])

const degrees = (radians: number) => (radians * 180) / Math.PI

/**
 * What a glTF material makes a surface: its name, its pictures, and what it's made of, as Space's
 * materials say it, an unlit one only its picture and how its alpha shows.
 *
 * Its metalness and roughness are as glTF's defaults of 1 have them when it doesn't say, and its
 * metallic-roughness texture is both the surface's roughness map and its metalness map, one
 * picture whose green and blue these scale; one that can't be laid
 * leaves the surface matte unless a thing says, as its factors alone would make it a dull metal.
 * Its emissive factor is the surface's glow, at its `emissive_strength`, and its emissive texture
 * the glow map; one that can't be laid leaves it dark, rather than glowing all over. Its clear coat
 * is its coat, and the coat's textures its coat maps; a coat's texture that can't be laid leaves it
 * uncoated, and a coat roughness's leaves Space's default; its transmission's and thickness's
 * textures are their maps, and one that can't be laid leaves its factor unread. Its anisotropy, iridescence and sheen
 * are their namesakes, the anisotropy's rotation in degrees, and their textures their maps, by the
 * same rules: a strength's or a color's texture that can't be laid leaves it without, a
 * roughness's leaves Space's default, and a thickness's leaves the film its thickest, as glTF has
 * it without one. Its dispersion is its own. Its normal map's `scale` is its `normalScale`, and its
 * `doubleSided` its own. Its alpha mode is its surface's `alpha`: a blended material's base color
 * alpha is its opacity, and a cutout's alpha cutoff is the surface's over its base color's alpha,
 * which Space's cutoff doesn't read. What it says that Space doesn't draw, `unread` lists.
 */
const surfaceOf = (material: GltfMaterial, coordinates: boolean): Omit<Surface, "triangles"> => {
  const unread: Array<string> = []
  const laid = pictures(coordinates, unread)
  const name = material.getName()
  const image = laid(material.getBaseColorTexture(), material.getBaseColorTextureInfo(), "base color texture")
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
    return { ...shown, material: { unlit: true, ...opacity, ...sided }, ...(unread.length ? { unread } : {}) }
  }
  for (const extension of material.listExtensions()) {
    if (!readExtensions.has(extension.extensionName)) {
      unread.push(`Its material's ${extension.extensionName} isn't drawn`)
    }
  }
  const finish = laid(
    material.getMetallicRoughnessTexture(),
    material.getMetallicRoughnessTextureInfo(),
    "metallic-roughness texture",
  )
  const normalMap = laid(material.getNormalTexture(), material.getNormalTextureInfo(), "normal texture")
  if (material.getOcclusionTexture() !== null) unread.push("Its occlusion texture isn't drawn")
  const scale = material.getNormalScale()
  const [red = 0, green = 0, blue = 0] = material.getEmissiveFactor()
  const glowMap = laid(material.getEmissiveTexture(), material.getEmissiveTextureInfo(), "emissive texture")
  const glows = red + green + blue > 0 && (material.getEmissiveTexture() === null || glowMap !== undefined)
  const strength =
    material.getExtension<EmissiveStrength>("KHR_materials_emissive_strength")?.getEmissiveStrength() ?? 1
  const coat = material.getExtension<Clearcoat>("KHR_materials_clearcoat")
  const coatMap =
    coat === null ? undefined : laid(coat.getClearcoatTexture(), coat.getClearcoatTextureInfo(), "clearcoat texture")
  const coatRoughnessMap =
    coat === null
      ? undefined
      : laid(
          coat.getClearcoatRoughnessTexture(),
          coat.getClearcoatRoughnessTextureInfo(),
          "clearcoat roughness texture",
        )
  if (coat !== null && coat.getClearcoatNormalTexture() !== null) {
    unread.push("Its clearcoat normal texture isn't drawn")
  }
  const coated = coat !== null && (coat.getClearcoatTexture() === null || coatMap !== undefined)
  const coatStrength = coated ? share(coat.getClearcoatFactor()) : 0
  const transmission = material.getExtension<Transmission>("KHR_materials_transmission")
  const volume = material.getExtension<Volume>("KHR_materials_volume")
  const ior = material.getExtension<IOR>("KHR_materials_ior")?.getIOR()
  // A mapped factor is a multiplier, so a map that can't be laid leaves its factor unread: all
  // over, it would turn a window's opaque frame to glass.
  const transmissionMap =
    transmission === null
      ? undefined
      : laid(transmission.getTransmissionTexture(), transmission.getTransmissionTextureInfo(), "transmission texture")
  const thicknessMap =
    volume === null
      ? undefined
      : laid(volume.getThicknessTexture(), volume.getThicknessTextureInfo(), "thickness texture")
  if (
    volume !== null &&
    (Number.isFinite(volume.getAttenuationDistance()) || volume.getAttenuationColor().some((c) => c !== 1))
  ) {
    unread.push("Its volume's attenuation isn't drawn")
  }
  const anisotropy = material.getExtension<Anisotropy>("KHR_materials_anisotropy")
  const anisotropyMap =
    anisotropy === null
      ? undefined
      : laid(anisotropy.getAnisotropyTexture(), anisotropy.getAnisotropyTextureInfo(), "anisotropy texture")
  const anisotropyStrength =
    anisotropy === null || (anisotropy.getAnisotropyTexture() !== null && anisotropyMap === undefined)
      ? 0
      : share(anisotropy.getAnisotropyStrength())
  const film = material.getExtension<Iridescence>("KHR_materials_iridescence")
  const iridescenceMap =
    film === null
      ? undefined
      : laid(film.getIridescenceTexture(), film.getIridescenceTextureInfo(), "iridescence texture")
  const iridescenceThicknessMap =
    film === null
      ? undefined
      : laid(
          film.getIridescenceThicknessTexture(),
          film.getIridescenceThicknessTextureInfo(),
          "iridescence thickness texture",
        )
  const iridescent =
    film === null || (film.getIridescenceTexture() !== null && iridescenceMap === undefined)
      ? 0
      : share(film.getIridescenceFactor())
  const thinnest = Math.max(0, film?.getIridescenceThicknessMinimum() ?? 100)
  const thickest = Math.max(0, film?.getIridescenceThicknessMaximum() ?? 400)
  const sheen = material.getExtension<Sheen>("KHR_materials_sheen")
  const sheenColorMap =
    sheen === null
      ? undefined
      : laid(sheen.getSheenColorTexture(), sheen.getSheenColorTextureInfo(), "sheen color texture")
  const sheenRoughnessMap =
    sheen === null
      ? undefined
      : laid(sheen.getSheenRoughnessTexture(), sheen.getSheenRoughnessTextureInfo(), "sheen roughness texture")
  const [sheenRed = 0, sheenGreen = 0, sheenBlue = 0] = sheen?.getSheenColorFactor() ?? []
  const sheened =
    sheen !== null &&
    sheenRed + sheenGreen + sheenBlue > 0 &&
    (sheen.getSheenColorTexture() === null || sheenColorMap !== undefined)
  const dispersion = material.getExtension<Dispersion>("KHR_materials_dispersion")?.getDispersion() ?? 0
  const made: NonNullable<Surface["material"]> = {
    ...(ior !== undefined && ior >= 1 ? { ior } : {}),
    ...(transmission !== null && (transmission.getTransmissionTexture() === null || transmissionMap !== undefined)
      ? { transmission: share(transmission.getTransmissionFactor()) }
      : {}),
    ...(volume !== null && (volume.getThicknessTexture() === null || thicknessMap !== undefined)
      ? { thickness: Math.max(0, volume.getThicknessFactor()) }
      : {}),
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
    ...(anisotropy !== null && anisotropyStrength > 0
      ? { anisotropy: { strength: anisotropyStrength, rotation: degrees(anisotropy.getAnisotropyRotation()) } }
      : {}),
    ...(film !== null && iridescent > 0
      ? {
          iridescence: {
            strength: iridescent,
            ior: Math.max(1, film.getIridescenceIOR()),
            ...(iridescenceThicknessMap === undefined ? { thickness: thickest } : {}),
          },
        }
      : {}),
    ...(sheen !== null && sheened
      ? {
          sheen: {
            strength: 1,
            ...(sheen.getSheenRoughnessTexture() === null || sheenRoughnessMap !== undefined
              ? { roughness: share(sheen.getSheenRoughnessFactor()) }
              : {}),
          },
        }
      : {}),
    ...(dispersion > 0 ? { dispersion } : {}),
    ...(glows && strength > 0 ? { emission: strength } : {}),
    ...opacity,
    ...sided,
  }
  return {
    ...shown,
    ...(Object.keys(made).length === 0 ? {} : { material: made }),
    ...(finish === undefined ? {} : { roughnessMap: finish, metalnessMap: finish }),
    ...(normalMap === undefined ? {} : { normalMap }),
    ...(made.emission === undefined ? {} : { glow: [red, green, blue] as const }),
    ...(made.emission === undefined || glowMap === undefined ? {} : { glowMap }),
    ...(made.coat === undefined || coatMap === undefined ? {} : { coatMap }),
    ...(made.coat?.roughness === undefined || coatRoughnessMap === undefined ? {} : { coatRoughnessMap }),
    ...(made.anisotropy === undefined || anisotropyMap === undefined ? {} : { anisotropyMap }),
    ...(made.iridescence === undefined || iridescenceMap === undefined ? {} : { iridescenceMap }),
    ...(made.iridescence === undefined || iridescenceThicknessMap === undefined
      ? {}
      : { iridescenceThicknessMap, iridescenceThickness: [thinnest, thickest] as const }),
    ...(made.sheen === undefined ? {} : { sheenColor: [sheenRed, sheenGreen, sheenBlue] as const }),
    ...(made.sheen === undefined || sheenColorMap === undefined ? {} : { sheenColorMap }),
    ...(made.sheen?.roughness === undefined || sheenRoughnessMap === undefined ? {} : { sheenRoughnessMap }),
    ...(made.transmission === undefined || transmissionMap === undefined ? {} : { transmissionMap }),
    ...(made.thickness === undefined || thicknessMap === undefined ? {} : { thicknessMap }),
    ...(unread.length === 0 ? {} : { unread }),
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

// A model's own clip knows its node's morph targets; a clip file infers each weights track's
// target count from the keys and output size.
type MorphTargets = { readonly count: number; readonly name: string | undefined } | "infer"

const trackOf = (
  clip: string,
  channel: AnimationChannel,
  numbered: ReadonlyMap<Node, number>,
  morphs: (target: number) => MorphTargets,
): Result.Result<Track | undefined, InvalidGltfError> => {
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
    return Result.succeed(undefined)
  }
  const [keys, values] = [valuesOf(input), valuesOf(output)]
  if (path === "weights") {
    const targets = morphs(target)
    const factor = sampler.getInterpolation() === "CUBICSPLINE" ? 3 : 1
    if (targets === "infer") {
      if (keys.count === 0 || values.size !== 1 || values.count === 0 || values.count % (keys.count * factor) !== 0) {
        return Result.fail(
          new InvalidGltfError({
            issue: `Clip "${clip}" needs morph weights in whole targets for each key. Check the output count and keys.`,
          }),
        )
      }
    } else {
      const expected = keys.count * targets.count * factor
      if (targets.count === 0 || keys.count === 0 || values.size !== 1 || values.count !== expected) {
        return Result.fail(
          new InvalidGltfError({
            issue: `Clip "${clip}" needs ${expected} scalar morph weights for "${targets.name}". Check the target count and keys.`,
          }),
        )
      }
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
      new InvalidGltfError({ issue: `Clip "${clip}" needs finite morph weights and increasing key times.` }),
    )
  }
  return Result.succeed({ node: target, path, times, values: samples, interpolation: sampler.getInterpolation() })
}

const clipOfAnimation = (
  animation: Animation,
  numbered: ReadonlyMap<Node, number>,
  morphs: (target: number) => MorphTargets,
): Result.Result<Clip | undefined, InvalidGltfError> => {
  const tracks: Array<Track> = []
  let duration = 0
  for (const channel of animation.listChannels()) {
    const track = trackOf(animation.getName(), channel, numbered, morphs)
    if (Result.isFailure(track)) return Result.fail(track.failure)
    if (track.success === undefined) continue
    duration = Math.max(duration, track.success.times.at(-1) ?? 0)
    tracks.push(track.success)
  }
  return Result.succeed(tracks.length > 0 ? { duration, tracks } : undefined)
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
    const clip = clipOfAnimation(animation, numbered, (target) => ({
      count: hierarchy[target]?.morphs?.length ?? 0,
      name: hierarchy[target]?.name,
    }))
    if (Result.isFailure(clip)) return Result.fail(clip.failure)
    if (clip.success !== undefined) clips.set(clipNames[index] ?? animation.getName(), clip.success)
  }
  return Result.succeed({
    nodes: hierarchy,
    parts,
    clips: Object.fromEntries(clips),
    ...(skin === undefined ? {} : { skin }),
  })
}

// A clip file read on its own: every node it holds, in document order, and each animation's
// tracks bound to those nodes. Its nodes need no mesh or scene: a channel binds to the model's
// node of the same name.
const clipsOf = (document: Document): Result.Result<ClipSet, InvalidGltfError> => {
  const root = document.getRoot()
  const nodes = root.listNodes()
  const names = keysOf(
    nodes.map((node) => node.getName()),
    "node",
  )
  const numbered = new Map(nodes.map((node, index) => [node, index]))
  const animations = root.listAnimations()
  const clipNames = keysOf(
    animations.map((clip) => clip.getName()),
    "clip",
  )
  const clips = new Map<string, Clip>()
  for (const [index, animation] of animations.entries()) {
    const clip = clipOfAnimation(animation, numbered, () => "infer")
    if (Result.isFailure(clip)) return Result.fail(clip.failure)
    if (clip.success !== undefined) clips.set(clipNames[index] ?? animation.getName(), clip.success)
  }
  if (clips.size === 0) return Result.fail(new InvalidGltfError({ issue: "The glTF has no animation clips to play" }))
  return Result.succeed({ nodes: names, clips: Object.fromEntries(clips) })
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
  return yield* parse(gltfError, () => fromDocument(document))
})

/**
 * The clips of a binary glTF file, a GLB, read on its own: its node names and clips, whose tracks
 * bind to a model's nodes by name.
 */
export const glbClips = Effect.fnUntraced(function* <E = never, R = never>(bytes: Uint8Array, beside?: Beside<E, R>) {
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== "glTF") {
    return yield* gltfError("This isn't a GLB: it doesn't start with glTF")
  }
  // glTF Transform reads the GLB's header as 32-bit numbers, which need bytes that start on four.
  const aligned = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice()
  const held = yield* Effect.tryPromise({
    try: () => new Held().binaryToJSON(aligned),
    catch: (cause) => gltfError(`The GLB couldn't be read: ${unreadable(cause)}`),
  })
  const { document } = yield* documentOf(held, beside)
  return yield* parse(gltfError, () => clipsOf(document))
})

/**
 * The clips of a glTF file's JSON, read on its own. Its buffers are embedded as data URIs, or
 * `beside` reads the ones it names by URI, such as a `.bin` beside it, and may fail with errors of
 * its own.
 */
export const gltfClips = Effect.fnUntraced(function* <E = never, R = never>(json: string, beside?: Beside<E, R>) {
  const parsed = yield* decodeGltfJson(json).pipe(
    Effect.mapError(({ message }) => gltfError(`This JSON isn't glTF: ${message}`)),
  )
  const { document } = yield* documentOf({ json: parsed, resources: {} }, beside)
  return yield* parse(gltfError, () => clipsOf(document))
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
  return yield* parse(gltfError, () => fromDocument(document))
})
