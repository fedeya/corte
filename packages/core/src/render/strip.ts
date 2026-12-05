import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import type * as PlatformError from "effect/PlatformError"
import * as Schema from "effect/Schema"
import { FrameError, FrameIndex, FrameOutOfRangeError, type Prepared } from "../composition.ts"
import { findScene, globalFrame } from "../internal/scenes.ts"
import * as Scene from "../scene.ts"
import type { Image } from "./assets.ts"
import * as Output from "./output.ts"
import { type DrawError, type RasterError, Rasterizer } from "./rasterizer.ts"

/**
 * A contact sheet of a prepared composition: how many evenly spaced frames, or which ones, of the
 * whole or of one scene, written to `output`.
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
}

/**
 * How many frames a sheet shows at most.
 *
 * @category contact sheets
 */
export const Samples = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 24 }))
const decodeSamples = Schema.decodeUnknownEffect(Samples)

type WriteError = DrawError | RasterError | FrameError | Schema.SchemaError | PlatformError.PlatformError

const tile = 480
const labelHeight = 32
const gutter = 8

/**
 * A labeled contact sheet of a composition's frames, drawn by the `Rasterizer`.
 *
 * @category contact sheets
 */
export const write: <E>(
  prepared: Prepared<E>,
  options: WriteOptions,
) => Effect.Effect<void, E | WriteError, FileSystem.FileSystem | Path.Path | Rasterizer> = Effect.fn("Strip.write")(
  function* <E>(prepared: Prepared<E>, { output, samples = 6, scene, frames }: WriteOptions) {
    const fs = yield* FileSystem.FileSystem
    const rasterizer = yield* Rasterizer
    const { video } = prepared
    const segment = scene === undefined ? undefined : yield* findScene(prepared, scene)
    const duration = segment?.durationInFrames ?? video.durationInFrames
    const evenCount = Math.min(yield* decodeSamples(samples), duration)
    const picked =
      frames ??
      Array.from({ length: evenCount }, (_, i) =>
        FrameIndex.make(
          evenCount === 1 ? Math.floor(duration / 2) : Math.round((i * (duration - 1)) / (evenCount - 1)),
        ),
      )
    const chosen = yield* Effect.forEach(
      picked,
      Effect.fnUntraced(function* (local) {
        const frame = yield* globalFrame(segment, local, prepared.scenes)
        if (frame >= video.durationInFrames) {
          return yield* new FrameError({
            reason: new FrameOutOfRangeError({ frame, durationInFrames: video.durationInFrames }),
          })
        }
        return frame
      }),
    )

    // Each picture keeps the video's shape inside a square tile: wide videos are wide tiles.
    const wide = video.width >= video.height
    const pictureWidth = Math.round(wide ? tile : (tile * video.width) / video.height)
    const pictureHeight = Math.round(wide ? (tile * video.height) / video.width : tile)
    const count = chosen.length
    const columns = Math.min(count, count > 12 ? 4 : 3)
    const rows = Math.ceil(count / columns)
    const viewport = {
      width: columns * (pictureWidth + gutter) + gutter,
      height: rows * (pictureHeight + labelHeight + gutter) + gutter,
    }

    const canvas = yield* rasterizer.prepare(prepared.assets)
    const tiles = yield* Effect.forEach(
      chosen,
      Effect.fnUntraced(function* (frame, i) {
        const png = yield* canvas
          .png(yield* prepared.sceneAt(frame))
          .pipe(
            Effect.catchTag(["OutOfReachError", "TextWithoutFontError"], (error) => Effect.fail(error.inFrame(frame))),
          )
        const id = Scene.AssetId.make(`frame-${frame}`)
        const x = gutter + (i % columns) * (pictureWidth + gutter)
        const y = gutter + Math.floor(i / columns) * (pictureHeight + labelHeight + gutter)
        const active =
          segment ??
          prepared.scenes.find(
            (scene) => frame >= scene.startFrame && frame < scene.startFrame + scene.durationInFrames,
          )
        const label = active === undefined ? `Frame ${frame}` : `${active.name} / ${frame - active.startFrame}`
        const node = Scene.Group({
          children: [
            Scene.Rect({ x, y, width: pictureWidth, height: pictureHeight, fill: "#000000" }),
            Scene.Image({ asset: id, x, y, width: pictureWidth, height: pictureHeight }),
            // Labelled in the film's own default font: a film with no font has frames without labels.
            ...(prepared.assets.fonts.defaultFamily === undefined
              ? []
              : [
                  Scene.Text({
                    x: x + 8,
                    y: y + pictureHeight + 22,
                    fontSize: 17,
                    fill: "#F4EFFF",
                    text: `${label}  ·  ${(frame / video.fps).toFixed(2)}s`,
                  }),
                ]),
          ],
        })
        const image: Image = { id, type: "image/png", width: video.width, height: video.height, bytes: png }
        return { image, node }
      }),
    )

    const sheet = Scene.Frame({
      ...viewport,
      root: Scene.Group({
        children: [Scene.Rect({ x: 0, y: 0, ...viewport, fill: "#161420" }), ...tiles.map(({ node }) => node)],
      }),
    })
    const montage = yield* rasterizer.prepare({
      ...prepared.assets,
      images: new Map(tiles.map(({ image }) => [image.id, image])),
      videos: new Map(),
    })
    const png = yield* montage.png(sheet)
    yield* Output.publish(output, (temporary) => fs.writeFile(temporary, png))
  },
  Effect.scoped,
)
