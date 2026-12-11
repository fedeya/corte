import { layoutText, paddingOf, runMatrix } from "@corte/core/internal/text-lines"
import { release } from "node:os"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Assets from "@corte/core/Assets"
import {
  GpuUnavailableError,
  MissingAsset,
  SkiaLoadError,
  SkiaNotInstalledError,
  type Canvas,
  Device,
  DeviceInfo,
  type DrawError,
  RasterError,
  RasterFailedError,
  type RasterOperation,
  Rasterizer,
} from "@corte/core/Rasterizer"
import type * as Pixels from "@corte/core/Pixels"
import * as Scene from "@corte/core/Scene"
import type * as Drawn from "@corte/core/internal/drawn"
import * as Layers from "@corte/core/internal/layers"
import * as Layout from "@corte/core/internal/layout"
import * as Native from "@corte/core/internal/native"
import * as Measure from "@corte/core/internal/measure"
import * as Vector from "@corte/core/internal/vector"
import { DrawSize } from "./draw-size.ts"

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeBinding = Schema.decodeUnknownEffect(
  Schema.Struct({ SkiaRasterizer: NativeFunction, openGpu: NativeFunction }),
)
const decodeGpu = Schema.decodeUnknownEffect(
  Schema.Struct({
    name: DeviceInfo.cases.Gpu.fields.name,
    api: DeviceInfo.cases.Gpu.fields.api,
    software: DeviceInfo.cases.Gpu.fields.software,
    driverKey: Schema.String,
    maxSize: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
)
const decodeMethods = Schema.decodeUnknownEffect(
  Schema.Struct({
    addVector: NativeFunction,
    drawScene: NativeFunction,
    addImage: NativeFunction,
    close: NativeFunction,
  }),
)
const Rendered = Schema.Struct({
  bytes: Schema.Uint8Array,
  layerPixels: Schema.Array(Schema.Finite),
  skslGpuLayers: Schema.Int,
  skslGpuSources: Schema.Int,
  spaceGpu: Schema.Int,
  spaceCpu: Schema.Int,
  spaceInputsGpu: Schema.Int,
  spaceInputsCpu: Schema.Int,
})
const decodeRendered = Schema.decodeUnknownEffect(Rendered)

const skiaError = (reason: RasterError["reason"]) => new RasterError({ reason })

// The addon opens once a process, through the one opener corte's native modules have: the encoder
// uses it too.
const load = Effect.fn("Skia.load")(function* () {
  const { exports, path, platform } = yield* Native.open.pipe(
    Effect.mapError((cause) =>
      skiaError(
        cause._tag === "NativeNotInstalledError"
          ? new SkiaNotInstalledError({ platform: cause.platform, cause: cause.cause })
          : new SkiaLoadError({ platform: cause.platform, path: cause.path, cause: cause.cause }),
      ),
    ),
  )
  const outdated = (cause: unknown) => skiaError(new SkiaLoadError({ platform, path, cause }))
  const { SkiaRasterizer, openGpu } = yield* decodeBinding(exports).pipe(Effect.mapError(outdated))
  const methods = yield* decodeMethods(SkiaRasterizer.prototype).pipe(Effect.mapError(outdated))
  return { SkiaRasterizer, openGpu, methods, outdated }
})

type Binding = Effect.Success<ReturnType<typeof load>>

const failed = (operation: RasterOperation) => (cause: unknown) =>
  skiaError(new RasterFailedError({ operation, cause }))

const textOf = (cause: unknown) =>
  Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message) ? cause.message : String(cause)

const cpu = (reason: "selected" | "missing" | "emulated", detail: string): Device["Service"] => ({
  info: { _tag: "Cpu", reason, detail },
  cacheKey: "cpu",
})

const deviceOf = Effect.fnUntraced(function* (binding: Binding, mode: "gpu" | "auto") {
  const opened = yield* Effect.tryPromise({
    try: (): Promise<unknown> => Promise.resolve(Reflect.apply(binding.openGpu, undefined, [])),
    catch: textOf,
  }).pipe(Effect.result)
  if (Result.isFailure(opened)) {
    if (mode === "gpu") return yield* skiaError(new GpuUnavailableError({ cause: opened.failure }))
    return cpu("missing", opened.failure)
  }
  const { name, api, software, driverKey, maxSize } = yield* decodeGpu(opened.success).pipe(
    Effect.mapError(binding.outdated),
  )
  if (software && mode === "auto") {
    return cpu("emulated", `${name}, through ${api}`)
  }
  const size = yield* DrawSize
  if (size !== undefined && (size.width > maxSize || size.height > maxSize)) {
    const cause = `${name} supports draw surfaces up to ${maxSize} pixels per side, and this needs ${size.width}×${size.height}`
    if (mode === "gpu") return yield* skiaError(new GpuUnavailableError({ cause }))
    return cpu("missing", cause)
  }
  return Device.of({
    info: { _tag: "Gpu", name, api, software },
    cacheKey: JSON.stringify([api, name, software, driverKey, release()]),
  })
})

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
  readonly matrix?: readonly [number, number, number, number, number, number] | undefined
  readonly blur?: number | undefined
  /** A badge's width: the run is a box on its line, its lettering drawn on its own. */
  readonly badge?: number | undefined
}
/** Text the native side lays out with the same engine and the same runs as layout did, and paints. */
type Paragraph = {
  readonly _tag: "Paragraph"
  readonly x: number
  /** The first line's baseline; each next one `lineAdvance` below. */
  readonly y: number
  readonly lineAdvance: number
  readonly runs: ReadonlyArray<GlyphRun>
  readonly anchor?: Drawn.Text["anchor"]
  readonly spacing?: number | undefined
  readonly width?: number | undefined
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
  readonly samples?: ReadonlyArray<Command>
  readonly filters: Layers.NativeLayer["filters"]
  readonly placement: Pixels.Placement
}
type Shader = Pick<Layers.NativeShader, "columns" | "rows"> & {
  readonly _tag: "Shader"
  readonly image: Image
  readonly shader: Layers.NativeShader["program"]
  readonly inputs: Readonly<Record<string, { readonly width: number; readonly height: number; readonly root: Command }>>
}
type SpaceCommand = Pick<Layers.NativeSpace, "columns" | "rows"> & {
  readonly _tag: "Space"
  readonly image: Image
  readonly space: number
  readonly inputs: ReadonlyArray<{
    readonly width: number
    readonly height: number
    readonly pixelated: boolean
    readonly color: boolean
    readonly root: Command
  }>
}
type NativeDraw = Layers.NativeLayer | Layers.NativeShader | Layers.NativeSpace
type Command =
  | RasterLayer
  | Shader
  | SpaceCommand
  | Group
  | Drawn.Rect
  | Drawn.Ellipse
  | Drawn.Path
  | Image
  | Line
  | Paragraph
const empty: Group = { _tag: "Group", children: [] }

const textBox = (box: Drawn.TextBox, x: number, y: number, width: number, height: number): Drawn.Rect => {
  const pad = paddingOf(box)
  return { ...box, _tag: "Rect", x: x - pad.x, y: y - pad.y, width: width + 2 * pad.x, height: height + 2 * pad.y }
}

/** A run's matrix and blur, for the native renderer to apply to its glyphs. */
const runMotion = (run: Drawn.Run, box: Drawn.Box) => {
  const matrix = runMatrix(run, box)
  return {
    ...(matrix === undefined ? {} : { matrix }),
    ...(run.blur !== undefined && run.blur > 0 ? { blur: run.blur } : {}),
  }
}

const textCommand = (
  node: Drawn.Text | Drawn.TextPath,
  metrics: Assets.Loaded["fonts"],
  fonts: ReadonlyMap<string, number>,
): Effect.Effect<Command, MissingAsset> => {
  if (node.fontSize === 0) return Effect.succeed(empty)
  const key = node.family ?? metrics.defaultFamily
  if (key === undefined) return Effect.succeed(empty) // Visible fontless text is diagnosed before drawing.
  const font = fonts.get(key)
  if (font === undefined) return Effect.fail(new MissingAsset({ kind: "font", key }))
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
  const layout = layoutText(node, metrics)
  const { bounds, lines } = layout
  const runs = node.runs ?? [{ text: node.text }]
  // Each run moves about its span, the box of all its pieces.
  const spans = new Map(lines.flatMap((line) => line.pieces.map((piece) => [piece.runIndex, piece.span] as const)))
  const commands: Array<Command> = []
  const painted: Array<GlyphRun> = []
  for (const [index, given] of layout.input.entries()) {
    const run = runs[index]
    if (run === undefined) continue
    const font = fonts.get(given.key ?? key)
    if (font === undefined) return Effect.fail(new MissingAsset({ kind: "font", key: given.key ?? key }))
    const glyph = {
      ...base,
      font,
      text: given.text,
      size: given.size,
      fill: run.fill ?? node.fill,
      opacity: run.opacity,
    }
    const span = spans.get(index)
    if (given.badge === undefined) {
      painted.push(span === undefined ? glyph : { ...glyph, ...runMotion(run, span) })
      continue
    }
    // A badge holds its place in the paragraph; its box and its lettering are drawn where it landed,
    // and move, turn and blur whole.
    painted.push({ ...glyph, badge: given.badge })
    for (const piece of lines.flatMap((line) => line.pieces.filter(({ runIndex }) => runIndex === index))) {
      const badge: Array<Command> = [
        textBox(
          run.box ?? { fill: node.fill },
          piece.x,
          piece.baseline - piece.ascent,
          piece.width,
          piece.ascent + piece.descent,
        ),
        {
          _tag: "Paragraph",
          x: piece.x,
          y: piece.baseline,
          lineAdvance: 0,
          spacing: node.letterSpacing,
          runs: [{ ...glyph, text: piece.text }],
        },
      ]
      const matrix = runMatrix(run, piece.span)
      const blur = run.blur !== undefined && run.blur > 0 ? run.blur : undefined
      commands.push({
        _tag: "Group",
        ...(matrix === undefined ? {} : { transform: { matrix } }),
        ...(blur === undefined ? {} : { blur }),
        children: badge,
      })
    }
  }
  const boxes: Array<Command> =
    node.box === undefined ? [] : [textBox(node.box, bounds.left, bounds.top, bounds.width, bounds.bottom - bounds.top)]
  const first = lines[0]
  const text: Array<Command> =
    first === undefined
      ? []
      : [
          {
            _tag: "Paragraph",
            x: node.x,
            y: first.baseline,
            lineAdvance: node.fontSize * (node.lineHeight ?? 1.2),
            anchor: node.anchor,
            spacing: node.letterSpacing,
            width: node.maxWidth,
            runs: painted,
          },
        ]
  return Effect.succeed({ _tag: "Group", opacity: node.opacity, children: [...boxes, ...commands, ...text] })
}

const prepare = (binding: Binding, assets: Assets.Loaded, onGpu: boolean) =>
  Effect.gen(function* () {
    const { SkiaRasterizer, methods } = binding
    const native: unknown = yield* Effect.acquireRelease(
      Effect.try({
        try: (): unknown => Reflect.construct(SkiaRasterizer, [assets.files.map((font) => font.bytes), onGpu]),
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
        const prepared = Vector.preparedOf(image)
        if (prepared === undefined) {
          return yield* failed("registerImage")(new Error(`Vector image "${id}" was not prepared by Assets.load`))
        }
        yield* Effect.try({
          try: () => {
            Reflect.apply(methods.addVector, native, [href, prepared])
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
    const drawWith = (
      scene: Drawn.Frame,
      layers: Layers.Layers,
      registered: ReadonlyArray<Bitmap>,
      nativeDraws: ReadonlyMap<string, NativeDraw>,
      output: "layer" | "rgba" | "png",
      background?: number,
    ) =>
      Effect.gen(function* () {
        const frames = new Map<string, string>()
        const rawFrames = new Map<string, Bitmap>()
        const visibleLayers = new Set<string>()
        const stages: Array<unknown> = []
        const stageIndex = new Map<unknown, number>()
        const spaces: Array<{ readonly stage: number; readonly frames: Layers.NativeSpace["frames"] }> = []
        const command = (node: Drawn.Node, path: string, layers: Layers.Layers): Effect.Effect<Command, DrawError> => {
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
              const native = image === undefined ? undefined : nativeDraws.get(image.href)
              if (layer !== undefined && native === undefined) visibleLayers.add(layer.href)
              if (node._tag === "Pixels") {
                if (image === undefined || native === undefined) {
                  return Effect.succeed(image ?? empty)
                }
                if ("program" in native) {
                  return Effect.gen(function* () {
                    const inputs = yield* Effect.forEach(native.inputs, ({ name, scene, layers }) =>
                      command(scene.root, "r", layers).pipe(
                        Effect.map((root) => [name, { width: scene.width, height: scene.height, root }] as const),
                      ),
                    )
                    return {
                      _tag: "Shader",
                      image,
                      columns: native.columns,
                      rows: native.rows,
                      shader: native.program,
                      inputs: Object.fromEntries(inputs),
                    } satisfies Shader
                  })
                }
                if ("stage" in native) {
                  return Effect.gen(function* () {
                    let stage = stageIndex.get(native.stage)
                    if (stage === undefined) {
                      stage = stages.length
                      stages.push(native.stage)
                      stageIndex.set(native.stage, stage)
                    }
                    const space = spaces.length
                    spaces.push({ stage, frames: native.frames })
                    const inputs = yield* Effect.forEach(native.inputs, ({ scene, layers, pixelated, color }) =>
                      command(scene.root, "r", layers).pipe(
                        Effect.map((root) => ({ width: scene.width, height: scene.height, pixelated, color, root })),
                      ),
                    )
                    return {
                      _tag: "Space",
                      image,
                      space,
                      columns: native.columns,
                      rows: native.rows,
                      inputs,
                    } satisfies SpaceCommand
                  })
                }
                return Effect.succeed(image)
              }
              return Effect.gen(function* () {
                const mask =
                  node.mask === undefined
                    ? undefined
                    : yield* Effect.forEach(node.mask, (n, i) => command(n, `${path}~${i}`, layers))
                if (image !== undefined) {
                  const child: Command =
                    native === undefined || !("frame" in native)
                      ? image
                      : {
                          _tag: "Layer",
                          image,
                          columns: native.frame.width,
                          rows: native.frame.height,
                          placement: native.placement,
                          filters: native.filters,
                          root:
                            native.samples === undefined
                              ? yield* command(native.frame.root, "r", native.layers)
                              : empty,
                          ...(native.samples === undefined
                            ? {}
                            : {
                                samples: yield* Effect.forEach(native.samples, ({ frame, layers }) =>
                                  command(frame.root, "r", layers),
                                ),
                              }),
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
                    return yield* new MissingAsset({ kind: "image", key: node.asset })
                  }
                } else {
                  const clip = assets.videos.get(node.asset)
                  if (clip === undefined) return yield* new MissingAsset({ kind: "video", key: node.asset })
                  const key = `${node.asset}@${node.time}`
                  const known = frames.get(key)
                  if (known !== undefined) href = known
                  else {
                    const span = Effect.withSpan(Measure.drawing.footage, {
                      attributes: { [Measure.name]: node.asset },
                    })
                    const frame = yield* clip.frameAt(Duration.seconds(node.time)).pipe(span)
                    href = `corte:video:${node.asset}:${frame.index}`
                    rawFrames.set(href, { ...frame, href })
                    frames.set(key, href)
                  }
                }
                return { ...node, _tag: "Image" as const, href }
              })
          }
        }
        const root = yield* command(scene.root, "r", layers)
        const pixels = [...registered.filter(({ href }) => visibleLayers.has(href)), ...rawFrames.values()]
        return yield* Effect.tryPromise({
          try: (): Promise<typeof Rendered.Type> =>
            Promise.resolve(
              Reflect.apply(methods.drawScene, native, [
                output === "layer" ? { _tag: "LayerInput", width: scene.width, height: scene.height, root } : root,
                scene.width,
                scene.height,
                pixels,
                output === "png",
                background,
                stages,
                spaces,
              ]),
            ),
          catch: failed("draw"),
        }).pipe(
          Effect.flatMap((result) => decodeRendered(result).pipe(Effect.mapError(failed("readPixels")))),
          Effect.tap(
            ({
              bytes,
              layerPixels,
              skslGpuLayers,
              skslGpuSources,
              spaceGpu,
              spaceCpu,
              spaceInputsGpu,
              spaceInputsCpu,
            }) =>
              Effect.annotateCurrentSpan({
                "corte.layer.pixels": layerPixels,
                "corte.layers.sksl.gpu": skslGpuLayers,
                "corte.sources.sksl.gpu": skslGpuSources,
                "corte.images.bytes": pixels.reduce((n, p) => n + p.rgba.byteLength, 0),
                "corte.images.metal": spaceGpu,
                "corte.space.gpu": spaceGpu,
                "corte.space.cpu": spaceCpu,
                "corte.space.inputs.gpu": spaceInputsGpu,
                "corte.space.inputs.cpu": spaceInputsCpu,
                "corte.output.bytes": bytes.byteLength,
              }),
          ),
          Effect.map(({ bytes }) => bytes),
          Effect.withSpan(Measure.drawing.raster),
        )
      })
    const sizes = Layout.sizesOf(assets)
    // A frame laid out, with its layers and its pixels from sources drawn, as Skia draws them.
    const resolved = (frame: Scene.Frame) =>
      Effect.gen(function* () {
        const scene = yield* Layout.laidOut(frame, assets.fonts, sizes)
        if (assets.fonts.defaultFamily === undefined) {
          yield* Layers.checkTextWithoutFont({ scene, fonts: assets.fonts, filters: assets.filters })
        }
        const registered: Array<Pixels.Canvas & { readonly href: string }> = []
        const nativeDraws = new Map<string, NativeDraw>()
        let nextLayer = 0
        const registerNative = (plan: NativeDraw) => {
          const href = `corte:layer:${nextLayer++}`
          nativeDraws.set(href, plan)
          return href
        }
        const layers = yield* Layers.resolveLayers({
          scene,
          fonts: assets.fonts,
          sources: assets.sources,
          filters: assets.filters,
          draw: (frame, layers) => drawWith(frame, layers, registered, nativeDraws, "layer"),
          nativeLayer: (plan: Layers.NativeLayer) => Effect.sync(() => registerNative(plan)),
          nativeShader: registerNative,
          nativeSpace: registerNative,
          // Skia takes the pixels as they are: nothing to encode, and nothing to decode.
          register: (pixels) =>
            Effect.sync(() => {
              const href = `corte:layer:${nextLayer++}`
              registered.push({ href, width: pixels.width, height: pixels.height, rgba: pixels.rgba })
              return href
            }),
        })
        return { scene, layers, registered, nativeDraws }
      })
    const draw = (frame: Scene.Frame, png: boolean, background?: number) =>
      Effect.flatMap(resolved(frame), ({ scene, layers, registered, nativeDraws }) =>
        drawWith(scene, layers, registered, nativeDraws, png ? "png" : "rgba", background),
      )
    const canvas: Canvas = {
      rgba: (frame, options) =>
        Effect.flatMap(backgroundOf(options?.background), (background) => draw(frame, false, background)),
      png: (frame) => draw(frame, true),
    }
    return canvas
  })

const layerFor = (
  select: (binding: Binding) => Effect.Effect<Device["Service"], RasterError>,
): Layer.Layer<Rasterizer | Device, RasterError, Path.Path> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const binding = yield* load()
      const device = yield* select(binding)
      return Context.make(Rasterizer, {
        prepare: (assets) => prepare(binding, assets, device.info._tag === "Gpu"),
      }).pipe(Context.add(Device, device))
    }),
  )

/**
 * Skia as the `Rasterizer`, drawing on the CPU. Use this for reference frames that will be
 * compared pixel for pixel, as `corte snapshot` does.
 *
 * @category layers
 */
export const layer: Layer.Layer<Rasterizer | Device, RasterError, Path.Path> = layerFor(() =>
  Effect.succeed(cpu("selected", "Skia's CPU layer")),
)

/**
 * Skia as the `Rasterizer`, requiring Metal on macOS or Vulkan on Linux and Windows.
 * A software Vulkan device can exercise the GPU backend in tests. If neither API can draw,
 * building the layer fails with a `RasterError` whose reason is `GpuUnavailableError`.
 *
 * ```ts
 * import { BunServices } from "@effect/platform-bun"
 * import { Effect, Layer } from "effect"
 * import { Skia } from "corte-video"
 * import { Device } from "corte-video/Rasterizer"
 *
 * const gpu = Device.pipe(
 *   Effect.map(({ info }) => info),
 *   Effect.provide(Skia.layerGpu.pipe(Layer.provide(BunServices.layer))),
 * )
 * ```
 *
 * @category layers
 */
export const layerGpu: Layer.Layer<Rasterizer | Device, RasterError, Path.Path> = layerFor((binding) =>
  deviceOf(binding, "gpu"),
)

/**
 * Skia as the `Rasterizer`, probing for a hardware GPU when the layer is built and using the CPU
 * if the probe fails. Read the `Device` service for the selected device. The chosen device draws
 * every frame. If a frame exceeds a GPU's limits, use `Skia.layer` to render on the CPU.
 * GPU contexts and their surface caches are shared for the life of the process.
 *
 * @category layers
 */
export const layerAuto: Layer.Layer<Rasterizer | Device, RasterError, Path.Path> = layerFor((binding) =>
  deviceOf(binding, "auto"),
)
