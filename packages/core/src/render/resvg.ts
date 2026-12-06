import { renderAsync } from "@resvg/resvg-js"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Base64 from "effect/encoding/Base64"
import * as Measure from "../internal/measure.ts"
import * as Png from "../internal/png.ts"
import type * as Scene from "../scene.ts"
import type { Loaded } from "./assets.ts"
import type * as Drawn from "./drawn.ts"
import * as Layout from "./layout.ts"
import {
  type Canvas,
  type DrawError,
  RasterError,
  RasterFailedError,
  type RasterOperation,
  Rasterizer,
} from "./rasterizer.ts"
import * as Svg from "./svg.ts"

const failed = (operation: RasterOperation) => (cause: unknown) =>
  new RasterError({ backend: "resvg", reason: new RasterFailedError({ operation, cause }) })

// resvg's pixels are premultiplied by their alpha. A layer's pixels are straight, as a PNG's are,
// and so are a canvas's, as Skia reads them: partly transparent edges are divided back out.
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
  // A picture as data; an SVG image drawn inline, the pictures it embeds as data too.
  const dataOf = ({ type, bytes }: { readonly type: string; readonly bytes: Uint8Array }) =>
    `data:${type};base64,${Base64.encode(bytes)}`
  const images = new Map<Scene.AssetId, string | Svg.Inline>()
  for (const [id, image] of assets.images) {
    images.set(
      id,
      image.type === "image/svg+xml"
        ? Svg.inline(image, (index) => {
            const picture = image.drawing.pictures[index]
            return picture === undefined ? "" : dataOf(picture)
          })
        : dataOf(image),
    )
  }
  const [fallback] = assets.files
  const font = {
    fontFiles: assets.files.map(({ path }) => path),
    loadSystemFonts: false,
    ...(fallback === undefined ? {} : { defaultFontFamily: fallback.face.family }),
  }
  // A frame whose layers are drawn, with the video frames it shows embedded too.
  const write = Effect.fnUntraced(function* (scene: Drawn.Frame, layers: Svg.Layers) {
    const frames = new Map<string, string>()
    for (const { asset, time } of Svg.videoFrames(scene, layers)) {
      const clip = assets.videos.get(asset)
      if (clip === undefined || frames.has(`${asset}@${time}`)) continue
      const { bytes, type } = yield* clip
        .frameAt(time)
        .pipe(Effect.withSpan(Measure.drawing.footage, { attributes: { [Measure.name]: asset } }))
      frames.set(`${asset}@${time}`, `data:${type};base64,${Base64.encode(bytes)}`)
    }
    return yield* Svg.render({
      scene,
      fonts: assets.fonts,
      hrefs: { image: (id) => images.get(id), video: (id, time) => frames.get(`${id}@${time}`) },
      layers,
      backend: "resvg",
    }).pipe(Effect.withSpan(Measure.drawing.svg))
  })
  const raster = (markup: string, background?: string) =>
    Effect.tryPromise({
      try: (signal) => renderAsync(markup, background === undefined ? { font } : { font, background }, signal),
      catch: failed("rasterize"),
    }).pipe(Effect.withSpan(Measure.drawing.raster))
  const sizes = Layout.sizesOf(assets)
  const drawn = (laid: Drawn.Frame) =>
    Svg.resolveLayers({
      scene: laid,
      fonts: assets.fonts,
      sources: assets.sources,
      filters: assets.filters,
      draw: (frame, layers) =>
        write(frame, layers).pipe(
          Effect.flatMap((markup) => raster(markup)),
          Effect.flatMap((image) =>
            Effect.try({ try: (): Uint8Array => unpremultiply(image.pixels), catch: failed("readPixels") }),
          ),
        ),
      // resvg reads pictures only from the SVG: the pixels go in as a PNG, written as data.
      register: (pixels) => Effect.sync(() => `data:image/png;base64,${Base64.encode(Png.encode(pixels))}`),
    }).pipe(Effect.flatMap((layers) => write(laid, layers)))
  const svg = (scene: Scene.Frame) => Layout.laidOut(scene, assets.fonts, sizes).pipe(Effect.flatMap(drawn))
  return { svg, raster }
}

/**
 * The SVG resvg draws for a frame: images, the video frames it shows and its layers, drawn first,
 * embedded as data URIs. resvg decodes them on every frame, so image-heavy compositions draw
 * faster on Skia.
 *
 * @category rendering
 */
export const svg = (assets: Loaded) => make(assets).svg

/**
 * resvg, ready for frames that use these assets.
 *
 * @category rendering
 */
export const prepare = (assets: Loaded): Canvas => {
  const { svg: toSvg, raster } = make(assets)
  const draw = (scene: Scene.Frame, background?: string) =>
    toSvg(scene).pipe(Effect.flatMap((markup) => raster(markup, background)))
  return {
    rgba: (scene, options): Effect.Effect<Uint8Array, DrawError> =>
      draw(scene, options?.background).pipe(
        Effect.flatMap((image) =>
          Effect.try({
            // Over a background every pixel is opaque, and there's nothing to divide out.
            try: (): Uint8Array => (options?.background === undefined ? unpremultiply(image.pixels) : image.pixels),
            catch: failed("readPixels"),
          }),
        ),
      ),
    png: (scene): Effect.Effect<Uint8Array, DrawError> =>
      draw(scene).pipe(
        Effect.flatMap((image) => Effect.try({ try: (): Uint8Array => image.asPng(), catch: failed("encodePng") })),
      ),
  }
}

/**
 * resvg as the `Rasterizer`: portable, prebuilt for every platform resvg-js supports.
 *
 * @category layers
 */
export const layer: Layer.Layer<Rasterizer> = Layer.succeed(
  Rasterizer,
  Rasterizer.of({ backend: "resvg", prepare: (assets) => Effect.sync(() => prepare(assets)) }),
)
