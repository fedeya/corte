import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Scene from "@corte/core/Scene"
import type * as Svg from "@corte/core/internal/svg"

// Where each view landed on a frame, and the frame cropped round some of them: `corte frame --focus
// Hand` shows a hand up close without guessing where it moved to. An instance of a view is the node
// its view drew as its root: its box covers all the view drew, the views inside it included.

/** A box in the frame's pixels. */
export interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** One instance of a view on a frame: its view's name, the node its root is, and what it covers. */
export interface Placed {
  readonly view: string
  readonly node: string
  readonly box: Box
}

const tenth = (value: number) => Math.round(value * 10) / 10

/** The views drawn on a frame, each instance in the order the frame draws them, with its box. */
export const placed = (layout: ReadonlyArray<Svg.Laid>): ReadonlyArray<Placed> =>
  layout.flatMap(({ node, view, box, texture }) =>
    view === undefined || view.node !== node || box === undefined || texture !== undefined
      ? []
      : [
          {
            view: view.name,
            node,
            box: { left: tenth(box.left), top: tenth(box.top), right: tenth(box.right), bottom: tenth(box.bottom) },
          },
        ],
  )

/**
 * A `--focus` that names a view the frame doesn't draw, or one drawn where it covers nothing: what
 * the frame draws instead.
 */
export class FocusError extends Schema.TaggedError<FocusError>("corte/cli/FocusError")("FocusError", {
  missing: Schema.Array(Schema.String),
  frame: Schema.Int,
  drawn: Schema.Array(Schema.String),
}) {
  override get message(): string {
    const missing = this.missing.map((name) => `"${name}"`).join(", ")
    const drawn = this.drawn.length === 0 ? "none" : this.drawn.join(", ")
    return `Frame ${this.frame} draws no ${missing} with anything to see. The views it draws: ${drawn}`
  }
}

/** The longest side a crop is drawn at, at least: one too small to judge is scaled up, at most 8×. */
const legible = 480

/**
 * The frame cropped round every instance of the views named, with a margin, scaled up when small:
 * the crop in the frame's pixels, the scale, and the frame to draw.
 */
export const focus = Effect.fnUntraced(function* (
  picture: Scene.Frame,
  views: ReadonlyArray<Placed>,
  names: ReadonlyArray<string>,
  frame: number,
) {
  const chosen = views.filter(({ view }) => names.includes(view))
  const missing = names.filter((name) => !chosen.some(({ view }) => view === name))
  if (missing.length > 0) {
    return yield* new FocusError({ missing, frame, drawn: [...new Set(views.map(({ view }) => view))] })
  }
  const around = {
    left: Math.min(...chosen.map(({ box }) => box.left)),
    top: Math.min(...chosen.map(({ box }) => box.top)),
    right: Math.max(...chosen.map(({ box }) => box.right)),
    bottom: Math.max(...chosen.map(({ box }) => box.bottom)),
  }
  const margin = Math.max(8, 0.125 * Math.max(around.right - around.left, around.bottom - around.top))
  const crop = {
    left: Math.max(0, Math.floor(around.left - margin)),
    top: Math.max(0, Math.floor(around.top - margin)),
    right: Math.min(picture.width, Math.ceil(around.right + margin)),
    bottom: Math.min(picture.height, Math.ceil(around.bottom + margin)),
  }
  const width = Math.max(1, crop.right - crop.left)
  const height = Math.max(1, crop.bottom - crop.top)
  const scale = Math.min(8, Math.max(1, Math.ceil(legible / Math.max(width, height))))
  const drawn = Scene.Frame({
    width: width * scale,
    height: height * scale,
    root: Scene.Group({
      transform: { matrix: [scale, 0, 0, scale, -crop.left * scale, -crop.top * scale] },
      children: [picture.root],
    }),
  })
  return { crop, scale, views: chosen, picture: drawn }
})
