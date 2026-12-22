import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { FileSource } from "./files.ts"

/**
 * An OBJ, glTF or GLB file declared with `Assets.model`. Use this schema for a view's props.
 * A glTF scene can contain cameras and lights even when it has no triangles.
 *
 * @category models
 */
export const ModelFile = Schema.Struct({
  kind: Schema.Literal("file"),
  path: FileSource,
  /** Longest side in world units. Omit to keep the file's coordinates. */
  size: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0)).pipe(Schema.brand("ModelSize"))),
})
export type ModelFile = typeof ModelFile.Type

// A film supplies a URL directly. Only serialized props use FileSource's encoded URL.
const decodeModel = Schema.decodeUnknownSync(Schema.toType(ModelFile))

/**
 * Declare a local 3D model for `h.mesh` or `h.scene`. The film opens it on first use.
 * Set a positive, finite `size` to scale the longest side to that many units, center the
 * model on the y axis and rest it on the ground at y = 0. Omit it to keep the original
 * coordinates. An invalid size throws at declaration. Use `Space.read` to inspect
 * the geometry and scene in the timeline.
 *
 * ```ts
 * import { Assets } from "corte-video"
 *
 * export const fox = Assets.model(new URL("./fox.glb", import.meta.url), { size: 1.45 })
 * export const studio = Assets.model("./studio.glb")
 * ```
 *
 * @category constructors
 */
export const model = (path: string | URL, options: { readonly size?: number | undefined } = {}): ModelFile =>
  decodeModel({ kind: "file", path, ...(options.size === undefined ? {} : { size: options.size }) })

/**
 * An OBJ file's text is wrong.
 *
 * @category errors
 */
export class InvalidObjError extends Schema.TaggedError<InvalidObjError>("corte/Space/InvalidObjError")(
  "InvalidObjError",
  { issue: Schema.String },
) {
  override get message(): string {
    return this.issue
  }
}

/**
 * A glTF or GLB file's JSON, buffers or numbers are wrong.
 *
 * @category errors
 */
export class InvalidGltfError extends Schema.TaggedError<InvalidGltfError>("corte/Space/InvalidGltfError")(
  "InvalidGltfError",
  { issue: Schema.String },
) {
  override get message(): string {
    return this.issue
  }
}

/**
 * A file couldn't be read: a mesh, the buffer a glTF names, or a font for text.
 *
 * @category errors
 */
export class MeshUnreadableError extends Schema.TaggedError<MeshUnreadableError>("corte/Space/MeshUnreadableError")(
  "MeshUnreadableError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Cannot read ${this.path}`
  }
}

/**
 * A mesh file's extension isn't `.obj`, `.gltf` or `.glb`.
 *
 * @category errors
 */
export class UnknownMeshFormatError extends Schema.TaggedError<UnknownMeshFormatError>(
  "corte/Space/UnknownMeshFormatError",
)("UnknownMeshFormatError", { path: Schema.String }) {
  override get message(): string {
    return `${this.path} isn't an .obj, .gltf or .glb file`
  }
}

/**
 * How one property of one node moves through an animation: its keys' times, in seconds, and values.
 *
 * @category skeletons
 */
export interface Track {
  readonly node: number
  /** A weights key has one value per node morph, in order. Cubic keys have incoming, value and outgoing groups. */
  readonly path: "translation" | "rotation" | "scale" | "weights"
  readonly times: Float32Array
  readonly values: Float32Array
  readonly interpolation: "LINEAR" | "STEP" | "CUBICSPLINE"
}

/**
 * An animation of a model: what each node does, for `duration` seconds.
 *
 * @also keyframe tracks
 * @category skeletons
 */
export interface Clip {
  readonly duration: number
  readonly tracks: ReadonlyArray<Track>
}

/**
 * A skeleton and how a mesh hangs on it: four joints and four weights a vertex, each joint a node
 * and the inverse of where that node was when the mesh was bound to it, sixteen numbers a joint,
 * column by column. The nodes and clips live on the mesh’s scene.
 *
 * @also skinned mesh, vertex weights
 * @category skeletons
 */
export interface Skin {
  readonly joints: Float32Array
  readonly weights: Float32Array
  readonly jointNodes: ReadonlyArray<number>
  readonly inverseBind: Float32Array
}

// Keep the public file descriptor and errors available without loading either format.
export const readMesh = (reference: ModelFile) =>
  Effect.tryPromise({
    try: () => import("./mesh-files.ts"),
    catch: (cause) => new MeshUnreadableError({ path: String(reference.path), cause }),
  }).pipe(Effect.flatMap((files) => files.load(reference)))
