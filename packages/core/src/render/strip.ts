import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import type * as PlatformError from "effect/PlatformError"
import * as Schema from "effect/Schema"
import { FrameError, FrameIndex, FrameOutOfRangeError, type Prepared } from "../composition.ts"
import { findScene, globalFrame } from "../internal/scenes.ts"
import * as Scene from "../scene.ts"
import type { Image, Loaded } from "./assets.ts"
import * as Output from "./output.ts"
import { type DrawError, type RasterError, Rasterizer } from "./rasterizer.ts"
import * as Still from "./still.ts"

/**
 * A contact sheet of a prepared composition: how many evenly spaced frames, or which ones, of the
 * whole or of one scene, written to `output` in the format its extension names: `.png`, `.jpg` or
 * `.webp`.
 *
 * @category contact sheets
 */
export interface WriteOptions {
  readonly output: string
  /** How many evenly spaced frames to show. Six by default. */
  readonly samples?: number | undefined
  /** A scene to sample instead of the whole composition, by name; `frames` are then local to it. */
  readonly scene?: string | undefined
  /** Frames to show instead of `samples` evenly spaced ones. */
  readonly frames?: ReadonlyArray<FrameIndex> | undefined
  /** A JPEG's or a WebP's quality, from 1 to 100. */
  readonly quality?: number | undefined
}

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
 * A labeled contact sheet of a composition's frames, drawn by the `Rasterizer`. It returns the
 * sheet as written.
 *
 * @category contact sheets
 */
export const write: <E>(
  prepared: Prepared<E>,
  options: WriteOptions,
) => Effect.Effect<Sheet, E | WriteError, FileSystem.FileSystem | Path.Path | Rasterizer> = Effect.fn("Strip.write")(
  function* <E>(prepared: Prepared<E>, { output, samples = 6, scene, frames, quality }: WriteOptions) {
    const rasterizer = yield* Rasterizer
    const { video } = prepared
    const segment = scene === undefined ? undefined : yield* findScene(prepared, scene)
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
        const png = yield* canvas
          .png(yield* prepared.sceneAt(frame))
          .pipe(
            Effect.catchTag(["TextWithoutFontError", "FrameLayoutError"], (error) => Effect.fail(error.inFrame(frame))),
          )
        const active =
          segment ??
          prepared.scenes.find(
            (scene) => frame >= scene.startFrame && frame < scene.startFrame + scene.durationInFrames,
          )
        const label = active === undefined ? `Frame ${frame}` : `${active.name} / ${frame - active.startFrame}`
        const picture: Picture = {
          png,
          width: video.width,
          height: video.height,
          label: `${label}  ·  ${(frame / video.fps).toFixed(2)}s`,
        }
        return picture
      }),
    )
    return yield* lay(pictures, { output, quality, assets: prepared.assets })
  },
  Effect.scoped,
)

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
 * Lays pictures out as a labeled contact sheet and writes it to `output`, in the format its
 * extension names: a composition's frames, as `write` draws them, or a rendered file's. Each keeps
 * the first picture's shape. The labels are set in the default font of `assets`; without one, the
 * pictures go unlabeled.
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
  const shape = pictures[0] ?? { width: 16, height: 9 }
  // Each picture keeps the video's shape inside a square tile: wide videos are wide tiles.
  const wide = shape.width >= shape.height
  const pictureWidth = Math.round(wide ? tile : (tile * shape.width) / shape.height)
  const pictureHeight = Math.round(wide ? (tile * shape.height) / shape.width : tile)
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
    const node = Scene.Group({
      children: [
        Scene.Rect({ at: { x, y }, width: pictureWidth, height: pictureHeight, fill: "#000000" }),
        Scene.Image({ asset: id, at: { x, y }, width: pictureWidth, height: pictureHeight }),
        ...(assets.fonts.defaultFamily === undefined
          ? []
          : [
              Scene.Text({
                at: { x: x + 8, y: y + pictureHeight + 22 },
                anchor: { y: "baseline" },
                fontSize: 17,
                fill: "#F4EFFF",
                text: label,
              }),
            ]),
      ],
    })
    const image: Image = { id, type: "image/png", width, height, bytes: png }
    return { image, node }
  })

  const sheet = Scene.Frame({
    ...viewport,
    root: Scene.Group({ fill: "#161420", children: tiles.map(({ node }) => node) }),
  })
  const montage = yield* rasterizer.prepare({
    ...assets,
    images: new Map(tiles.map(({ image }) => [image.id, image])),
    videos: new Map(),
  })
  const drawn = yield* Still.draw(montage, sheet, Still.formatOf(output) ?? "png", quality)
  yield* Output.publish(output, (temporary) => fs.writeFile(temporary, drawn.bytes))
  return drawn
}, Effect.scoped)
