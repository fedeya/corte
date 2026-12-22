import * as Easing from "@corte/core/Easing"
import type * as Scene from "@corte/core/Scene"
import * as Video from "@corte/core/Video"
import * as Result from "effect/Result"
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
  /**
   * The two targets in flight, or the target held, at this instant. Checks the entire plan.
   * Handle a `MoveOrderError` here or pass the plan to `h.camera.frame(plan, now)`
   * to report the error's message on the view.
   */
  readonly sample: (now: Video.Now) => Result.Result<Scene.Framing, MoveOrderError>
  /** Arrive at `target` over `window`. Moves must be in order and may touch but not overlap.
   * Pass one `easing` for both pan and geometric zoom (default `Easing.easeInOut`), or
   * `{ pan, zoom }` to time them separately. By default pan interpolates the targets' layout
   * centers and viewport margins. With `anchor: "to"` or `"from"`, pan controls where that
   * target's center travels on screen, even as zoom changes. This can expose picture edges.
   * A zero-length window cuts at its start. */
  to(target: Scene.FrameTarget, window: Video.Window, options?: Options): Plan
  to<const W extends object>(target: Scene.FrameTarget, window: WrittenWindow<W>, options?: Options): Plan
}

// Keep Video.window's diagnostics outside the parameter list. Bundling declarations
// can shorten Video.window to window, where the parameter would shadow it.
type WrittenWindow<W extends object> = Parameters<typeof Video.window<W>>[0]

interface Curves {
  readonly pan: Easing.Easing
  readonly zoom: Easing.Easing
}

type Anchor = Pick<Extract<Scene.Framing, { _tag: "Move" }>, "anchor">

interface Options extends Anchor {
  readonly easing?: Easing.Easing | Curves
}

interface Move {
  readonly pan: Easing.Easing
  readonly zoom: Easing.Easing
  readonly anchor: Options["anchor"]
  readonly target: Scene.FrameTarget
  readonly window: ReturnType<typeof Video.window>
}

const plan = (first: Scene.FrameTarget, moves: ReadonlyArray<Move>): Plan => ({
  to: (target: Scene.FrameTarget, window: Video.Window, { easing = Easing.easeInOut, anchor }: Options = {}) => {
    const { pan, zoom } = "_tag" in easing ? { pan: easing, zoom: easing } : easing
    return plan(first, [...moves, { target, window: Video.window(window), pan, zoom, anchor }])
  },
  sample: (now) => {
    let previous: number | undefined
    let current = first
    let active: Scene.Framing | undefined
    for (const [i, move] of moves.entries()) {
      const sample = move.window(now)
      // Measure both edges from the same instant in whole flicks.
      if (previous !== undefined && sample.ageFlicks > previous) {
        return Result.fail(new MoveOrderError({ move: i + 1 }))
      }
      previous = -sample.remainingFlicks
      if (sample.ageFlicks < 0) continue
      if (sample.remainingFlicks <= 0) current = move.target
      else if (sample.ageFlicks > 0) {
        const t = sample.progress
        const panProgress = Easing.evaluate(move.pan, t)
        active = {
          _tag: "Move",
          from: current,
          to: move.target,
          panProgress,
          zoomProgress: move.zoom === move.pan ? panProgress : Easing.evaluate(move.zoom, t),
          ...(move.anchor === undefined ? {} : { anchor: move.anchor }),
        }
      }
    }
    return Result.succeed(active ?? { _tag: "Hold", target: current })
  },
})

/**
 * Start on a drawing's box, a region of a picture or a fixed rectangle. Only the current
 * target and, during a move, the incoming one need to exist. Use film marks to let a move
 * run across a cut: build the same plan with each shot's local references and the same marks.
 *
 * ```ts
 * import { Camera, Video } from "corte-video"
 *
 * const Detail = Video.view({
 *   name: "Detail",
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const card = Video.ref(h.id("card"))
 *     const title = Video.ref(h.id("title"))
 *     const move = Camera.start(card.box())
 *       .to(title.box({ padding: 12 }), { end: "1 second", length: "0.6 seconds" })
 *       .to(card.box(), { last: "1 second" })
 *     return h.camera.frame(move, h.reads.time).children(
 *       h.group.id(card.id).geometry({ width: 800, height: 450 }).style({ fill: "navy" }).children(
 *         h.label.id(title.id).geometry({ align: "center" }).style({ fill: "white" }).children("Close up"),
 *       ),
 *     )
 *   },
 * })
 * ```
 *
 * @also pan and zoom, push in, ken burns
 * @category constructors
 */
export const start = (target: Scene.FrameTarget): Plan => plan(target, [])

/**
 * Fit a drawing, source region or fixed rectangle in what remains of the viewport after
 * padding, in pixels after zoom. Use `{ padding: { x: 24, bottom: 160 } }` to leave room
 * for a lower third. The region stays exact for an outline outside the camera.
 *
 * @also auto framing
 * @category constructors
 */
export const fit = (target: NonNullable<Scene.FrameTarget["fit"]>, options: { readonly padding: Scene.Padding }) =>
  ({ fit: target, padding: options.padding }) as const

/**
 * Lock the frame to a rectangle in the camera's layout, before its zoom. The subject can
 * move or change size inside it without pulling the camera along. For pixels of a source
 * image or video instead, use `Video.ref(id).region(rect)`.
 *
 * @also static shot
 * @category constructors
 */
export const fixed = (rect: Scene.Region) => ({ fixed: rect }) as const
