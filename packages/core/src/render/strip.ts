import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import type * as PlatformError from "effect/PlatformError"
import * as Schema from "effect/Schema"
import { FrameError, FrameIndex, FrameOutOfRangeError, type Prepared } from "../film/value.ts"
import { findShot, globalFrame, shotAt } from "../film/shots.ts"
import * as Scene from "../scene.ts"
import type { Image, Loaded } from "../assets/assets.ts"
import * as Output from "./output.ts"
import { type DrawError, type RasterError, Rasterizer } from "./rasterizer.ts"
import * as Still from "./still.ts"

/**
 * A contact sheet of a prepared film: how many evenly spaced frames, or which ones, of the
 * whole or of one shot, written to `output` in the format its extension names: `.png`, `.jpg` or
 * `.webp`.
 *
 * @category contact sheets
 */
export interface WriteOptions {
  readonly output: string
  /** How many evenly spaced frames to show. Six by default. */
  readonly samples?: number | undefined
  /** A shot to sample instead of the whole film, by its key; `frames` are then local to it. */
  readonly shot?: string | undefined
  /** Frames to show instead of `samples` evenly spaced ones. */
  readonly frames?: ReadonlyArray<FrameIndex> | undefined
  /** A JPEG's or a WebP's quality, from 1 to 100. */
  readonly quality?: number | undefined
}

/**
 * What a sheet draws for each frame chosen, in place of the frame as the film builds it: a part of
 * it up close, say.
 *
 * @category contact sheets
 */
export type Picturing<E2> = (frame: FrameIndex) => Effect.Effect<Scene.Frame, E2>

/**
 * How many frames a sheet shows at most.
 *
 * @category contact sheets
 */
export const Samples = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 24 }))
const decodeSamples = Schema.decodeUnknownEffect(Samples)

type WriteError =
  | DrawError
  | RasterError
  | FrameError
  | Still.StillError
  | Schema.SchemaError
  | PlatformError.PlatformError
/** The sheet as written: its bytes, and a PNG of it. */
type Sheet = Still.Drawn

/**
 * `samples` frames evenly over `duration` frames, the first and the last among them: the middle one
 * alone, for one. No more than there are frames.
 *
 * @category contact sheets
 */
export const spread = (samples: number, duration: number): ReadonlyArray<FrameIndex> => {
  const count = Math.min(samples, duration)
  return Array.from({ length: count }, (_, i) =>
    FrameIndex.make(count === 1 ? Math.floor(duration / 2) : Math.round((i * (duration - 1)) / (count - 1))),
  )
}

/** The longest side of a picture on a sheet, in pixels. */
export const tile = 480
const labelHeight = 32
const gutter = 8

/**
 * A labeled contact sheet of a film's frames, drawn by the `Rasterizer`. It returns the
 * sheet as written.
 *
 * @category contact sheets
 */
export const write: <E, E2 = never>(
  prepared: Prepared<E>,
  options: WriteOptions,
  picturing?: Picturing<E2>,
) => Effect.Effect<Sheet, E | E2 | WriteError, FileSystem.FileSystem | Path.Path | Rasterizer> = Effect.fn(
  "Strip.write",
)(function* <E, E2 = never>(
  prepared: Prepared<E>,
  { output, samples = 6, shot, frames, quality }: WriteOptions,
  picturing?: Picturing<E2>,
) {
  const rasterizer = yield* Rasterizer
  const { video } = prepared
  const segment = shot === undefined ? undefined : yield* findShot(prepared, shot)
  const duration = segment?.durationInFrames ?? video.durationInFrames
  const picked = frames ?? spread(yield* decodeSamples(samples), duration)
  const chosen = yield* Effect.forEach(
    picked,
    Effect.fnUntraced(function* (local) {
      const frame = yield* globalFrame(segment, local)
      if (frame >= video.durationInFrames) {
        return yield* new FrameError({
          reason: new FrameOutOfRangeError({ frame, durationInFrames: video.durationInFrames }),
        })
      }
      return frame
    }),
  )

  const canvas = yield* rasterizer.prepare(prepared.assets)
  const pictures = yield* Effect.forEach(
    chosen,
    Effect.fnUntraced(function* (frame) {
      const shown = yield* (picturing ?? prepared.sceneAt)(frame)
      const png = yield* canvas
        .png(shown)
        .pipe(
          Effect.catchTag(["TextWithoutFontError", "FrameLayoutError"], (error) => Effect.fail(error.inFrame(frame))),
        )
      const active = segment ?? shotAt(prepared.shots, frame)
      const label = active === undefined ? `Frame ${frame}` : `${active.key} / ${frame - active.startFrame}`
      const picture: Picture = {
        png,
        width: shown.width,
        height: shown.height,
        label: `${label}  ·  ${(frame / video.fps).toFixed(2)}s`,
      }
      return picture
    }),
  )
  return yield* lay(pictures, { output, quality, assets: prepared.assets })
}, Effect.scoped)

/**
 * A picture a contact sheet lays out: a PNG, and the line under it.
 *
 * @category contact sheets
 */
export interface Picture {
  readonly png: Uint8Array
  readonly width: number
  readonly height: number
  readonly label: string
}

/**
 * A contact sheet as `sheetOf` lays it out: the frame to draw, and the pictures its images show.
 *
 * @category contact sheets
 */
export interface ContactSheet {
  readonly frame: Scene.Frame
  readonly images: ReadonlyArray<Image>
}

/** The narrowest a tile is, either way: room for its label under it, and for a thin crop to show. */
const narrowest = 160

/**
 * Lays pictures out as a contact sheet: a frame to draw, and the pictures it shows, by the ids its
 * images name. Tiles take the first picture's shape, no side under 160 pixels, and each picture
 * keeps its own shape inside its tile, at least a pixel either way. With `labelled`, each tile has
 * its label under it, set in the default font.
 *
 * @category contact sheets
 */
export const sheetOf = (pictures: ReadonlyArray<Picture>, labelled: boolean): ContactSheet => {
  const shape = pictures[0] ?? { width: 16, height: 9 }
  // Each picture keeps the video's shape inside a square tile: wide videos are wide tiles.
  const wide = shape.width >= shape.height
  const pictureWidth = Math.max(narrowest, Math.round(wide ? tile : (tile * shape.width) / shape.height))
  const pictureHeight = Math.max(narrowest, Math.round(wide ? (tile * shape.height) / shape.width : tile))
  const count = Math.max(1, pictures.length)
  const columns = Math.min(count, count > 12 ? 4 : 3)
  const rows = Math.ceil(count / columns)
  const viewport = {
    width: columns * (pictureWidth + gutter) + gutter,
    height: rows * (pictureHeight + labelHeight + gutter) + gutter,
  }
  const tiles = pictures.map(({ png, width, height, label }, i) => {
    const id = Scene.AssetId.make(`picture-${i}`)
    const x = gutter + (i % columns) * (pictureWidth + gutter)
    const y = gutter + Math.floor(i / columns) * (pictureHeight + labelHeight + gutter)
    // A crop that follows a view across frames changes shape: it's fitted in its tile, not stretched.
    const fit = Math.min(pictureWidth / width, pictureHeight / height)
    const shownWidth = Math.max(1, Math.round(width * fit))
    const shownHeight = Math.max(1, Math.round(height * fit))
    const node = Scene.Group({
      children: [
        Scene.Rect({ at: { x, y }, width: pictureWidth, height: pictureHeight, fill: "#000000" }),
        Scene.Image({
          asset: id,
          at: {
            x: x + Math.floor((pictureWidth - shownWidth) / 2),
            y: y + Math.floor((pictureHeight - shownHeight) / 2),
          },
          width: shownWidth,
          height: shownHeight,
        }),
        ...(labelled
          ? [
              Scene.Text({
                at: { x: x + 8, y: y + pictureHeight + 22 },
                anchor: { y: "baseline" },
                fontSize: 17,
                fill: "#F4EFFF",
                text: label,
              }),
            ]
          : []),
      ],
    })
    const image: Image = { id, type: "image/png", width, height, bytes: png }
    return { image, node }
  })
  return {
    frame: Scene.Frame({
      ...viewport,
      root: Scene.Group({ fill: "#161420", children: tiles.map(({ node }) => node) }),
    }),
    images: tiles.map(({ image }) => image),
  }
}

/**
 * Lays pictures out as a labeled contact sheet, as `sheetOf` does, and writes it to `output`, in
 * the format its extension names: a film's frames, as `write` draws them, or a rendered file's. The
 * labels are set in the default font of `assets`; without one, the pictures go unlabeled.
 *
 * @category contact sheets
 */
export const lay: (
  pictures: ReadonlyArray<Picture>,
  options: { readonly output: string; readonly quality?: number | undefined; readonly assets: Loaded },
) => Effect.Effect<
  Sheet,
  DrawError | RasterError | Still.StillError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | Rasterizer
> = Effect.fn("Strip.lay")(function* (pictures, { output, quality, assets }) {
  const fs = yield* FileSystem.FileSystem
  const rasterizer = yield* Rasterizer
  const sheet = sheetOf(pictures, assets.fonts.defaultFamily !== undefined)
  const montage = yield* rasterizer.prepare({
    ...assets,
    images: new Map(sheet.images.map((image) => [image.id, image])),
    videos: new Map(),
  })
  const drawn = yield* Still.draw(montage, sheet.frame, Still.formatOf(output) ?? "png", quality)
  yield* Output.publish(output, (temporary) => fs.writeFile(temporary, drawn.bytes))
  return drawn
}, Effect.scoped)
