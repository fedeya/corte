import { Effect, Layer } from "effect"
import { Composition, Movie, Scene } from "corte-video"
import { make, Rasterizer } from "corte-video/Rasterizer"

/** A film's format and length, as numbers. */
type Video = Parameters<typeof Composition.make>[0]["video"]

/**
 * A film whose frames are pixels given by number, and the rasterizer that draws it: each frame's
 * scene says only which frame it is, with a mark that wide, and the rasterizer gives
 * the pixels made for that frame, straight RGBA. For tests of what a render does with frames,
 * whatever draws them.
 */
export const pixelFilm = <E = never>(video: Video, frame: (index: number) => Effect.Effect<Uint8Array, E>) => {
  const given = new Map<number, Uint8Array>()
  const composition = Composition.make({
    video,
    prepare: () =>
      Effect.succeed((index: Composition.FrameIndex) =>
        Effect.map(frame(index), (rgba) => {
          given.set(index, rgba)
          return Scene.Frame({
            width: video.width,
            height: video.height,
            root: Scene.Group({ children: [Scene.Rect({ width: index + 1, height: 1, radius: 0, fill: "#FFFFFF" })] }),
          })
        }),
      ),
  })
  const rasterizer = Layer.effect(
    Rasterizer,
    make(() =>
      Effect.succeed({
        rgba: ({ root }) =>
          Effect.sync(() => {
            const [mark] = root.children
            const wide = mark?._tag === "Rect" ? mark.width : undefined
            return (typeof wide === "number" ? given.get(wide - 1) : undefined) ?? new Uint8Array()
          }),
        png: () => Effect.die("this rasterizer draws pixels only"),
      }),
    ),
  )
  return { composition, rasterizer }
}

/** Renders a movie of the pixels `frames` gives for each frame, with `Movie.render`. */
export const renderPixels = <E = never>({
  video,
  frames,
  ...options
}: Movie.RenderOptions & {
  readonly video: Video
  readonly frames: (index: number) => Effect.Effect<Uint8Array, E>
}) => {
  const { composition, rasterizer } = pixelFilm(video, frames)
  return Effect.flatMap(Composition.prepare(composition, undefined), (prepared) =>
    Movie.render(prepared, options).pipe(Effect.provide(rasterizer)),
  )
}
