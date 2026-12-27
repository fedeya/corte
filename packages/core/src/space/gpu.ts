import type * as Effect from "effect/Effect"
import * as Inspectable from "effect/Inspectable"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type { Canvas, Drawer, SourceError } from "../pixels.ts"
import * as Native from "@corte/runtime/Native"

// Why the GPU failed: it isn't installed, isn't the one corte expects, or refused what it was asked.

/**
 * corte has no build of its renderer for this machine, or it was installed without it.
 *
 * @category errors
 */
export class GpuNotInstalledError extends Schema.TaggedError<GpuNotInstalledError>("corte/Space/GpuNotInstalledError")(
  "GpuNotInstalledError",
  { platform: Schema.String, cause: Schema.Defect() },
) {
  /** Installing corte again, with its optional dependencies, fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `3D needs the GPU renderer from ${Native.nativePackageName(this.platform)}. Corte has no build for this platform, or it was installed without its optional dependencies.`
  }
}

/**
 * The renderer is installed and couldn't be opened.
 *
 * @category errors
 */
export class GpuLoadError extends Schema.TaggedError<GpuLoadError>("corte/Space/GpuLoadError")("GpuLoadError", {
  platform: Schema.String,
  path: Schema.String,
  cause: Schema.Defect(),
}) {
  /** Installing corte again, with its optional dependencies, fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `Could not load the GPU renderer from ${Native.nativePackageName(this.platform)} (${this.path}). Reinstall corte.`
  }
}

/**
 * The renderer installed lacks what this corte draws with.
 *
 * @category errors
 */
export class GpuOutdatedError extends Schema.TaggedError<GpuOutdatedError>("corte/Space/GpuOutdatedError")(
  "GpuOutdatedError",
  { feature: Schema.Literal("space"), cause: Schema.Defect() },
) {
  /** Installing corte again, with its optional dependencies, fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return "The 3D renderer isn't the one corte expects: reinstall corte"
  }
}

/**
 * What the renderer was asked to do.
 *
 * @category services
 */
export const GpuOperation = Schema.Literals([
  "start",
  "addShader",
  "addMesh",
  "addTexture",
  "addLayers",
  "addPanorama",
  "draw",
  "solidText",
])
export type GpuOperation = typeof GpuOperation.Type

const operations: Record<GpuOperation, string> = {
  start: "The 3D renderer couldn't start",
  addShader: "The renderer could not compile a shader",
  addMesh: "The renderer didn't take a mesh",
  addTexture: "The renderer didn't take a texture",
  addLayers: "The renderer didn't take a surface's layer maps",
  addPanorama: "The renderer didn't take a panorama",
  draw: "The renderer couldn't draw",
  solidText: "The renderer couldn't make the text solid",
}

/**
 * The renderer threw, or answered with something other than what it was asked for.
 *
 * @category errors
 */
export class GpuCallError extends Schema.TaggedError<GpuCallError>("corte/Space/GpuCallError")("GpuCallError", {
  operation: GpuOperation,
  answered: Schema.Boolean,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    const said = operations[this.operation]
    if (this.answered) return `${said}: it answered with something else`
    const cause = this.cause
    const reason =
      Predicate.hasProperty(cause, "message") && typeof cause.message === "string"
        ? cause.message
        : Inspectable.toStringUnknown(cause)
    return `${said}: ${reason}`
  }
}

/**
 * The GPU couldn't be loaded, isn't the one corte expects, or refused what it was asked.
 *
 * @category errors
 */
export class GpuError extends Schema.TaggedError<GpuError>("corte/Space/GpuError")("GpuError", {
  reason: Schema.Union([GpuNotInstalledError, GpuLoadError, GpuOutdatedError, GpuCallError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

/**
 * A world's frame as the renderer reads it: its settings as JSON, a row of floats a thing, and its
 * skins' joints.
 *
 * @category services
 */
export interface WorldFrame {
  readonly json: string
  readonly rows: Float32Array
  readonly palette: Float32Array
  /** Packed shader columns in binding order, shared across material runs. */
  readonly attributes?: ReadonlyArray<Float32Array>
}

export type Size = Pick<Canvas, "width" | "height">

export interface NativeSpaceBinding {
  readonly hasTone: boolean
  readonly stage: unknown
  readonly frames: ReadonlyArray<WorldFrame>
  /** How each of the frame's own textures is read: as colors or numbers, blended or square. */
  readonly textures: ReadonlyArray<{ readonly color: boolean; readonly pixelated: boolean }>
}

export type NativeSpaceBinder = (
  size: Size,
  params: unknown,
  inputNames: ReadonlyArray<string>,
) => Effect.Effect<NativeSpaceBinding | undefined, SourceError>

// The layer renderer can send a prepared drawer straight to the native compositor.
export const nativeSpaceBinders = new WeakMap<
  Drawer,
  {
    readonly bind: NativeSpaceBinder
    /** Resources outside the scene, or undefined when the draw reads opaque state. */
    readonly key: (params: Schema.Json) => string | undefined
  }
>()
