import { renderAsync } from "@resvg/resvg-js"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Base64 from "effect/encoding/Base64"
import type * as Scene from "../scene.ts"
import type { Loaded } from "./assets.ts"
import { type Canvas, type DrawError, RasterError, Rasterizer } from "./rasterizer.ts"
import * as Svg from "./svg.ts"

const failed = (message: string) => (cause: unknown) => new RasterError({ backend: "resvg", message, cause })

// resvg's pixels are premultiplied by their alpha. A layer goes back into its frame as a PNG,
// whose pixels aren't, so its partly transparent edges are divided back out.
const unpremultiply = (pixels: Uint8Array): Uint8Array => {
  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3] ?? 0
    if (alpha === 0 || alpha === 255) continue
    for (let channel = index; channel < index + 3; channel++) {
      pixels[channel] = Math.min(255, Math.round(((pixels[channel] ?? 0) * 255) / alpha))
    }
  }
  return pixels
}

/** resvg over these assets: the SVG it draws for a frame, and that SVG rasterized. */
const make = (assets: Loaded) => {
  const images = new Map(
    [...assets.images].map(([id, { type, bytes }]) => [id, `data:${type};base64,${Base64.encode(bytes)}`]),
  )
  const [fallback] = assets.files
  const font = {
    fontFiles: assets.files.map(({ path }) => path),
    loadSystemFonts: false,
    ...(fallback === undefined ? {} : { defaultFontFamily: fallback.face.family }),
  }
  // A frame whose layers are drawn, with the video frames it shows embedded too.
  const write = Effect.fnUntraced(function* (scene: Scene.Frame, layers: Svg.Layers) {
    const frames = new Map<string, string>()
    for (const { asset, time } of Svg.videoFrames(scene, layers)) {
      const clip = assets.videos.get(asset)
      if (clip === undefined || frames.has(`${asset}@${time}`)) continue
      const { bytes } = yield* clip.frameAt(time)
      frames.set(`${asset}@${time}`, `data:image/jpeg;base64,${Base64.encode(bytes)}`)
    }
    return yield* Svg.render({
      scene,
      fonts: assets.fonts,
      hrefs: { image: (id) => images.get(id), video: (id, time) => frames.get(`${id}@${time}`) },
      layers,
    })
  })
  const raster = (markup: string, background?: string) =>
    Effect.tryPromise({
      try: (signal) => renderAsync(markup, background === undefined ? { font } : { font, background }, signal),
      catch: failed("Could not rasterize the SVG frame"),
    })
  const svg = (scene: Scene.Frame) =>
    Svg.resolveLayers({
      scene,
      fonts: assets.fonts,
      sources: assets.sources,
      draw: (frame, layers) =>
        write(frame, layers).pipe(
          Effect.flatMap((markup) => raster(markup)),
          Effect.flatMap((image) =>
            Effect.try({
              try: (): Uint8Array => unpremultiply(image.pixels),
              catch: failed("Could not read the rasterized pixels"),
            }),
          ),
        ),
      register: (png) => Effect.succeed(`data:image/png;base64,${Base64.encode(png)}`),
    }).pipe(Effect.flatMap((layers) => write(scene, layers)))
  return { svg, raster }
}

/**
 * The SVG resvg draws for a frame: images, the video frames it shows and its layers, drawn first,
 * embedded as data URIs. resvg decodes them on every frame, so image-heavy compositions draw
 * faster on Skia.
 */
export const svg = (assets: Loaded) => make(assets).svg

/** resvg, ready for frames that use these assets. */
export const prepare = (assets: Loaded): Canvas => {
  const { svg: toSvg, raster } = make(assets)
  const draw = (scene: Scene.Frame, background?: string) =>
    toSvg(scene).pipe(Effect.flatMap((markup) => raster(markup, background)))
  return {
    rgba: (scene, options): Effect.Effect<Uint8Array, DrawError> =>
      draw(scene, options?.background).pipe(
        Effect.flatMap((image) =>
          Effect.try({ try: (): Uint8Array => image.pixels, catch: failed("Could not read the rasterized pixels") }),
        ),
      ),
    png: (scene): Effect.Effect<Uint8Array, DrawError> =>
      draw(scene).pipe(
        Effect.flatMap((image) =>
          Effect.try({ try: (): Uint8Array => image.asPng(), catch: failed("Could not encode the frame as PNG") }),
        ),
      ),
  }
}

/** resvg as the `Rasterizer`: portable, prebuilt for every platform resvg-js supports. */
export const layer: Layer.Layer<Rasterizer> = Layer.succeed(
  Rasterizer,
  Rasterizer.of({ backend: "resvg", prepare: (assets) => Effect.sync(() => prepare(assets)) }),
)
