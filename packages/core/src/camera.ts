import type * as Easing from "./easing.ts"
import type * as Clock from "./internal/clock.ts"
import type * as Scene from "./scene.ts"
import type * as Result from "effect/Result"
import * as Schema from "effect/Schema"

/**
 * Two camera moves overlap or run in reverse order on this clock.
 * `move` is the one-based number of the second move in the pair.
 *
 * @category errors
 */
export class MoveOrderError extends Schema.TaggedError<MoveOrderError>()("MoveOrderError", {
  move: Schema.Int.check(Schema.isGreaterThanOrEqualTo(2)),
}) {
  override get message(): string {
    const previous = this.move - 1
    return `Camera moves ${previous} and ${this.move} overlap or are out of order: end move ${previous} before starting move ${this.move}`
  }
}

/**
 * An immutable sequence of framings. Pass it and the current clock to `h.camera.frame(plan, now)`.
 * Each move starts from the last target. Gaps keep framing that target, including any motion of
 * the drawing itself. Use a fixed region of the recording for typing, not the growing text.
 *
 * @category models
 */
export interface Plan {
  /** The two targets in flight, or the target held, at this instant. Checks the entire plan. */
  readonly sample: (now: Clock.Now) => Result.Result<Scene.Framing, MoveOrderError>
  /** Arrive at `target` over `window`. Moves must be in order and may touch but not overlap.
   * Pass one `easing` for both pan and geometric zoom (default `Easing.easeInOut`), or
   * `{ pan, zoom }` to time them separately. By default pan interpolates the targets' layout
   * centers and viewport margins. With `anchor: "to"` or `"from"`, pan controls where that
   * target's center travels on screen, even as zoom changes. This can expose picture edges.
   * A zero-length window cuts at its start. */
  to(target: Scene.FrameTarget, window: Clock.Window, options?: Options): Plan
  to<const W extends object>(target: Scene.FrameTarget, window: W & NoInfer<Clock.Checked<W>>, options?: Options): Plan
}

interface Curves {
  readonly pan: Easing.Easing
  readonly zoom: Easing.Easing
}

type Anchor = Pick<Extract<Scene.Framing, { _tag: "Move" }>, "anchor">

interface Options extends Anchor {
  readonly easing?: Easing.Easing | Curves
}
