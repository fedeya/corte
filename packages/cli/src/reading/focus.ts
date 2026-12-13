import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Option from "effect/Option"
import * as Scene from "@corte/core/Scene"
import type * as Movie from "@corte/core/Movie"
import * as Region from "./region.ts"

// Where each view landed on a frame, and the frame cropped round some of them: `corte frame --focus
// Hand` shows a hand up close without guessing where it moved to. An instance of a view covers what
// the nodes it starts paint, the views inside it included. A part of the frame no view holds, inside a
// shader, a Space world or a drawing function, is cropped by its place: `--region 560x420+0+340`.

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

/**
 * What a crop is made round: views by name, `--focus Hand,Hose`, wherever they are on each frame, or
 * a region that stays put, `--region 560x420+0+340`. Two flags, so a value is never guessed at: a
 * view may be named anything, `3DScene` included.
 */
export type Focus =
  | { readonly _tag: "Views"; readonly names: ReadonlyArray<string> }
  | { readonly _tag: "Region"; readonly region: Region.Region }

/** `--focus` and `--region` given together: one crop is made round one of them. */
export class FocusAndRegionError extends Schema.TaggedError<FocusAndRegionError>("corte/cli/FocusAndRegionError")(
  "FocusAndRegionError",
  { views: Schema.Array(Schema.String), region: Schema.String },
) {
  override get message(): string {
    return `--focus ${this.views.join(",")} and --region ${this.region} each say what to crop round: give one of them`
  }
}

/** What the flags ask a crop round, if anything. */
export const asked = (
  views: Option.Option<ReadonlyArray<string>>,
  region: Option.Option<Region.Region>,
): Effect.Effect<Focus | undefined, FocusAndRegionError> => {
  if (Option.isSome(views) && Option.isSome(region)) {
    return Effect.fail(new FocusAndRegionError({ views: views.value, region: Region.print(region.value) }))
  }
  if (Option.isSome(views)) return Effect.succeed({ _tag: "Views", names: views.value })
  if (Option.isSome(region)) return Effect.succeed({ _tag: "Region", region: region.value })
  return Effect.undefined
}

/** A `--region` with nothing of the frame in it. What the frame spans. */
export class RegionError extends Schema.TaggedError<RegionError>("corte/cli/RegionError")("RegionError", {
  region: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
}) {
  override get message(): string {
    return `The region ${this.region} is off the ${this.width}×${this.height} frame: its pixels run from x 0 to ${this.width} and y 0 to ${this.height}`
  }
}

/** The longest side a crop is drawn at, at least: one too small to judge is scaled up, at most 8×. */
const legible = 480

/** A frame cropped: the crop in the frame's pixels, how many times larger it's drawn, and the frame to draw. */
export interface Focused {
  readonly crop: Region.Region
  readonly scale: number
  readonly picture: Scene.Frame
}

/** The frame cropped to what `asked` names, scaled up when small. */
export const focus = (
  picture: Scene.Frame,
  views: ReadonlyArray<Placed>,
  asked: Focus,
  frame: number,
): Effect.Effect<Focused, FocusError | RegionError> =>
  asked._tag === "Views" ? round(picture, views, asked.names, frame) : region(picture, asked.region)

/**
 * What of `region` a frame of `size` has, out to whole pixels: none of it fails, saying where the
 * frame's pixels run.
 */
export const clamped = (region: Region.Region, size: { readonly width: number; readonly height: number }) => {
  const crop = {
    left: Math.max(0, Math.floor(region.left)),
    top: Math.max(0, Math.floor(region.top)),
    right: Math.min(size.width, Math.ceil(region.right)),
    bottom: Math.min(size.height, Math.ceil(region.bottom)),
  }
  return crop.left < crop.right && crop.top < crop.bottom
    ? Effect.succeed(crop)
    : Effect.fail(new RegionError({ region: Region.print(region), width: size.width, height: size.height }))
}

/** The frame cropped to `region`, scaled up when small. */
export const region = (picture: Scene.Frame, region: Region.Region): Effect.Effect<Focused, RegionError> =>
  Effect.map(clamped(region, picture), (crop) => cropped(picture, crop))

// The frame cropped round every instance of the views named, with a margin.
const round = Effect.fnUntraced(function* (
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
  return cropped(picture, crop)
})

/** How many times a crop of `size` is drawn larger, to be judged: one already large enough, once. */
export const scaleOf = ({ width, height }: { readonly width: number; readonly height: number }) =>
  Math.min(8, Math.max(1, Math.ceil(legible / Math.max(width, height))))

/** The largest a crop of a frame of `size` is drawn at, scaled up: for a canvas to hold any. */
export const drawnAtMost = ({ width, height }: { readonly width: number; readonly height: number }) => ({
  // A side under `legible` grows by whole times to under twice it; a longer one isn't scaled.
  width: Math.max(width, 2 * legible),
  height: Math.max(height, 2 * legible),
})

const cropped = (picture: Scene.Frame, crop: Region.Region): Focused => {
  const width = Math.max(1, crop.right - crop.left)
  const height = Math.max(1, crop.bottom - crop.top)
  const scale = scaleOf({ width, height })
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
  return { crop, scale, picture: drawn }
}
