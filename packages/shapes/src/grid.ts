import * as Schema from "effect/Schema"

export const maxVertices = 2 ** 21
const count = Schema.Int.check(Schema.isGreaterThan(0))
export const resolution = Schema.Struct({ columns: count, rows: count }).check(
  Schema.makeFilter(
    ({ columns, rows }) => (columns + 1) * (rows + 1) <= maxVertices || "A sheet can have at most 2,097,152 vertices",
  ),
)

// Spreading a checked object copies its data but cannot prove that the new
// corners or vertex count are still valid. This brand exists only in types.
export declare class Checked {
  private readonly checkedByDeform: never
}

/** Cell counts checked before allocating a plane. Use Resolution.makeEffect for dynamic input. @category models */
export class Resolution extends Schema.Opaque<Resolution, Checked>()(resolution) {}

export class Plane {
  readonly #grid: Resolution
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly triangles: Uint32Array
  readonly uvs: Float32Array
  readonly doubleSided = true

  constructor(mesh: Pick<Plane, "positions" | "normals" | "triangles" | "uvs">, resolution: Resolution) {
    this.#grid = resolution
    this.positions = mesh.positions
    this.normals = mesh.normals
    this.triangles = mesh.triangles
    this.uvs = mesh.uvs
  }

  /** The resolution to use with `Deform.grid`. */
  get grid(): Resolution {
    return this.#grid
  }

  static is(mesh: Pick<Plane, "positions" | "normals" | "triangles">): mesh is Plane {
    return #grid in mesh
  }
}
