import { Plane } from "@corte/shapes/Grid"
import * as Schema from "effect/Schema"
import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type * as Pixels from "../pixels.ts"
import type { ClipFile, ClipSet } from "@corte/assets/internal/meshes"
import type { ImageFile, ModelFile } from "../assets/assets.ts"
import type { Mesh, Panorama, Texture } from "../space.ts"
import type * as Shader from "./shader.ts"
import type { Definition } from "../scene/deformation.ts"
import { ImageFileTypeId } from "@corte/assets/internal/images"

export const isPlane = (mesh: Mesh) => Plane.is(mesh)

/** How a map's texels scale. */
export type Sampling = "smooth" | "pixelated"

type Value =
  | { readonly kind: "mesh"; readonly value: Mesh | ModelFile }
  | { readonly kind: "clip"; readonly value: ClipSet | ClipFile }
  | {
      readonly kind: "texture" | "normalMap"
      readonly value: Texture | ImageFile
      readonly sampling?: Sampling | undefined
    }
  | { readonly kind: "panorama"; readonly value: Panorama | Texture | ImageFile }
  | { readonly kind: "shader"; readonly value: Shader.Definition }
  | { readonly kind: "field"; readonly value: Definition }

/** The most points one cloud holds: 32 bytes each, as many as the GPU's 128 MiB storage binding takes. */
export const maxPoints = 4_194_304

/** Whether a picture is an image file a film declared with `Assets.image`. */
export const isImageFile = (value: Exclude<Value, { kind: "field" | "shader" }>["value"]): value is ImageFile =>
  ImageFileTypeId in value

// Authoring references travel only as far as the adapter. A captured world
// contains stable keys, never file paths, callbacks or mesh buffers.
export abstract class Resource {
  abstract readonly name: string
  readonly data: Value
  constructor(data: Value) {
    this.data = data
  }
}
export const isResource = Schema.is(Schema.instanceOf(Resource))

// Each prepared film installs its own receiver along with its spatial drawer.
export const ModelsId = "~corte/Space/model"
export type Models = (name: string) => Mesh | undefined
export const ClipsId = "~corte/Space/clip"
export type Clips = (name: string) => ClipSet | undefined
export interface Receiver {
  model?: Models
  clips?: Clips
  accept?: (resource: Resource) => Effect.Effect<void, Pixels.SourceError, Pixels.Platform>
}
export const Receiving = Context.Reference<Receiver | undefined>("corte/Space/Receiving", {
  defaultValue: () => undefined,
})
