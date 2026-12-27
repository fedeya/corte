import { WorkerUrl } from "@corte/core/internal/render-source"
import * as Tiles from "@corte/core/internal/tiles"
import { engineOf, layoutText, paddingOf, runMatrix } from "@corte/core/internal/text-lines"
import { release } from "node:os"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Queue from "effect/Queue"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import type * as Assets from "@corte/core/Assets"
import * as Film from "@corte/core/Film"
import {
  GpuUnavailableError,
  MissingAsset,
  SkiaLoadError,
  SkiaNotInstalledError,
  type Canvas,
  Device,
  DeviceInfo,
  type DrawError,
  type Encoded,
  PartError,
  ProcessFailedError,
  ProcessKilledError,
  ProcessLeftEarlyError,
  ProcessNotStartedError,
  RasterError,
  RasterFailedError,
  type RasterOperation,
  Rasterizer,
  type Recordable,
  type Recorded,
  type RecordOptions,
} from "@corte/core/Rasterizer"
import type * as Pixels from "@corte/core/Pixels"
import * as Scene from "@corte/core/Scene"
import type * as Drawn from "@corte/core/internal/drawn"
import { videoOf } from "@corte/core/internal/encoding"
import * as Layers from "@corte/core/internal/layers"
import * as Layout from "@corte/core/internal/layout"
import * as Native from "@corte/runtime/Native"
import * as Measure from "@corte/runtime/Measure"
import { Prepared } from "@corte/assets/internal/images"
import { DrawSize } from "./draw-size.ts"

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeBinding = Schema.decodeUnknownEffect(
  Schema.Struct({ SkiaRasterizer: NativeFunction, Recording: NativeFunction, openGpu: NativeFunction }),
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
    addAnimation: NativeFunction,
    useFonts: NativeFunction,
    drawScene: NativeFunction,
    addImage: NativeFunction,
    record: NativeFunction,
    close: NativeFunction,
  }),
)
const decodeRecorder = Schema.decodeUnknownEffect(
  Schema.Struct({
    turn: NativeFunction,
    draw: NativeFunction,
    put: NativeFunction,
    abandon: NativeFunction,
    close: NativeFunction,
  }),
)
// What a recording says each time it's asked: the frames it wants, the ones it recorded, the
// processes that ended.
const Turn = Schema.Struct({
  wanted: Schema.Array(Schema.Int),
  recorded: Schema.Array(
    Schema.Struct({
      frame: Schema.Int,
      rasterMs: Schema.Finite,
      color: Schema.Int,
      picture: Schema.optional(Schema.Uint8Array),
      pictureWidth: Schema.Int,
      pictureHeight: Schema.Int,
      rgba: Schema.optional(Schema.Uint8Array),
    }),
  ),
  ended: Schema.Array(
    Schema.Struct({
      part: Schema.Int,
      code: Schema.optional(Schema.Int),
      signal: Schema.optional(Schema.String),
      unavailable: Schema.optional(Schema.String),
      stderr: Schema.String,
      whole: Schema.Boolean,
      stopped: Schema.Boolean,
    }),
  ),
  done: Schema.Boolean,
  failure: Schema.optional(Schema.String),
})
const decodeTurn = Schema.decodeUnknownEffect(Turn)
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
  const { SkiaRasterizer, Recording, openGpu } = yield* decodeBinding(exports).pipe(Effect.mapError(outdated))
  const methods = yield* decodeMethods(SkiaRasterizer.prototype).pipe(Effect.mapError(outdated))
  const recorder = yield* decodeRecorder(Recording.prototype).pipe(Effect.mapError(outdated))
  return { SkiaRasterizer, openGpu, methods, recorder, outdated }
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

const readTint = Schema.decodeSync(Scene.Color)

// A background as Skia takes it, 0xRRGGBBAA, from any color `Scene.Color` reads.
const decodeColor = Schema.decodeUnknownEffect(Scene.Color)
const backgroundOf = (background: string | undefined): Effect.Effect<number | undefined, RasterError> =>
  background === undefined
    ? Effect.undefined
    : decodeColor(background).pipe(
        Effect.map((hex) => Number.parseInt(hex.slice(1).padEnd(8, "F"), 16)),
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
  readonly stroke?: Drawn.Stroke | undefined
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
  readonly linear?: Drawn.Layer["linear"]
  readonly image: Image
  readonly columns: number
  readonly rows: number
  readonly root: Command
  readonly samples?: ReadonlyArray<Command>
  readonly filters:
    | Extract<Layers.NativeLayer["filters"], { kind: "BuiltIn" }>
    | { kind: "SkSL"; passes: ReadonlyArray<Pick<Shader, "shader" | "inputs">> }
  readonly placement: Pixels.Placement
}
type Shader = Pick<Layers.NativeShader, "columns" | "rows"> & {
  readonly _tag: "Shader"
  readonly image: Image
  readonly shader: Layers.NativeProgram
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
type Instances = Omit<Drawn.Instances, "inputs" | "placements"> & {
  readonly inputs: ReadonlyArray<{ readonly width: number; readonly height: number; readonly root: Command }>
  readonly placements: ReadonlyArray<readonly [number, number, number, number, number, number]>
}

type NativeDraw = Layers.NativeLayer | Layers.NativeShader | Layers.NativeSpace
type Command =
  | Instances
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
    const { SkiaRasterizer, methods, recorder } = binding
    const native: unknown = yield* Effect.acquireRelease(
      Effect.try({
        try: (): unknown => Reflect.construct(SkiaRasterizer, [[], onGpu]),
        catch: failed("createSurface"),
      }),
      (target) =>
        Effect.sync(() => {
          Reflect.apply(methods.close, target, [])
        }),
    )
    // The shaper owns immutable snapshots. A new face keeps all existing
    // indices stable, and in-flight frames keep their own native snapshot.
    const fonts = new Map<string, number>()
    const useFonts = Effect.try({
      try: () => {
        const engine = engineOf(assets.fonts)
        if (engine === undefined) return
        Reflect.apply(methods.useFonts, native, [engine])
        for (const [index, font] of assets.files.entries()) fonts.set(font.name, index)
      },
      catch: failed("createSurface"),
    })
    // The canvas may outlive the first frame to draw a file.
    const registeredImages = new Set<string>()
    const register = Effect.fnUntraced(function* (id: string, image: Assets.Image) {
      if (registeredImages.has(id)) return
      const href = `corte:image:${id}`
      // Assets refuses a picture of light where a view draws it. A frame built by hand can still name one.
      if (!("bytes" in image)) {
        return yield* failed("registerImage")(
          new Error(`Image "${id}" is an HDR or EXR, which a 3D sky reads and a flat image can't draw`),
        )
      }
      if (image.type === "image/svg+xml") {
        if (!Predicate.hasProperty(image, Prepared) || image[Prepared] === undefined) {
          return yield* failed("registerImage")(new Error(`Vector image "${id}" was not prepared by Assets.load`))
        }
        yield* Effect.try({
          try: () => {
            Reflect.apply(methods.addVector, native, [href, image[Prepared]])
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
      registeredImages.add(id)
    })
    const registerAnimation = Effect.fnUntraced(function* (id: string, video: Assets.VectorVideo) {
      if (registeredImages.has(`lottie:${id}`)) return
      if (!Predicate.hasProperty(video, Prepared) || video[Prepared] === undefined) {
        return yield* failed("registerImage")(new Error(`Lottie "${id}" was not prepared by Assets.load`))
      }
      const prepared = video[Prepared]
      yield* Effect.try({
        try: () => {
          Reflect.apply(methods.addAnimation, native, [`corte:lottie:${id}`, prepared])
        },
        catch: failed("registerImage"),
      })
      registeredImages.add(`lottie:${id}`)
    })
    // A frame as the native side draws it: its commands, the pixels they show, and its 3D.
    const described = (
      scene: Drawn.Frame,
      layers: Layers.Layers,
      registered: ReadonlyArray<Bitmap>,
      nativeDraws: ReadonlyMap<string, NativeDraw>,
    ) =>
      Effect.gen(function* () {
        const frames = new Map<string, string>()
        const rawFrames = new Map<string, Bitmap>()
        const visibleLayers = new Set<string>()
        const tiles = new Map<string, string>()
        const stages: Array<unknown> = []
        const stageIndex = new Map<unknown, number>()
        const fields = new Layers.ShaderFields()
        const spaces: Array<{ readonly stage: number; readonly frames: Layers.NativeSpace["frames"] }> = []
        const pictures = (values: Layers.NativeShader["inputs"]): Effect.Effect<Shader["inputs"], DrawError> =>
          Effect.forEach(values, ({ name, scene, layers }) =>
            command(scene.root, "r", layers).pipe(
              Effect.map((root) => [name, { width: scene.width, height: scene.height, root }] as const),
            ),
          ).pipe(Effect.map((entries) => Object.fromEntries(entries)))
        const command = (node: Drawn.Node, path: string, layers: Layers.Layers): Effect.Effect<Command, DrawError> => {
          if (node.opacity === 0) return Effect.succeed(empty)
          for (const tile of Tiles.of(node)) {
            const layer = layers.get(tile.name)
            if (layer !== undefined && "href" in layer) tiles.set(layer.href, tile.name)
          }
          switch (node._tag) {
            case "Path":
            case "Rect":
            case "Ellipse":
              return Effect.succeed(node)
            case "Instances": {
              if (node.placements.length === 0) return Effect.succeed(empty)
              const layer = layers.get(path)
              if (layer === undefined || !("textures" in layer)) {
                return Effect.fail(failed("draw")(`Missing textures for ${path}`))
              }
              const { textures } = layer
              const indices = new Map(textures.map(({ name }, index) => [name, index]))
              if (indices.size !== textures.length) {
                return Effect.fail(failed("draw")(`Duplicate texture name at ${path}`))
              }
              return Effect.gen(function* () {
                const inputs = yield* Effect.forEach(textures, ({ scene, layers }) =>
                  command(scene.root, "r", layers).pipe(
                    Effect.map((root) => ({ width: scene.width, height: scene.height, root })),
                  ),
                )
                // A hand-built Scene.Frame may still hold CSS colors. Views supply canonical hex.
                const placements = yield* Effect.try({
                  try: () =>
                    node.placements.map(({ x, y, scale = 1, rotation = 0, opacity = 1, tint, variant }) => {
                      const hex =
                        tint === undefined
                          ? "#ffffff"
                          : /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(tint)
                            ? tint
                            : readTint(tint)
                      const rgb = Number.parseInt(hex.slice(1, 7), 16)
                      const alpha = hex.length === 9 ? Number.parseInt(hex.slice(7), 16) : 255
                      const color = Math.round(opacity * alpha) * 0x1_00_00_00 + rgb
                      const index = variant === undefined && indices.size === 1 ? 0 : indices.get(variant ?? "")
                      if (index === undefined) {
                        throw new Error(
                          `Expected a variant from ${[...indices.keys()].join(", ")} at ${path}, got ${String(variant)}`,
                        )
                      }
                      return [x, y, scale, rotation, color, index] as const
                    }),
                  catch: failed("draw"),
                })
                return { ...node, inputs, placements } satisfies Instances
              })
            }
            case "Group":
            case "Pixels": {
              const found = layers.get(path)
              if (found !== undefined && "hidden" in found) return Effect.succeed(empty)
              // A leaf with blend or transform shares its wrapper's path. Let the leaf
              // bind its own native command, including Space's floating-point output.
              const layer =
                found !== undefined && "href" in found && !(node._tag === "Group" && node.same) ? found : undefined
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
                    return {
                      _tag: "Shader",
                      image,
                      columns: native.columns,
                      rows: native.rows,
                      shader: yield* fields.register(native.program),
                      inputs: yield* pictures(native.inputs),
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
                          linear: node.layer?.linear,
                          image,
                          columns: native.frame.width,
                          rows: native.frame.height,
                          placement: native.placement,
                          filters:
                            native.filters.kind === "BuiltIn"
                              ? native.filters
                              : {
                                  kind: "SkSL",
                                  passes: yield* Effect.forEach(native.filters.passes, ({ shader, inputs }) =>
                                    Effect.all({ shader: fields.register(shader), inputs: pictures(inputs) }),
                                  ),
                                },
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
                  return { ...node, inputs: undefined, mask, order: undefined, backdrop: undefined, children: [child] }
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
                  const image = assets.images.get(node.asset)
                  if (image === undefined) {
                    return yield* new MissingAsset({ kind: "image", key: node.asset })
                  }
                  yield* register(node.asset, image)
                } else {
                  const clip = assets.videos.get(node.asset)
                  if (clip === undefined) return yield* new MissingAsset({ kind: "video", key: node.asset })
                  // A Lottie is read once and drawn at the node's time, as vectors.
                  if (clip.kind === "vector") {
                    href = `corte:lottie:${node.asset}`
                    yield* registerAnimation(node.asset, clip)
                    return { ...node, _tag: "Image" as const, href }
                  }
                  const key = `${node.asset}@${node.time}`
                  const known = frames.get(key)
                  if (known !== undefined) href = known
                  else {
                    const span = Effect.withSpan(Measure.drawing.footage, {
                      attributes: { [Measure.name]: node.asset },
                    })
                    const frame = yield* Layers.Trace.frameAt(node.asset, clip, node.time).pipe(span)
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
        const pixels: Array<Bitmap> = []
        for (const bitmap of registered) {
          const tile = tiles.get(bitmap.href)
          if (tile !== undefined) pixels.push({ ...bitmap, href: tile })
          if (visibleLayers.has(bitmap.href)) pixels.push(bitmap)
        }
        pixels.push(...rawFrames.values())
        return { root, pixels, stages, spaces, buffers: fields.buffers }
      })
    const drawWith = (
      scene: Drawn.Frame,
      layers: Layers.Layers,
      registered: ReadonlyArray<Bitmap>,
      nativeDraws: ReadonlyMap<string, NativeDraw>,
      output: "layer" | "rgba" | "png",
      background?: number,
    ) =>
      Effect.gen(function* () {
        const { root, pixels, stages, spaces, buffers } = yield* described(scene, layers, registered, nativeDraws)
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
                buffers,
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
        if (fonts.size !== assets.files.length) yield* useFonts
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
    const record: Canvas["record"] = <E, R>(
      options: RecordOptions,
      frame: (
        frame: Film.FrameIndex,
        record: (recordable: Recordable) => Effect.Effect<void, DrawError>,
      ) => Effect.Effect<void, E, R>,
    ) =>
      Stream.callback<Recorded | Encoded, E | DrawError | PartError, R>(
        Effect.fnUntraced(function* (queue) {
          const background = yield* backgroundOf(options.background)
          if (options.pixels === "yuv420p" && background !== undefined && (background & 0xff) !== 0xff) {
            return yield* failed("draw")(new Error("Use an opaque background for yuv420p or record rgba to keep alpha"))
          }
          const recording = yield* Effect.acquireRelease(
            Effect.try({
              try: (): unknown =>
                Reflect.apply(methods.record, native, [
                  {
                    width: options.width,
                    height: options.height,
                    yuv: options.pixels === "yuv420p",
                    background,
                    parts: options.parts.map((part) => ({
                      start: part.startFrame,
                      frames: part.durationInFrames,
                      command: part.command,
                      h264: videoOf(part),
                    })),
                    encoding: options.encoding,
                    // A GPU draws fast with few frames at once; a CPU needs about half the cores.
                    drawing: onGpu
                      ? Math.min(options.concurrency, Math.max(2, Math.min(8, Math.round(options.concurrency / 3))))
                      : Math.max(1, Math.round(options.concurrency / 2)),
                  },
                ]),
              catch: failed("createSurface"),
            }),
            (recording) =>
              Effect.sync(() => {
                Reflect.apply(recorder.close, recording, [])
              }),
          )
          // What a frame is recorded from, described and handed over: drawn where it's recorded.
          const hand = (index: Film.FrameIndex, source: Recordable) => {
            if (source._tag === "Pixels") {
              return Effect.try({
                try: () => {
                  Reflect.apply(recorder.put, recording, [native, index, source.rgba])
                },
                catch: failed("draw"),
              })
            }
            return resolved(source.scene).pipe(
              Effect.flatMap(({ scene, layers, registered, nativeDraws }) =>
                described(scene, layers, registered, nativeDraws),
              ),
              Effect.flatMap(({ root, pixels, stages, spaces, buffers }) =>
                Effect.try({
                  try: () => {
                    Reflect.apply(recorder.draw, recording, [
                      native,
                      index,
                      JSON.stringify(root),
                      pixels,
                      stages,
                      spaces,
                      source.keep === true,
                      buffers,
                    ])
                  },
                  catch: failed("draw"),
                }),
              ),
              Effect.catchTag("TextWithoutFontError", (error) => Effect.fail(error.inFrame(index))),
            )
          }
          // A frame the recording asked for. One that can't be recorded stops the recording, and
          // ends the stream as it failed.
          const ask = (index: Film.FrameIndex) =>
            Effect.suspend(() => {
              let handed = false
              return frame(index, (source) =>
                Effect.suspend(() => {
                  if (handed) return Effect.die(`frame ${index} was recorded twice`)
                  handed = true
                  return hand(index, source)
                }),
              ).pipe(
                Effect.andThen(
                  Effect.suspend(() => (handed ? Effect.void : Effect.die(`frame ${index} was never recorded`))),
                ),
              )
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.sync(() => {
                  Reflect.apply(recorder.abandon, recording, [`frame ${index} couldn't be recorded`])
                }).pipe(Effect.andThen(Queue.failCause(queue, cause))),
              ),
            )
          for (;;) {
            const turn = yield* Effect.tryPromise({
              try: (): Promise<unknown> => Promise.resolve(Reflect.apply(recorder.turn, recording, [])),
              catch: failed("draw"),
            }).pipe(Effect.flatMap((turn) => decodeTurn(turn).pipe(Effect.mapError(failed("draw")))))
            yield* Queue.offerAll(queue, [
              ...turn.recorded.map((recorded): Recorded => ({
                _tag: "Recorded",
                frame: Film.FrameIndex.make(recorded.frame),
                rasterMs: recorded.rasterMs,
                color: `#${recorded.color.toString(16).padStart(6, "0")}`,
                thumbnail:
                  recorded.picture === undefined
                    ? Option.none()
                    : Option.some({
                        width: recorded.pictureWidth,
                        height: recorded.pictureHeight,
                        rgba: recorded.picture,
                      }),
                rgba: Option.fromUndefinedOr(recorded.rgba),
              })),
              // A part encoded: written every frame, and its process exited well.
              ...turn.ended.flatMap((ended): ReadonlyArray<Encoded> =>
                ended.unavailable === undefined && ended.code === 0 && ended.whole
                  ? [{ _tag: "Encoded", part: ended.part, stderr: ended.stderr }]
                  : [],
              ),
            ])
            // The first process that ended by itself without encoding its part fails the recording.
            // One the recording stopped, having failed elsewhere, isn't news.
            for (const ended of turn.ended) {
              if (ended.stopped || (ended.unavailable === undefined && ended.code === 0 && ended.whole)) continue
              const reason =
                ended.unavailable !== undefined
                  ? new ProcessNotStartedError({ cause: ended.unavailable })
                  : ended.code === 0
                    ? new ProcessLeftEarlyError({ stderr: ended.stderr })
                    : ended.code !== undefined
                      ? new ProcessFailedError({ code: ended.code, stderr: ended.stderr })
                      : new ProcessKilledError({ signal: ended.signal ?? "a signal", stderr: ended.stderr })
              return yield* Queue.fail(queue, new PartError({ part: ended.part, reason }))
            }
            if (turn.done) return yield* Queue.end(queue)
            // Anything else that stops it is a frame that didn't draw.
            if (turn.failure !== undefined) return yield* Queue.fail(queue, failed("draw")(turn.failure))
            yield* Effect.forEach(turn.wanted, (index) => Effect.forkScoped(ask(Film.FrameIndex.make(index))), {
              discard: true,
            })
          }
        }),
        // Recorded events can carry full RGBA frames. Stop asking for more turns when the
        // cache or the progress consumer falls behind.
        { bufferSize: options.concurrency },
      )
    const canvas: Canvas = {
      rgba: (frame, options) =>
        Effect.flatMap(backgroundOf(options?.background), (background) => draw(frame, false, background)),
      png: (frame) => draw(frame, true),
      record,
    }
    return Layers.Trace.reporting(canvas)
  })

const layerFor = (
  select: (binding: Binding) => Effect.Effect<Device["Service"], RasterError>,
): Layer.Layer<Rasterizer | Device, RasterError, Path.Path> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const binding = yield* load()
      const device = yield* select(binding)
      return Context.make(
        Rasterizer,
        Layers.Trace.reporting({ prepare: (assets) => prepare(binding, assets, device.info._tag === "Gpu") }),
      ).pipe(
        Context.add(Device, device),
        Context.add(
          WorkerUrl,
          new URL(`./render-worker.${import.meta.url.endsWith(".ts") ? "ts" : "js"}`, import.meta.url),
        ),
      )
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
