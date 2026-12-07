import * as Schema from "effect/Schema"
import { FfmpegUnavailableError } from "./ffmpeg.ts"

// Space's errors live apart from it, so a source of pixels can name them by type: Space imports
// Pixels, and this module imports neither.

// Why a mesh or a texture can't be read: each reason says what was wrong with the file.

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
 * ffprobe couldn't tell a texture's size.
 *
 * @category errors
 */
export class TextureUnreadableError extends Schema.TaggedError<TextureUnreadableError>(
  "corte/Space/TextureUnreadableError",
)("TextureUnreadableError", { path: Schema.String, cause: Schema.Defect() }) {
  override get message(): string {
    return `Cannot read the size of ${this.path}`
  }
}

/**
 * FFmpeg failed, with `exitCode`, decoding a texture's image.
 *
 * @category errors
 */
export class TextureDecodeError extends Schema.TaggedError<TextureDecodeError>("corte/Space/TextureDecodeError")(
  "TextureDecodeError",
  { path: Schema.String, exitCode: Schema.Int },
) {
  override get message(): string {
    return `FFmpeg exited with code ${this.exitCode} decoding ${this.path}`
  }
}

/**
 * A texture's image decoded to a different number of bytes than its size needs.
 *
 * @category errors
 */
export class TextureSizeError extends Schema.TaggedError<TextureSizeError>("corte/Space/TextureSizeError")(
  "TextureSizeError",
  { path: Schema.String, bytes: Schema.Int, expected: Schema.Int },
) {
  override get message(): string {
    return `${this.path} decoded to ${this.bytes} bytes; expected ${this.expected}`
  }
}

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
    return `${this.path} is ${this.codec.toUpperCase()}, light brighter than white a texture would clip: give it to the source's panoramas to light a world with it, or save it as a PNG to paint with`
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
