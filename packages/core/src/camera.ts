import * as Easing from "./easing.ts"
import { sample, type Sample } from "./internal/camera.ts"
import * as Clock from "./internal/clock.ts"
import type * as Scene from "./scene.ts"

/**
 * An immutable sequence of framings. Pass it and the current clock to `h.camera.frame(plan, now)`.
 * Each move starts from the last target. Gaps keep framing that target, including any motion of
 * the drawing itself. Use a fixed region of the recording for typing, not the growing text.
 *
 * @category models
 */
export interface Plan {
  readonly [sample]: Sample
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

interface Move extends Anchor, Curves {
  readonly target: Scene.FrameTarget
  readonly window: Clock.Read
}

const plan = (first: Scene.FrameTarget, moves: ReadonlyArray<Move>): Plan => ({
  to: (target: Scene.FrameTarget, window: Clock.Written, { easing = Easing.easeInOut, anchor }: Options = {}) => {
    const { pan, zoom } = "_tag" in easing ? { pan: easing, zoom: easing } : easing
    return plan(first, [...moves, { target, window: Clock.read(window), pan, zoom, anchor }])
  },
  [sample]: (now) => {
    let previous: number | undefined
    let current = first
    let active: Scene.Framing | undefined
    for (const [i, move] of moves.entries()) {
      const place = Clock.place(now, move.window)
      // Both ends count BACK from the same instant, in whole flicks.
      if (previous !== undefined && place.opened > previous) {
        return `Camera moves ${i} and ${i + 1} overlap or are out of order: end move ${i} before starting move ${i + 1}`
      }
      previous = place.closed
      if (place.opened < 0) continue
      if (place.closed >= 0) current = move.target
      else if (place.opened > 0) {
        const t = Clock.through(place)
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
    return active ?? { _tag: "Hold", target: current }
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
 * @category constructors
 */
export const start = (target: Scene.FrameTarget): Plan => plan(target, [])

/**
 * Fit a drawing, source region or fixed rectangle in what remains of the viewport after
 * padding, in pixels after zoom. Use `{ padding: { x: 24, bottom: 160 } }` to leave room
 * for a lower third. The region stays exact for an outline outside the camera.
 *
 * @category constructors
 */
export const fit = (target: NonNullable<Scene.FrameTarget["fit"]>, options: { readonly padding: Scene.Padding }) =>
  ({ fit: target, padding: options.padding }) as const

/**
 * Lock the frame to a rectangle in the camera's layout, before its zoom. The subject can
 * move or change size inside it without pulling the camera along. For pixels of a source
 * image or video instead, use `Video.ref(id).region(rect)`.
 *
 * @category constructors
 */
export const fixed = (rect: Scene.Region) => ({ fixed: rect }) as const
