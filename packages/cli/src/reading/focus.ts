import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Scene from "@corte/core/Scene"
import type * as Movie from "@corte/core/Movie"

// Where each view landed on a frame, and the frame cropped round some of them: `corte frame --focus
// Hand` shows a hand up close without guessing where it moved to. An instance of a view covers what
// the nodes it starts paint, the views inside it included.

type Placed = Omit<Instance, "instance">
export type Instance = Omit<Movie.InspectedView, "name"> & { readonly view: string }
const tenth = (value: number) => Math.round(value * 10) / 10

// Keep the command's tenth-pixel precision for its reports, crops and motion samples.
export const rounded = ({ box, name, node, instance }: Movie.InspectedView): Instance => ({
  view: name,
  node,
  instance,
  box: { left: tenth(box.left), top: tenth(box.top), right: tenth(box.right), bottom: tenth(box.bottom) },
})

export const placed = (views: ReadonlyArray<Movie.InspectedView>): ReadonlyArray<Placed> =>
  views.map((entry) => {
    const { view, node, box } = rounded(entry)
    return { view, node, box }
  })

/**
 * A `--focus` that names a view the frame doesn't show: one it doesn't draw, or draws wholly off
 * the frame. What the frame shows instead.
 */
export class FocusError extends Schema.TaggedError<FocusError>("corte/cli/FocusError")("FocusError", {
  missing: Schema.Array(Schema.String),
  frame: Schema.Int,
  drawn: Schema.Array(Schema.String),
}) {
  override get message(): string {
    const missing = this.missing.map((name) => `"${name}"`).join(", ")
    const drawn = this.drawn.length === 0 ? "none" : this.drawn.join(", ")
    return `Frame ${this.frame} shows no ${missing}. The views it shows: ${drawn}`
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
  // What of each instance is on the frame: one wholly off it shows nothing to focus on.
  const shown = views.flatMap((placed) => {
    const box = {
      left: Math.max(0, placed.box.left),
      top: Math.max(0, placed.box.top),
      right: Math.min(picture.width, placed.box.right),
      bottom: Math.min(picture.height, placed.box.bottom),
    }
    return box.left < box.right && box.top < box.bottom ? [{ ...placed, box }] : []
  })
  const chosen = shown.filter(({ view }) => names.includes(view))
  const missing = names.filter((name) => !chosen.some(({ view }) => view === name))
  if (missing.length > 0) {
    return yield* new FocusError({ missing, frame, drawn: [...new Set(shown.map(({ view }) => view))] })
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
    // The frame's root laid out at the frame's size, as it is alone, then cropped and scaled.
    root: Scene.Group({
      children: [
        Scene.Group({
          at: { x: 0, y: 0 },
          width: picture.width,
          height: picture.height,
          layout: { direction: "overlap", fit: "expand" },
          transform: { matrix: [scale, 0, 0, scale, -crop.left * scale, -crop.top * scale] },
          children: [picture.root],
        }),
      ],
    }),
  })
  return { crop, scale, views: chosen, picture: drawn }
})
