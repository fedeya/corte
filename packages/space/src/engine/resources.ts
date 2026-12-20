import { createHash } from "node:crypto"
import * as Schema from "effect/Schema"
import * as Predicate from "effect/Predicate"
import type { ClipFile, ImageFile, ModelFile } from "@corte/core/Assets"
import type { ClipSet, Mesh, Panorama, Texture } from "@corte/core/Space"
import { isImageFile, isPlane, Resource as BoundResource, type Sampling } from "@corte/core/internal/space-engine"
import type { Columns, PointBuffer } from "./points.ts"

const isUrl = Schema.is(Schema.URL)

// Cache the fingerprint of immutable buffers by identity. Equal values rebuilt in
// different frames also get the same key, independently of capture or seek order.
const fingerprints = new WeakMap<object, string>()
export const fingerprint = (
  value: Exclude<BoundResource["data"], { kind: "field" }>["value"] | PointBuffer | Uint8Array,
) => {
  const known = fingerprints.get(value)
  if (known !== undefined) return known
  const hash = createHash("sha256")
  const visit = (part: unknown): void => {
    if (ArrayBuffer.isView(part)) {
      hash.update(part.constructor.name + ":" + part.byteLength + ":")
      hash.update(new Uint8Array(part.buffer, part.byteOffset, part.byteLength))
    } else if (isUrl(part)) {
      hash.update("url:" + JSON.stringify(part.href))
    } else if (Array.isArray(part)) {
      hash.update("[")
      for (const item of part) visit(item)
      hash.update("]")
    } else if (Predicate.isObject(part)) {
      hash.update("{")
      for (const key of Object.keys(part).sort()) {
        hash.update(JSON.stringify(key))
        visit(part[key])
      }
      hash.update("}")
    } else hash.update(String(JSON.stringify(part)) + ",")
  }
  visit(value)
  if ("positions" in value && isPlane(value)) visit(value.grid)
  const key = hash.digest("hex")
  fingerprints.set(value, key)
  return key
}

export class Resource extends BoundResource {
  get name() {
    const data = this.data
    if (data.kind === "field" || data.kind === "shader") return data.value.name
    // An image file goes by the name the film gave it, which is one file in a film.
    const picture = isImageFile(data.value) ? "image:" + data.value.name : fingerprint(data.value)
    const pixelated = "sampling" in data && data.sampling === "pixelated"
    return data.kind + "/" + picture + (pixelated ? "/pixelated" : "")
  }
}
// The world only carries a content key. Its compiled shot owns the columns.
export class PointCloud {
  readonly name: string
  readonly buffer: PointBuffer
  constructor(buffer: PointBuffer) {
    this.buffer = buffer
    this.name = "points/" + fingerprint(buffer)
  }
}

// A cloud packed on the GPU each sample: the world keeps its columns' keys and runs.
export class PackedCloud {
  readonly columns: Columns
  constructor(columns: Columns) {
    this.columns = columns
  }
}

// An array a packed cloud or a compute run reads, held by the shot and named by what it holds.
const held = new WeakMap<Float32Array, PointBuffer>()
export const column = (data: Float32Array) => {
  let buffer = held.get(data)
  if (buffer === undefined) {
    buffer = { data }
    held.set(data, buffer)
  }
  return { name: "column/" + fingerprint(buffer), buffer }
}

export const model = (value: Mesh | ModelFile) => new Resource({ kind: "mesh", value })
export const clip = (value: ClipFile | ClipSet) => new Resource({ kind: "clip", value })
export const picture = (value: Texture | ImageFile, kind: "texture" | "normalMap", sampling?: Sampling) =>
  new Resource({ kind, value, sampling })
export const sky = (value: Panorama | Texture | ImageFile) => new Resource({ kind: "panorama", value })

// A drawing a surface is painted with is one of the frame's own textures, named by its place
// among them and by how its texels scale, as a stored picture is.
export const drawingName = (index: number, sampling?: Sampling) =>
  "drawing/" + index + (sampling === "pixelated" ? "/pixelated" : "")
/** Whether one of the frame's own textures keeps its texels square. */
export const drawnPixelated = (name: string) => name.startsWith("drawing/") && name.endsWith("/pixelated")
