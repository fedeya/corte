import { Plane } from "@corte/shapes/Grid"
import * as Schema from "effect/Schema"
import { createHash } from "node:crypto"
import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import type * as Pixels from "../pixels.ts"
import type { ImageFile, ModelFile } from "../assets/assets.ts"
import type { Mesh, Panorama, Texture } from "../space.ts"
import type * as Shader from "./shader.ts"
import type { Definition } from "../scene/deformation.ts"
import { ImageFileTypeId } from "@corte/assets/internal/images"

export const isPlane = (mesh: Mesh) => Plane.is(mesh)
const isUrl = Schema.is(Schema.URL)

/** How a map's texels scale. */
export type Sampling = "smooth" | "pixelated"

type Value =
  | { readonly kind: "mesh"; readonly value: Mesh | ModelFile }
  | {
      readonly kind: "texture" | "normalMap"
      readonly value: Texture | ImageFile
      readonly sampling?: Sampling | undefined
    }
  | { readonly kind: "panorama"; readonly value: Panorama | Texture | ImageFile }
  | { readonly kind: "shader"; readonly value: Shader.Definition }
  | { readonly kind: "field"; readonly value: Definition }

/** Whether a picture is an image file a film declared with `Assets.image`. */
export const isImageFile = (value: Exclude<Value, { kind: "field" | "shader" }>["value"]): value is ImageFile =>
  ImageFileTypeId in value

// Cache the fingerprint of immutable buffers by identity. Equal values rebuilt in
// different frames also get the same key, independently of capture or seek order.
const fingerprints = new WeakMap<object, string>()
const fingerprint = (value: Exclude<Value, { kind: "field" | "shader" }>["value"]) => {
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

// Authoring references travel only as far as the adapter. A captured world
// contains stable keys, never file paths, callbacks or mesh buffers.
export class Resource {
  readonly data: Value
  constructor(data: Value) {
    this.data = data
  }
  get name() {
    const data = this.data
    if (data.kind === "field" || data.kind === "shader") return data.value.name
    // An image file goes by the name the film gave it, which is one file in a film.
    const picture = isImageFile(data.value) ? "image:" + data.value.name : fingerprint(data.value)
    const pixelated = "sampling" in data && data.sampling === "pixelated"
    return data.kind + "/" + picture + (pixelated ? "/pixelated" : "")
  }
}
export const isResource = Schema.is(Schema.instanceOf(Resource))
export const model = (value: Mesh | ModelFile) => new Resource({ kind: "mesh", value })
export const picture = (value: Texture | ImageFile, kind: "texture" | "normalMap", sampling?: Sampling) =>
  new Resource({ kind, value, sampling })
export const sky = (value: Panorama | Texture | ImageFile) => new Resource({ kind: "panorama", value })

// A drawing a surface is painted with is one of the frame's own textures, named by its place
// among them and by how its texels scale, as a stored picture is.
export const drawingName = (index: number, sampling?: Sampling) =>
  "drawing/" + index + (sampling === "pixelated" ? "/pixelated" : "")
/** Whether one of the frame's own textures keeps its texels square. */
export const drawnPixelated = (name: string) => name.startsWith("drawing/") && name.endsWith("/pixelated")

// Each prepared film installs its own receiver along with its spatial drawer.
export const ModelsId = "~corte/Space/model"
export type Models = (name: string) => Mesh | undefined
export interface Receiver {
  model?: Models
  accept?: (resource: Resource) => Effect.Effect<void, Pixels.SourceError, Pixels.Platform>
}
export const Receiving = Context.Reference<Receiver | undefined>("corte/Space/Receiving", {
  defaultValue: () => undefined,
})
