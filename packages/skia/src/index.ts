import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Assets from "@corte/core/Assets"
import {
  SkiaLoadError,
  SkiaNotInstalledError,
  type Canvas,
  type DrawError,
  RasterError,
  RasterFailedError,
  type RasterOperation,
  Rasterizer,
} from "@corte/core/Rasterizer"
import type * as Pixels from "@corte/core/Pixels"
import * as Scene from "@corte/core/Scene"
import type * as Drawn from "@corte/core/internal/drawn"
import * as Layout from "@corte/core/internal/layout"
import * as Native from "@corte/core/internal/native"
import * as Measure from "@corte/core/internal/measure"
import * as Svg from "@corte/core/internal/svg"

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeBinding = Schema.decodeUnknownEffect(Schema.Struct({ CpuRasterizer: NativeFunction }))
const decodeMethods = Schema.decodeUnknownEffect(
  Schema.Struct({
    rgba: NativeFunction,
    png: NativeFunction,
    addImage: NativeFunction,
    removeImage: NativeFunction,
    close: NativeFunction,
  }),
)
const decodeBytes = Schema.decodeUnknownEffect(Schema.Uint8Array)

const skiaError = (reason: RasterError["reason"]) => new RasterError({ reason })

// The addon opens once a process, through the one opener corte's native modules have: the encoder
// uses it too.
const load = Effect.fn("Skia.load")(function* () {
  const { exports, path, platform } = yield* Native.open("corte-skia").pipe(
    Effect.mapError((cause) =>
      skiaError(
        cause._tag === "NativeNotInstalledError"
          ? new SkiaNotInstalledError({ platform: cause.platform, cause: cause.cause })
          : new SkiaLoadError({ platform: cause.platform, path: cause.path, cause: cause.cause }),
      ),
    ),
  )
  const outdated = (cause: unknown) => skiaError(new SkiaLoadError({ platform, path, cause }))
  const { CpuRasterizer } = yield* decodeBinding(exports).pipe(Effect.mapError(outdated))
  const methods = yield* decodeMethods(CpuRasterizer.prototype).pipe(Effect.mapError(outdated))
  return { CpuRasterizer, methods }
})

type Binding = Effect.Success<ReturnType<typeof load>>

const failed = (operation: RasterOperation) => (cause: unknown) =>
  skiaError(new RasterFailedError({ operation, cause }))

// A background as Skia takes it, 0xRRGGBB, from any color `Scene.Color` reads.
const decodeColor = Schema.decodeUnknownEffect(Scene.Color)
const backgroundOf = (background: string | undefined): Effect.Effect<number | undefined, RasterError> =>
  background === undefined
    ? Effect.undefined
    : decodeColor(background).pipe(
        Effect.map((hex) => Number.parseInt(hex.slice(1), 16)),
        Effect.mapError(failed("draw")),
      )

// Video frames stay registered while frames that show them draw, and a few after, for frames
// drawn out of order.
const keptVideoFrames = 16
// How many sizes keep a renderer of their own, the last used.
const keptRenderers = 4

/**
 * Skia, ready for frames that use these assets. Frames of each size draw on surfaces the addon
 * keeps per thread of the libuv pool, several at once; images are decoded once, when registered.
 */
const prepare = (binding: Binding, assets: Assets.Loaded) =>
  Effect.gen(function* () {
    const { CpuRasterizer, methods } = binding
    // Text that names no family falls back to the first font; a film without text may have none.
    const [fallback] = assets.files
    const fonts = assets.files.map(({ bytes }) => bytes)
    // What Skia decodes once: each image of pixels, and each picture an SVG image embeds, which Skia
    // doesn't draw from data. An SVG image is drawn inline, naming its pictures by those hrefs.
    const decoded: Array<{ readonly href: string; readonly bytes: Uint8Array }> = []
    const shownAs = new Map<Scene.AssetId, string | Svg.Inline>()
    for (const [id, image] of assets.images) {
      if (image.type !== "image/svg+xml") {
        decoded.push({ href: `corte:image:${id}`, bytes: image.bytes })
        shownAs.set(id, `corte:image:${id}`)
        continue
      }
      image.drawing.pictures.forEach(({ bytes }, index) => decoded.push({ href: `corte:image:${id}:${index}`, bytes }))
      shownAs.set(
        id,
        Svg.inline(image, (index) => `corte:image:${id}:${index}`),
      )
    }
    const hrefs = decoded.map(({ href }) => href)
    // A renderer for each size drawn, the last few used kept: a size drawn once, as a crop is, lets
    // go of its surface and video frames once others are drawn, and one that's drawing never does.
    const renderers = new Map<
      string,
      { readonly native: unknown; readonly videos: Map<string, number>; readonly order: Array<string>; drawing: number }
    >()
    let closed = false
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true
        for (const { native } of renderers.values()) Reflect.apply(methods.close, native, [])
        renderers.clear()
      }),
    )

    const renderer = (width: number, height: number) =>
      Effect.try({
        try: () => {
          // The canvas lives as long as the scope it was prepared in.
          if (closed) throw new Error("Skia renderer is closed")
          const key = `${width}x${height}`
          const existing = renderers.get(key)
          if (existing !== undefined) {
            // The most recently used last.
            renderers.delete(key)
            renderers.set(key, existing)
            return existing
          }
          const native: unknown = Reflect.construct(CpuRasterizer, [
            width,
            height,
            fonts,
            fallback?.face.family ?? "",
            hrefs,
            decoded.map(({ bytes }) => bytes),
          ])
          const created = { native, videos: new Map<string, number>(), order: [], drawing: 0 }
          renderers.set(key, created)
          for (const [size, kept] of renderers) {
            if (renderers.size <= keptRenderers) break
            if (kept === created || kept.drawing > 0) continue
            Reflect.apply(methods.close, kept.native, [])
            renderers.delete(size)
          }
          return created
        },
        catch: failed("createSurface"),
      })

    type VideoFrame = { readonly href: string; readonly bytes: Uint8Array }

    const fetchVideos = (scene: Drawn.Frame, layers: Svg.Layers, into: Map<string, VideoFrame>) =>
      Effect.gen(function* () {
        for (const { asset, time } of Svg.videoFrames(scene, layers)) {
          const clip = assets.videos.get(asset)
          if (clip === undefined || into.has(`${asset}@${time}`)) continue
          const { index, bytes } = yield* clip
            .frameAt(time)
            .pipe(Effect.withSpan(Measure.drawing.footage, { attributes: { [Measure.name]: asset } }))
          into.set(`${asset}@${time}`, { href: `corte:video:${asset}:${index}`, bytes })
        }
      })

    // A frame whose layers are drawn.
    const drawWith = (
      scene: Drawn.Frame,
      layers: Svg.Layers,
      extraVideos: ReadonlyMap<string, VideoFrame>,
      call: (native: unknown, svg: string) => unknown,
    ) =>
      Effect.acquireUseRelease(
        // Counted as drawing while it does, so it's never let go of then.
        Effect.tap(renderer(scene.width, scene.height), (target) => Effect.sync(() => (target.drawing += 1))),
        (target) => drawOn(target, scene, layers, extraVideos, call),
        (target) => Effect.sync(() => (target.drawing -= 1)),
      )

    const drawOn = (
      target: { readonly native: unknown; readonly videos: Map<string, number>; readonly order: Array<string> },
      scene: Drawn.Frame,
      layers: Svg.Layers,
      extraVideos: ReadonlyMap<string, VideoFrame>,
      call: (native: unknown, svg: string) => unknown,
    ) =>
      Effect.gen(function* () {
        const frames = new Map<string, VideoFrame>(extraVideos)
        yield* fetchVideos(scene, layers, frames)
        const svg = yield* Svg.render({
          scene,
          fonts: assets.fonts,
          hrefs: { image: (id) => shownAs.get(id), video: (id, time) => frames.get(`${id}@${time}`)?.href },
          layers,
        }).pipe(Effect.withSpan(Measure.drawing.svg))
        const shown = [...new Set([...frames.values()].map(({ href }) => href))]
        // Register what this frame shows and count it in use until the frame is drawn.
        yield* Effect.try({
          try: () => {
            for (const { href, bytes } of frames.values()) {
              if (!target.videos.has(href)) {
                Reflect.apply(methods.addImage, target.native, [href, bytes])
                target.videos.set(href, 0)
                target.order.push(href)
              }
            }
            for (const href of shown) target.videos.set(href, (target.videos.get(href) ?? 0) + 1)
          },
          catch: failed("registerImage"),
        })
        const release = Effect.sync(() => {
          for (const href of shown) target.videos.set(href, (target.videos.get(href) ?? 1) - 1)
          // Let go of the oldest frames nothing is drawing, beyond the few kept.
          while (target.order.length > keptVideoFrames) {
            const index = target.order.findIndex((href) => (target.videos.get(href) ?? 0) === 0)
            if (index < 0) break
            const [href] = target.order.splice(index, 1)
            if (href === undefined) break
            target.videos.delete(href)
            Reflect.apply(methods.removeImage, target.native, [href])
          }
        })
        const bytes = yield* Effect.tryPromise({
          try: (): Promise<unknown> => Promise.resolve(call(target.native, svg)),
          catch: failed("draw"),
        }).pipe(Effect.withSpan(Measure.drawing.raster), Effect.ensuring(release))
        return yield* decodeBytes(bytes).pipe(Effect.mapError(failed("readPixels")))
      })

    interface NativeLayerSpec {
      readonly href: string
      readonly svg: string
      readonly width: number
      readonly height: number
      readonly columns: number
      readonly rows: number
      readonly boxLeft: number
      readonly boxTop: number
      readonly scale: number
      readonly filters: ReadonlyArray<Svg.NativeFilter>
    }

    // A layer's pixels or native filter specs go with each draw of its frame, so the worker thread
    // draws and filters them without round-tripping 8 MiB buffers through JS.
    type Call = (
      native: unknown,
      svg: string,
      pixels: ReadonlyArray<Pixels.Canvas & { readonly href: string }>,
      nativeLayers: ReadonlyArray<NativeLayerSpec>,
    ) => unknown
    const sizes = Layout.sizesOf(assets)
    // A frame laid out, with its layers and its pixels from sources drawn, as Skia draws them.
    const resolved = (frame: Scene.Frame, decodeVideos: boolean) =>
      Effect.gen(function* () {
        const scene = yield* Layout.laidOut(frame, assets.fonts, sizes)
        const registered: Array<Pixels.Canvas & { readonly href: string }> = []
        const nativeLayers: Array<NativeLayerSpec> = []
        const layerVideos = new Map<string, VideoFrame>()
        // Numbered in the frame, so the same frame is the same SVG; each draw takes its own.
        let nextLayer = 0
        const layers = yield* Svg.resolveLayers({
          scene,
          fonts: assets.fonts,
          sources: assets.sources,
          filters: assets.filters,
          draw: (inner, innerLayers) =>
            drawWith(inner, innerLayers, layerVideos, (native, svg) =>
              Reflect.apply(methods.rgba, native, [svg, undefined, registered.slice(), nativeLayers.slice()]),
            ),
          // Skia takes the pixels as they are: nothing to encode, and nothing to decode.
          register: (pixels) =>
            Effect.sync(() => {
              const href = `corte:layer:${nextLayer++}`
              registered.push({ href, width: pixels.width, height: pixels.height, rgba: pixels.rgba })
              return href
            }),
          // Layers whose filters are all built-in render and filter natively on the libuv worker thread.
          nativeLayer: (layer) =>
            Effect.gen(function* () {
              if (decodeVideos) yield* fetchVideos(layer.frame, layer.layers, layerVideos)
              const svg = yield* Svg.render({
                scene: layer.frame,
                fonts: assets.fonts,
                hrefs: {
                  image: (id) => shownAs.get(id),
                  video: decodeVideos
                    ? (id, time) => layerVideos.get(`${id}@${time}`)?.href
                    : (id, time) => `corte:video:${id}@${time}`,
                },
                layers: layer.layers,
              }).pipe(Effect.withSpan(Measure.drawing.svg))
              const href = `corte:layer:${nextLayer++}`
              nativeLayers.push({
                href,
                svg,
                width: layer.frame.width,
                height: layer.frame.height,
                columns: layer.columns,
                rows: layer.rows,
                boxLeft: layer.placement.box.left,
                boxTop: layer.placement.box.top,
                scale: layer.placement.scale,
                filters: layer.filters,
              })
              return href
            }),
        })
        return { scene, layers, registered, nativeLayers, layerVideos }
      })
    const draw = (frame: Scene.Frame, call: Call) =>
      Effect.flatMap(resolved(frame, true), ({ scene, layers, registered, nativeLayers, layerVideos }) =>
        drawWith(scene, layers, layerVideos, (native, svg) => call(native, svg, registered, nativeLayers)),
      )

    const canvas: Canvas = {
      rgba: (scene, options): Effect.Effect<Uint8Array, DrawError> =>
        Effect.flatMap(backgroundOf(options?.background), (background) =>
          draw(scene, (native, svg, pixels, nativeLayers) =>
            Reflect.apply(methods.rgba, native, [svg, background, pixels, nativeLayers]),
          ),
        ),
      png: (scene): Effect.Effect<Uint8Array, DrawError> =>
        draw(scene, (native, svg, pixels, nativeLayers) =>
          Reflect.apply(methods.png, native, [svg, pixels, nativeLayers]),
        ),
      svg: (frame): Effect.Effect<string, DrawError> =>
        Effect.flatMap(resolved(frame, false), ({ scene, layers }) =>
          Svg.render({
            scene,
            fonts: assets.fonts,
            // Pictures by the hrefs Skia knows them by; a video's frame by its time, as nothing decodes it.
            hrefs: { image: (id) => shownAs.get(id), video: (id, time) => `corte:video:${id}@${time}` },
            layers,
          }),
        ),
    }
    return canvas
  })

/**
 * Skia on the CPU as the `Rasterizer`. It decodes images once, when a composition's assets load, and
 * draws several frames at once on the libuv pool.
 *
 * @category layers
 */
export const layer: Layer.Layer<Rasterizer, RasterError, Path.Path> = Layer.effect(
  Rasterizer,
  Effect.map(load(), (binding) => Rasterizer.of({ prepare: (assets) => prepare(binding, assets) })),
)
