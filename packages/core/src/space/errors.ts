import {
  InvalidGltfError,
  InvalidObjError,
  MeshUnreadableError,
  UnknownMeshFormatError,
} from "@corte/assets/internal/meshes"
import { TextureDecodeError, TextureSizeError, TextureUnreadableError } from "@corte/assets/internal/media-files"
import { GpuError } from "./gpu.ts"
import * as Schema from "effect/Schema"
import { FfmpegUnavailableError } from "@corte/runtime/Ffmpeg"

/**
 * A mesh's `surfaces` are wrong: they count more triangles than it has, or a part of one, or a
 * surface's material isn't one.
 *
 * @category errors
 */
export class InvalidSurfacesError extends Schema.TaggedError<InvalidSurfacesError>("corte/Space/InvalidSurfacesError")(
  "InvalidSurfacesError",
  { issue: Schema.String },
) {
  override get message(): string {
    return this.issue
  }
}

/**
 * A mesh's `tangents` are wrong: not four numbers a vertex, or one that isn't a direction along the
 * surface with a side of 1 or -1.
 *
 * @category errors
 */
export class InvalidTangentsError extends Schema.TaggedError<InvalidTangentsError>("corte/Space/InvalidTangentsError")(
  "InvalidTangentsError",
  { issue: Schema.String },
) {
  override get message(): string {
    return this.issue
  }
}

export { TextureDecodeError, TextureSizeError, TextureUnreadableError }

/**
 * A texture's file holds light brighter than white, an HDR or an EXR, which a texture can't: such a
 * picture is one of a source's `panoramas`, to light a world with.
 *
 * @category errors
 */
export class TextureRangeError extends Schema.TaggedError<TextureRangeError>("corte/Space/TextureRangeError")(
  "TextureRangeError",
  { path: Schema.String, codec: Schema.String },
) {
  override get message(): string {
    return `${this.path} is ${this.codec.toUpperCase()}, light brighter than white a texture would clip: give it to a sky as its panorama to light a world with it, or save it as a PNG to paint with`
  }
}

/**
 * A panorama that can't be all round: it isn't twice as wide as it's high, or its numbers don't
 * fill its size.
 *
 * @category errors
 */
export class InvalidPanoramaError extends Schema.TaggedError<InvalidPanoramaError>("corte/Space/InvalidPanoramaError")(
  "InvalidPanoramaError",
  { issue: Schema.String },
) {
  override get message(): string {
    return this.issue
  }
}

/**
 * A mesh, a texture or a panorama couldn't be read: its format, its data or its numbers are wrong.
 *
 * @category errors
 */
export class SpaceError extends Schema.TaggedError<SpaceError>("corte/Space/SpaceError")("SpaceError", {
  reason: Schema.Union([
    InvalidObjError,
    InvalidGltfError,
    InvalidSurfacesError,
    InvalidTangentsError,
    MeshUnreadableError,
    UnknownMeshFormatError,
    FfmpegUnavailableError,
    TextureUnreadableError,
    TextureDecodeError,
    TextureSizeError,
    TextureRangeError,
    InvalidPanoramaError,
  ]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

/**
 * A mesh or a texture a 3D source reads, by its key, failed to load.
 *
 * @category errors
 */
export class PartUnreadableError extends Schema.TaggedError<PartUnreadableError>("corte/Space/PartUnreadableError")(
  "PartUnreadableError",
  { part: Schema.String, cause: SpaceError },
) {
  override get message(): string {
    return `Cannot load "${this.part}": ${this.cause.message}`
  }
}

/**
 * A 3D frame names a mesh, texture, normal map, animation clip, model node, morph target, surface or panorama that the source
 * doesn't hold, or asks of it what it can't do, as copies placed on the GPU of a part that needs
 * each copy's place on the CPU. `at` is where in the world, as
 * `things[2].texture`, `sky.panorama` or `exposures[1].things[2].texture` for a shutter sample.
 * `field` is the field there, `named` the name it gives, and `issue` says what's wrong.
 *
 * @category errors
 */
export class InvalidPartError extends Schema.TaggedError<InvalidPartError>("corte/Space/InvalidPartError")(
  "InvalidPartError",
  {
    at: Schema.String,
    field: Schema.Literals([
      "mesh",
      "texture",
      "shader",
      "normalMap",
      "animation",
      "nodes",
      "morphs",
      "camera",
      "lights",
      "materials",
      "panorama",
      "deformation",
      "placements",
    ]),
    named: Schema.String,
    issue: Schema.String,
  },
) {
  override get message(): string {
    return `${this.at}: ${this.issue}`
  }
}

/**
 * The GPU it draws on failed.
 *
 * @category errors
 */
export class GpuFailedError extends Schema.TaggedError<GpuFailedError>("corte/Space/GpuFailedError")("GpuFailedError", {
  cause: GpuError,
}) {
  override get message(): string {
    return this.cause.message
  }
}
