import * as Schema from "effect/Schema"

/**
 * A part a ray can't be tested against as it's drawn, and why. `at` says where in the parts it
 * is, by each element's place and key, as `parts[0].children[2] "lid"`.
 *
 * @category errors
 */
export class UnhittablePartError extends Schema.TaggedError<UnhittablePartError>("corte/Space/UnhittablePartError")(
  "UnhittablePartError",
  { at: Schema.String, issue: Schema.String },
) {
  override get message(): string {
    return `${this.at}: ${this.issue}`
  }
}

/**
 * Parts `Space.distanceField` can't measure as asked, and what to change: a cell or a margin it
 * can't lay out, more cells than a GPU binds, or parts with no triangles.
 *
 * @category errors
 */
export class DistanceFieldError extends Schema.TaggedError<DistanceFieldError>("corte/Space/DistanceFieldError")(
  "DistanceFieldError",
  { issue: Schema.String },
) {
  override get message(): string {
    return `Space.distanceField: ${this.issue}`
  }
}
