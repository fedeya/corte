import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Assets from "@corte/core/Assets"
import {
  BackendLoadError,
  BackendNotInstalledError,
  type Canvas,
  type DrawError,
  RasterError,
  RasterFailedError,
  type RasterOperation,
  Rasterizer,
} from "@corte/core/Rasterizer"
import type * as Pixels from "@corte/core/Pixels"
import type * as Scene from "@corte/core/Scene"
import { nativePlatform } from "@corte/core/internal/native"
import * as Svg from "@corte/core/internal/svg"

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeBinding = Schema.decodeUnknownEffect(Schema.Struct({ CpuRasterizer: NativeFunction }))
const decodeMethods = Schema.decodeUnknownEffect(
  Schema.Struct({
    rgba: NativeFunction,
    png: NativeFunction,
    addImage: NativeFunction,
    addPixels: NativeFunction,
    removeImage: NativeFunction,
    close: NativeFunction,
  }),
)
const decodeBytes = Schema.decodeUnknownEffect(Schema.Uint8Array)

const skiaError = (reason: RasterError["reason"]) => new RasterError({ backend: "skia-cpu", reason })

/** What a native addon fills in as it loads. */
interface NativeModule {
  exports: unknown
}

// The addon ships in a per-platform package, such as corte-skia-linux-x64-gnu, which corte lists as
// an optional dependency: package managers install only the one that fits the machine.
const load = Effect.fn("Skia.load")(function* () {
  const platform = yield* nativePlatform
  const href = yield* Effect.try({
    try: () => import.meta.resolve(`corte-skia-${platform}/corte_skia.node`),
    catch: (cause) => skiaError(new BackendNotInstalledError({ platform, cause })),
  })
  const path = yield* Path.Path
  const binary = yield* path
    .fromFileUrl(new URL(href))
    .pipe(Effect.mapError((cause) => skiaError(new BackendLoadError({ platform, path: href, cause }))))
  const exports = yield* Effect.try({
    try: (): unknown => {
      const module: NativeModule = { exports: {} }
      process.dlopen(module, binary)
      return module.exports
    },
    catch: (cause) => skiaError(new BackendLoadError({ platform, path: binary, cause })),
  })
  const outdated = (cause: unknown) => skiaError(new BackendLoadError({ platform, path: binary, cause }))
  const { CpuRasterizer } = yield* decodeBinding(exports).pipe(Effect.mapError(outdated))
  const methods = yield* decodeMethods(CpuRasterizer.prototype).pipe(Effect.mapError(outdated))
  return { CpuRasterizer, methods }
})

type Binding = Effect.Success<ReturnType<typeof load>>

const failed = (operation: RasterOperation) => (cause: unknown) =>
  skiaError(new RasterFailedError({ operation, cause }))

// Video frames stay registered while frames that show them draw, and a few after, for frames
// drawn out of order.
const keptVideoFrames = 16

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
    const renderers = new Map<
      string,
      { readonly native: unknown; readonly videos: Map<string, number>; readonly order: Array<string> }
    >()
    let closed = false
    let nextLayer = 0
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
          if (existing !== undefined) return existing
          const native: unknown = Reflect.construct(CpuRasterizer, [
            width,
            height,
            fonts,
            fallback?.face.family ?? "",
            hrefs,
            decoded.map(({ bytes }) => bytes),
          ])
          const created = { native, videos: new Map<string, number>(), order: [] }
          renderers.set(key, created)
          return created
        },
        catch: failed("createSurface"),
      })

    // A frame whose layers are drawn.
    const drawWith = (
      scene: Scene.Frame,
      layers: Svg.Layers,
      call: (native: unknown, svg: string) => unknown,
      prepareTarget: (native: unknown) => void = () => {},
    ) =>
      Effect.gen(function* () {
        const target = yield* renderer(scene.width, scene.height)
        yield* Effect.try({ try: () => prepareTarget(target.native), catch: failed("draw") })
        const frames = new Map<string, { readonly href: string; readonly bytes: Uint8Array }>()
        for (const { asset, time } of Svg.videoFrames(scene, layers)) {
          const clip = assets.videos.get(asset)
          if (clip === undefined || frames.has(`${asset}@${time}`)) continue
          const { index, bytes } = yield* clip.frameAt(time)
          frames.set(`${asset}@${time}`, { href: `corte:video:${asset}:${index}`, bytes })
        }
        const svg = yield* Svg.render({
          scene,
          fonts: assets.fonts,
          hrefs: { image: (id) => shownAs.get(id), video: (id, time) => frames.get(`${id}@${time}`)?.href },
          layers,
          backend: "skia-cpu",
        })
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
        }).pipe(Effect.ensuring(release))
        return yield* decodeBytes(bytes).pipe(Effect.mapError(failed("readPixels")))
      })

    // A layer's pixels are an image of the surface its frame draws on, under an href of their own,
    // until that frame is drawn. A layer draws on the surface of its frame's size.
    // A layer is registered on every surface that draws a frame showing it: a source's input is a
    // frame of its own size, on a surface of that size.
    const draw = (scene: Scene.Frame, call: (native: unknown, svg: string) => unknown) =>
      Effect.gen(function* () {
        const registered: Array<{ readonly href: string; readonly pixels: Pixels.Canvas }> = []
        const placed = new Map<unknown, Set<string>>()
        const prepareTarget = (native: unknown) => {
          const held = placed.get(native) ?? new Set<string>()
          for (const { href, pixels } of registered) {
            if (held.has(href)) continue
            Reflect.apply(methods.addPixels, native, [href, pixels.width, pixels.height, pixels.rgba])
            held.add(href)
          }
          placed.set(native, held)
        }
        const forget = Effect.sync(() => {
          if (closed) return
          for (const [native, hrefs] of placed) {
            for (const href of hrefs) Reflect.apply(methods.removeImage, native, [href])
          }
        })
        return yield* Svg.resolveLayers({
          scene,
          fonts: assets.fonts,
          sources: assets.sources,
          draw: (frame, layers) =>
            drawWith(frame, layers, (native, svg) => Reflect.apply(methods.rgba, native, [svg, false]), prepareTarget),
          // Skia takes the pixels as they are: nothing to encode, and nothing to decode.
          register: (pixels) =>
            Effect.sync(() => {
              const href = `corte:layer:${nextLayer++}`
              registered.push({ href, pixels })
              return href
            }),
        }).pipe(
          Effect.flatMap((layers) => drawWith(scene, layers, call, prepareTarget)),
          Effect.ensuring(forget),
        )
      })

    const canvas: Canvas = {
      rgba: (scene, options): Effect.Effect<Uint8Array, DrawError> =>
        draw(scene, (native, svg) => Reflect.apply(methods.rgba, native, [svg, options?.background !== undefined])),
      png: (scene): Effect.Effect<Uint8Array, DrawError> =>
        draw(scene, (native, svg) => Reflect.apply(methods.png, native, [svg])),
    }
    return canvas
  })

/**
 * Skia CPU as the `Rasterizer`. It decodes images once instead of on every frame, so frames with
 * images take a fraction of resvg's time, and it draws several frames at once on the libuv pool.
 *
 * @category layers
 */
export const layer: Layer.Layer<Rasterizer, RasterError, Path.Path> = Layer.effect(
  Rasterizer,
  Effect.map(load(), (binding) =>
    Rasterizer.of({ backend: "skia-cpu", prepare: (assets) => prepare(binding, assets) }),
  ),
)
