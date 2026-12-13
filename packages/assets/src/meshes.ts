import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

/**
 * A mesh in a file, read on first use: OBJ, glTF or GLB, by its extension.
 *
 * @category mesh files
 */
export interface MeshFile {
  readonly kind: "file"
  readonly path: string | URL
  /**
   * Its longest side this many units, centered on the y axis and standing on the ground at y = 0:
   * models come in any size, and this is the one to place them by.
   */
  readonly size?: number | undefined
}

/**
 * A mesh from an `.obj`, `.gltf` or `.glb` file, made `size` across when it says.
 *
 * @category mesh files
 */
export const file = (path: string | URL, options: { readonly size?: number | undefined } = {}): MeshFile => ({
  kind: "file",
  path,
  ...options,
})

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
 * @category skeletons
 */
export interface Skin {
  readonly joints: Float32Array
  readonly weights: Float32Array
  readonly jointNodes: ReadonlyArray<number>
  readonly inverseBind: Float32Array
}

// Keep the public file descriptor and errors available without loading either format.
export const readMesh = (reference: MeshFile) =>
  Effect.tryPromise({
    try: () => import("./mesh-files.ts"),
    catch: (cause) => new MeshUnreadableError({ path: String(reference.path), cause }),
  }).pipe(Effect.flatMap((files) => files.load(reference)))
