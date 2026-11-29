import { renderAsync } from "@resvg/resvg-js"
import { Effect, Layer } from "effect"
import { Base64 } from "effect/encoding"
import type * as Scene from "../scene.ts"
import type { Loaded } from "./assets.ts"
import { type Canvas, type DrawError, RasterError, Rasterizer } from "./rasterizer.ts"
import * as Svg from "./svg.ts"

const failed = (message: string) => (cause: unknown) => new RasterError({ backend: "resvg", message, cause })

/**
 * The SVG resvg draws for a frame: images and the video frames it shows embedded as data URIs.
 * resvg decodes them on every frame, so image-heavy compositions draw faster on Skia.
 */
export const svg = (assets: Loaded) => {
  const images = new Map([...assets.images].map(([id, { type, bytes }]) => [id, `data:${type};base64,${Base64.encode(bytes)}`]))
  return Effect.fnUntraced(function* (scene: Scene.Frame) {
    const frames = new Map<string, string>()
    for (const { asset, time } of Svg.videoFrames(scene)) {
      const clip = assets.videos.get(asset)
      if (clip === undefined || frames.has(`${asset}@${time}`)) continue
      const { bytes } = yield* clip.frameAt(time)
      frames.set(`${asset}@${time}`, `data:image/jpeg;base64,${Base64.encode(bytes)}`)
    }
    return yield* Svg.render({
      scene,
      fonts: assets.fonts,
      hrefs: { image: (id) => images.get(id), video: (id, time) => frames.get(`${id}@${time}`) },
    })
  })
}

/** resvg, ready for frames that use these assets. */
export const prepare = (assets: Loaded): Canvas => {
  const toSvg = svg(assets)
  const [fallback] = assets.files
  const font = {
    fontFiles: assets.files.map(({ path }) => path),
    loadSystemFonts: false,
    ...(fallback === undefined ? {} : { defaultFontFamily: fallback.face.family }),
  }
  const draw = (scene: Scene.Frame, background?: string) => toSvg(scene).pipe(
    Effect.flatMap((markup) => Effect.tryPromise({
      try: (signal) => renderAsync(markup, background === undefined ? { font } : { font, background }, signal),
      catch: failed("Could not rasterize the SVG frame"),
    })),
  )
  return {
    rgba: (scene, options): Effect.Effect<Uint8Array, DrawError> => draw(scene, options?.background).pipe(
      Effect.flatMap((image) => Effect.try({ try: (): Uint8Array => image.pixels, catch: failed("Could not read the rasterized pixels") })),
    ),
    png: (scene): Effect.Effect<Uint8Array, DrawError> => draw(scene).pipe(
      Effect.flatMap((image) => Effect.try({ try: (): Uint8Array => image.asPng(), catch: failed("Could not encode the frame as PNG") })),
    ),
  }
}

/** resvg as the `Rasterizer`: portable, prebuilt for every platform resvg-js supports. */
export const layer: Layer.Layer<Rasterizer> = Layer.succeed(Rasterizer, Rasterizer.of({
  backend: "resvg",
  prepare: (assets) => Effect.sync(() => prepare(assets)),
}))
