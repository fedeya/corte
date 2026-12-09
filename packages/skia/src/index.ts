import { layoutText, paddingOf } from "@corte/core/internal/text-lines"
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
    addVector: NativeFunction,
    drawScene: NativeFunction,
    addImage: NativeFunction,
    close: NativeFunction,
  }),
)
const Rendered = Schema.Struct({ bytes: Schema.Uint8Array, layerPixels: Schema.Array(Schema.Finite) })
const decodeRendered = Schema.decodeUnknownEffect(Rendered)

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

type Bitmap = Pixels.Canvas & { readonly href: string }
type Image = Omit<Drawn.Image, "asset"> & { readonly href: string }
type GlyphRun = {
  readonly text: string
  readonly font: number
  readonly size: number
  readonly fill: Drawn.Fill
  readonly opacity?: number | undefined
  readonly stroke?: Scene.Stroke | undefined
}
type Line = {
  readonly _tag: "Line"
  readonly x: number
  readonly y: number
  readonly runs: ReadonlyArray<GlyphRun>
  readonly anchor?: Drawn.Text["anchor"]
  readonly spacing?: number | undefined
  readonly path?: Drawn.TextPath["path"]
}
type Group = Omit<Drawn.Group, "children" | "mask"> & {
  readonly children: ReadonlyArray<Command>
  readonly mask?: ReadonlyArray<Command> | undefined
}
type RasterLayer = {
  readonly _tag: "Layer"
  readonly image: Image
  readonly columns: number
  readonly rows: number
  readonly root: Command
  readonly filters: Svg.NativeLayer["filters"]
  readonly placement: Pixels.Placement
}
type Command = RasterLayer | Group | Drawn.Rect | Drawn.Ellipse | Drawn.Path | Image | Line
const empty: Group = { _tag: "Group", children: [] }

const textBox = (box: Drawn.TextBox, x: number, y: number, width: number, height: number): Drawn.Rect => {
  const pad = paddingOf(box)
  return { ...box, _tag: "Rect", x: x - pad.x, y: y - pad.y, width: width + 2 * pad.x, height: height + 2 * pad.y }
}

const textCommand = (
  node: Drawn.Text | Drawn.TextPath,
  metrics: Assets.Loaded["fonts"],
  fonts: ReadonlyMap<string, number>,
): Effect.Effect<Command, Svg.MissingAsset> => {
  if (node.fontSize === 0) return Effect.succeed(empty)
  const key = node.family ?? metrics.defaultFamily
  if (key === undefined) return Effect.succeed(empty) // Visible fontless text is diagnosed before drawing.
  const font = fonts.get(key)
  if (font === undefined) return Effect.fail(new Svg.MissingAsset({ kind: "font", key }))
  const base = { font, fill: node.fill, size: node.fontSize, stroke: node.stroke }
  if (node._tag === "TextPath") {
    return Effect.succeed({
      _tag: "Line",
      x: node.x,
      y: node.y,
      path: node.path,
      anchor: node.anchor,
      spacing: node.letterSpacing,
      runs: [{ ...base, text: node.text, opacity: node.opacity }],
    })
  }
  const { bounds, lines } = layoutText(node, metrics)
  const boxes: Array<Command> =
    node.box === undefined ? [] : [textBox(node.box, bounds.left, bounds.top, bounds.width, bounds.bottom - bounds.top)]
  const glyphs: Array<Line> = []
  for (const line of lines) {
    const runs: Array<GlyphRun> = []
    for (const piece of line.pieces) {
      const { run } = piece
      const index = run.family === undefined ? font : fonts.get(run.family)
      if (index === undefined) {
        return Effect.fail(new Svg.MissingAsset({ kind: "font", key: run.family ?? key }))
      }
      const glyph = {
        ...base,
        font: index,
        text: piece.text,
        size: piece.size,
        fill: run.fill ?? node.fill,
        opacity: run.opacity,
      }
      if (run.box !== undefined) {
        boxes.push(textBox(run.box, piece.x, piece.baseline - piece.ascent, piece.width, piece.ascent + piece.descent))
      }
      if (line.badges) {
        glyphs.push({ _tag: "Line", x: piece.x, y: piece.baseline, spacing: node.letterSpacing, runs: [glyph] })
      } else runs.push(glyph)
    }
    if (runs.length) {
      glyphs.push({ _tag: "Line", x: node.x, y: line.baseline, anchor: node.anchor, spacing: node.letterSpacing, runs })
    }
  }
  return Effect.succeed({ _tag: "Group", opacity: node.opacity, children: [...boxes, ...glyphs] })
}

const prepare = (binding: Binding, assets: Assets.Loaded) =>
  Effect.gen(function* () {
    const { CpuRasterizer, methods } = binding
    const native: unknown = yield* Effect.acquireRelease(
      Effect.try({
        try: (): unknown => Reflect.construct(CpuRasterizer, [assets.files.map((font) => font.bytes)]),
        catch: failed("createSurface"),
      }),
      (target) =>
        Effect.sync(() => {
          Reflect.apply(methods.close, target, [])
        }),
    )
    const fonts = new Map(assets.files.map(({ name }, index) => [name, index]))
    for (const [id, image] of assets.images) {
      const href = `corte:image:${id}`
      if (image.type === "image/svg+xml") {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${image.width}" height="${image.height}">${image.drawing.content}</svg>`
        yield* Effect.try({
          try: () => {
            Reflect.apply(methods.addVector, native, [href, svg, image.drawing.pictures.map((p) => p.bytes)])
          },
          catch: failed("registerImage"),
        }).pipe(Effect.withSpan("Skia.prepareVector", { attributes: { [Measure.name]: id } }))
      } else {
        yield* Effect.try({
          try: () => {
            Reflect.apply(methods.addImage, native, [href, image.bytes])
          },
          catch: failed("registerImage"),
        })
      }
    }
    const inline = new Map<Scene.AssetId, Svg.Inline>()
    const svgImage = (id: Scene.AssetId) => {
      const image = assets.images.get(id)
      if (image === undefined) return undefined
      if (image.type !== "image/svg+xml") return `corte:image:${id}`
      const cached = inline.get(id)
      if (cached !== undefined) return cached
      const art = Svg.inline(image, (index) => `corte:image:${id}:${index}`)
      inline.set(id, art)
      return art
    }
    const drawWith = (
      scene: Drawn.Frame,
      layers: Svg.Layers,
      registered: ReadonlyArray<Bitmap>,
      nativeLayers: ReadonlyMap<string, Svg.NativeLayer>,
      output: "layer" | "rgba" | "png",
      background?: number,
    ) =>
      Effect.gen(function* () {
        const frames = new Map<string, string>()
        const rawFrames = new Map<string, Bitmap>()
        const encodedFrames = new Map<string, { href: string; bytes: Uint8Array }>()
        const visibleLayers = new Set<string>()
        const command = (node: Drawn.Node, path: string, layers: Svg.Layers): Effect.Effect<Command, DrawError> => {
          if (node.opacity === 0) return Effect.succeed(empty)
          switch (node._tag) {
            case "Path":
            case "Rect":
            case "Ellipse":
              return Effect.succeed(node)
            case "Group":
            case "Pixels": {
              const layer = layers.get(path)
              const image: Image | undefined =
                layer === undefined ? undefined : { ...layer, _tag: "Image", fit: "fill" }
              if (layer !== undefined && !nativeLayers.has(layer.href)) visibleLayers.add(layer.href)
              if (node._tag === "Pixels") return Effect.succeed(image ?? empty)
              return Effect.gen(function* () {
                const mask =
                  node.mask === undefined
                    ? undefined
                    : yield* Effect.forEach(node.mask, (n, i) => command(n, `${path}~${i}`, layers))
                if (image !== undefined) {
                  const native = nativeLayers.get(image.href)
                  const child: Command =
                    native === undefined
                      ? image
                      : {
                          _tag: "Layer",
                          image,
                          columns: native.frame.width,
                          rows: native.frame.height,
                          placement: native.placement,
                          filters: native.filters,
                          root: yield* command(native.frame.root, "r", native.layers),
                        }
                  return { ...node, mask, order: undefined, backdrop: undefined, children: [child] }
                }
                const children = yield* Effect.forEach(node.children, (n, i) =>
                  command(n, node.same ? path : `${path}.${i}`, layers),
                )
                return { ...node, mask, children }
              })
            }
            case "Text":
            case "TextPath":
              return textCommand(node, assets.fonts, fonts)
            case "Image":
            case "Video":
              return Effect.gen(function* () {
                let href = `corte:image:${node.asset}`
                if (node._tag === "Image") {
                  if (!assets.images.has(node.asset)) {
                    return yield* new Svg.MissingAsset({ kind: "image", key: node.asset })
                  }
                } else {
                  const clip = assets.videos.get(node.asset)
                  if (clip === undefined) return yield* new Svg.MissingAsset({ kind: "video", key: node.asset })
                  const key = `${node.asset}@${node.time}`
                  const known = frames.get(key)
                  if (known !== undefined) href = known
                  else {
                    const span = Effect.withSpan(Measure.drawing.footage, {
                      attributes: { [Measure.name]: node.asset },
                    })
                    if (clip.pixelsAt === undefined) {
                      const frame = yield* clip.frameAt(node.time).pipe(span)
                      href = `corte:video:${node.asset}:${frame.index}`
                      encodedFrames.set(href, { href, bytes: frame.bytes })
                    } else {
                      const frame = yield* clip.pixelsAt(node.time).pipe(span)
                      href = `corte:video:${node.asset}:${frame.index}`
                      rawFrames.set(href, { ...frame, href })
                    }
                    frames.set(key, href)
                  }
                }
                return { ...node, _tag: "Image" as const, href }
              })
          }
        }
        const root = yield* command(scene.root, "r", layers)
        const pixels = [...registered.filter(({ href }) => visibleLayers.has(href)), ...rawFrames.values()]
        const encoded = [...encodedFrames.values()]
        return yield* Effect.tryPromise({
          try: (): Promise<typeof Rendered.Type> =>
            Promise.resolve(
              Reflect.apply(methods.drawScene, native, [
                output === "layer" ? { _tag: "LayerInput", width: scene.width, height: scene.height, root } : root,
                scene.width,
                scene.height,
                pixels,
                encoded,
                output === "png",
                background,
              ]),
            ),
          catch: failed("draw"),
        }).pipe(
          Effect.flatMap((result) => decodeRendered(result).pipe(Effect.mapError(failed("readPixels")))),
          Effect.tap(({ bytes, layerPixels }) =>
            Effect.annotateCurrentSpan({
              "corte.layer.pixels": layerPixels,
              "corte.images.bytes":
                pixels.reduce((n, p) => n + p.rgba.byteLength, 0) + encoded.reduce((n, p) => n + p.bytes.byteLength, 0),
              "corte.output.bytes": bytes.byteLength,
            }),
          ),
          Effect.map(({ bytes }) => bytes),
          Effect.withSpan(Measure.drawing.raster),
        )
      })
    const sizes = Layout.sizesOf(assets)
    // A frame laid out, with its layers and its pixels from sources drawn, as Skia draws them.
    const resolved = (frame: Scene.Frame, vectorExport = false) =>
      Effect.gen(function* () {
        const scene = yield* Layout.laidOut(frame, assets.fonts, sizes)
        if (assets.fonts.defaultFamily === undefined) {
          yield* Svg.checkTextWithoutFont({ scene, fonts: assets.fonts, filters: assets.filters })
        }
        const registered: Array<Pixels.Canvas & { readonly href: string }> = []
        // Numbered in the frame, so the same frame is the same SVG; each draw takes its own.
        const nativeLayers = new Map<string, Svg.NativeLayer>()
        let nextLayer = 0
        const layers = yield* Svg.resolveLayers({
          scene,
          fonts: assets.fonts,
          sources: assets.sources,
          filters: assets.filters,
          draw: (frame, layers) => drawWith(frame, layers, registered, nativeLayers, "layer"),
          ...(vectorExport
            ? {}
            : {
                nativeLayer: (plan: Svg.NativeLayer) =>
                  Effect.sync(() => {
                    const href = `corte:layer:${nextLayer++}`
                    nativeLayers.set(href, plan)
                    return href
                  }),
              }),
          // Skia takes the pixels as they are: nothing to encode, and nothing to decode.
          register: (pixels) =>
            Effect.sync(() => {
              const href = `corte:layer:${nextLayer++}`
              registered.push({ href, width: pixels.width, height: pixels.height, rgba: pixels.rgba })
              return href
            }),
        })
        return { scene, layers, registered, nativeLayers }
      })
    const draw = (frame: Scene.Frame, png: boolean, background?: number) =>
      Effect.flatMap(resolved(frame), ({ scene, layers, registered, nativeLayers }) =>
        drawWith(scene, layers, registered, nativeLayers, png ? "png" : "rgba", background),
      )
    const canvas: Canvas = {
      rgba: (frame, options) =>
        Effect.flatMap(backgroundOf(options?.background), (background) => draw(frame, false, background)),
      png: (frame) => draw(frame, true),
      svg: (frame): Effect.Effect<string, DrawError> =>
        Effect.flatMap(resolved(frame, true), ({ scene, layers }) =>
          Svg.render({
            scene,
            fonts: assets.fonts,
            // Pictures by the hrefs Skia knows them by; a video's frame by its time, as nothing decodes it.
            hrefs: { image: svgImage, video: (id, time) => `corte:video:${id}@${time}` },
            layers,
          }).pipe(Effect.withSpan(Measure.drawing.svg)),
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
