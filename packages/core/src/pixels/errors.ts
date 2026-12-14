import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { PartUnreadableError, InvalidPartError, GpuFailedError } from "../space/errors.ts"

// Why a source drew nothing: each reason says what was wrong with it, and `SourceError` names it.

/**
 * The params a frame gave don't decode with the source's Schema.
 *
 * @category errors
 */
export class InvalidParamsError extends Schema.TaggedError<InvalidParamsError>("corte/Pixels/InvalidParamsError")(
  "InvalidParamsError",
  { issue: Schema.String },
) {
  override get message(): string {
    return `Its params don't fit: ${this.issue}`
  }
}

/**
 * What its `Pixels.load` returned doesn't decode with the Schema given with it: return the data in
 * the form that Schema encodes to.
 *
 * @category errors
 */
export class InvalidDataError extends Schema.TaggedError<InvalidDataError>("corte/Pixels/InvalidDataError")(
  "InvalidDataError",
  { issue: Schema.String },
) {
  override get message(): string {
    return `What it loaded doesn't decode with its data Schema: ${this.issue}`
  }
}

/**
 * Its drawing failed or its native renderer could not be opened.
 *
 * @category errors
 */
export class DrawFailedError extends Schema.TaggedError<DrawFailedError>("corte/Pixels/DrawFailedError")(
  "DrawFailedError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return Predicate.isError(this.cause) ? this.cause.message : String(this.cause)
  }
}

/**
 * Skia rejected the shader program, its declared inputs or its uniform bindings during preparation.
 *
 * @category errors
 */
export class ShaderCompileError extends Schema.TaggedError<ShaderCompileError>("corte/Pixels/ShaderCompileError")(
  "ShaderCompileError",
  { shader: Schema.String, report: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return this.report
  }
}

/**
 * A shader's param or input has an invalid SkSL name.
 *
 * @category errors
 */
export class InvalidShaderNameError extends Schema.TaggedError<InvalidShaderNameError>(
  "corte/Pixels/InvalidShaderNameError",
)("InvalidShaderNameError", { of: Schema.Literals(["param", "input"]), issue: Schema.String }) {
  override get message(): string {
    return `${this.of === "param" ? "A param's" : "An input's"} name: ${this.issue}`
  }
}

/**
 * A shader's param has no SkSL uniform type: it isn't a number, a boolean, a color, a vector of two
 * to four numbers or booleans, or a square matrix.
 *
 * @category errors
 */
export class UnsupportedParamError extends Schema.TaggedError<UnsupportedParamError>(
  "corte/Pixels/UnsupportedParamError",
)("UnsupportedParamError", { param: Schema.String }) {
  override get message(): string {
    return `Its param "${this.param}" isn't a number, a boolean, a color, a vector of two to four numbers or booleans, or a square matrix of two to four columns`
  }
}

/**
 * A frame gave a source an input it doesn't take.
 *
 * @category errors
 */
export class UnknownInputError extends Schema.TaggedError<UnknownInputError>("corte/Pixels/UnknownInputError")(
  "UnknownInputError",
  { input: Schema.String, inputs: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `It has no input named "${this.input}"; ${this.inputs.length === 0 ? "it takes none" : `it takes ${this.inputs.join(", ")}`}`
  }
}

/**
 * A source reads an input the frame doesn't give it.
 *
 * @category errors
 */
export class MissingInputError extends Schema.TaggedError<MissingInputError>("corte/Pixels/MissingInputError")(
  "MissingInputError",
  { input: Schema.String },
) {
  override get message(): string {
    return `It reads an input named "${this.input}", and the frame gives it none`
  }
}

/**
 * A source or a filter drew nothing. `source` names it, `layer` the layer it filtered, and `reason`
 * says why.
 *
 * @category errors
 */
export class SourceError extends Schema.TaggedError<SourceError>("corte/Pixels/SourceError")("SourceError", {
  source: Schema.String,
  /** Where the layer is, when it drew as one of a layer's filters: as `corte frame --json` names nodes. */
  layer: Schema.optional(Schema.String),
  reason: Schema.Union([
    InvalidParamsError,
    InvalidDataError,
    DrawFailedError,
    ShaderCompileError,
    PartUnreadableError,
    InvalidPartError,
    GpuFailedError,
    InvalidShaderNameError,
    UnsupportedParamError,
    UnknownInputError,
    MissingInputError,
  ]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.layer === undefined
      ? `The source "${this.source}": ${this.reason.message}`
      : `The filter "${this.source}" on the layer at ${this.layer}: ${this.reason.message}`
  }
}
