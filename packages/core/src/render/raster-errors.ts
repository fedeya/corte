import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"

// Why Skia couldn't draw: its addon isn't installed, or it failed at one of its steps.

/**
 * What Skia was doing when it failed.
 *
 * @category errors
 */
export const RasterOperation = Schema.Literals(["readPixels", "createSurface", "registerImage", "draw"])
export type RasterOperation = typeof RasterOperation.Type

const operations: Record<RasterOperation, string> = {
  readPixels: "Could not read the drawn pixels",
  createSurface: "Could not make a surface to draw on",
  registerImage: "Could not register an image",
  draw: "Could not draw the frame",
}

const textOf = (cause: unknown) =>
  Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message) ? cause.message : String(cause)

/**
 * A step of Skia's drawing failed.
 *
 * @category errors
 */
export class RasterFailedError extends Schema.TaggedError<RasterFailedError>("corte/Rasterizer/RasterFailedError")(
  "RasterFailedError",
  { operation: RasterOperation, cause: Schema.Defect() },
) {
  override get message(): string {
    return `${operations[this.operation]}: ${textOf(this.cause)}`
  }
}

/**
 * Skia's addon has no build for this machine, or was installed without it.
 *
 * @category errors
 */
export class SkiaNotInstalledError extends Schema.TaggedError<SkiaNotInstalledError>(
  "corte/Rasterizer/SkiaNotInstalledError",
)("SkiaNotInstalledError", { platform: Schema.String, cause: Schema.Defect() }) {
  /** Installing corte again, with its optional dependencies, fixes it where corte has a build. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `no build for ${this.platform}: corte draws on macOS, Linux (glibc) and Windows, on x64 and ARM64`
  }
}

/**
 * Skia's addon is installed and couldn't be opened, or isn't the one corte expects.
 *
 * @category errors
 */
export class SkiaLoadError extends Schema.TaggedError<SkiaLoadError>("corte/Rasterizer/SkiaLoadError")(
  "SkiaLoadError",
  { platform: Schema.String, path: Schema.String, cause: Schema.Defect() },
) {
  /** Installing corte again fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `could not load its addon (${this.path}): reinstall corte`
  }
}

/**
 * Skia was asked to draw on the GPU, and the machine has none it can draw on: `cause` says why.
 * Drawing on the CPU instead works anywhere.
 *
 * @category errors
 */
export class GpuUnavailableError extends Schema.TaggedError<GpuUnavailableError>(
  "corte/Rasterizer/GpuUnavailableError",
)("GpuUnavailableError", { cause: Schema.Defect() }) {
  override get message(): string {
    return `no GPU to draw on: ${textOf(this.cause)}. Choose the CPU or let Skia select a device.`
  }
}

/**
 * Skia couldn't draw, and `reason` says why: its addon missing or failing to load, no GPU where
 * one was asked for, or a step that failed. `corte doctor` says what this machine lacks and how to
 * get it.
 *
 * @category errors
 */
export class RasterError extends Schema.TaggedError<RasterError>("corte/Rasterizer/RasterError")("RasterError", {
  reason: Schema.Union([RasterFailedError, SkiaNotInstalledError, SkiaLoadError, GpuUnavailableError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return `Skia: ${this.reason.message}`
  }
}

/**
 * A part's process couldn't be started: its program isn't installed, most often. `cause` says why.
 *
 * @category errors
 */
export class ProcessNotStartedError extends Schema.TaggedError<ProcessNotStartedError>(
  "corte/Rasterizer/ProcessNotStartedError",
)("ProcessNotStartedError", { cause: Schema.Defect() }) {
  override get message(): string {
    return `its process couldn't be started: ${textOf(this.cause)}`
  }
}

/**
 * A part's process exited with an error, whatever it had taken of its frames: its exit `code`, and
 * the end of what it wrote to its standard error.
 *
 * @category errors
 */
export class ProcessFailedError extends Schema.TaggedError<ProcessFailedError>("corte/Rasterizer/ProcessFailedError")(
  "ProcessFailedError",
  { code: Schema.Int, stderr: Schema.String },
) {
  override get message(): string {
    return `its process exited with code ${this.code}`
  }
}

/**
 * A part's process was ended by a signal that wasn't the recording's, `SIGKILL` when the system
 * ran out of memory for it: the `signal`, and the end of what it wrote to its standard error.
 *
 * @category errors
 */
export class ProcessKilledError extends Schema.TaggedError<ProcessKilledError>("corte/Rasterizer/ProcessKilledError")(
  "ProcessKilledError",
  { signal: Schema.String, stderr: Schema.String },
) {
  override get message(): string {
    return `its process was ended by ${this.signal}`
  }
}

/**
 * A part's process exited with 0 before it was written every frame of its part: what it encoded
 * is short. `stderr` is the end of what it wrote to its standard error. A canvas tells by the
 * write that fails: a process that leaves frames unread which all fit in what its input holds in
 * wait was written them, and its part is told `Encoded`.
 *
 * @category errors
 */
export class ProcessLeftEarlyError extends Schema.TaggedError<ProcessLeftEarlyError>(
  "corte/Rasterizer/ProcessLeftEarlyError",
)("ProcessLeftEarlyError", { stderr: Schema.String }) {
  override get message(): string {
    return "its process exited before taking every frame"
  }
}

/**
 * A part wasn't encoded, and `reason` says how its process ended. `part` is the part's place
 * among them. A recording fails with the first of its parts that isn't.
 *
 * @category errors
 */
export class PartError extends Schema.TaggedError<PartError>("corte/Rasterizer/PartError")("PartError", {
  part: Schema.Int,
  reason: Schema.Union([ProcessNotStartedError, ProcessFailedError, ProcessKilledError, ProcessLeftEarlyError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return `part ${this.part + 1} wasn't encoded: ${this.reason.message}`
  }
}
