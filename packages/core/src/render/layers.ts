import { fromLinear, toLinear } from "@corte/runtime/Color"
import * as Sheet from "../layout/sheet.ts"
// Renderer-neutral layer planning, layer/pixel-source resolution and missing-font validation.
// Resolves offscreen layers and pixel sources using the shared scene geometry and visibility rules
// from `geometry.ts`.
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import * as Tiles from "../scene/tiles.ts"
import * as Trace from "./trace.ts"
import * as Filters from "../pixels/filters.ts"
import { type NativeSpaceBinding, type WorldFrame, nativeSpaceBinders } from "../space/gpu.ts"
import * as Measure from "@corte/runtime/Measure"
import * as Sksl from "../pixels/sksl.ts"
import * as Pixels from "../pixels.ts"
import type * as Metrics from "../text/metrics.ts"
import * as Drawn from "../layout/drawn.ts"
import * as Geometry from "../layout/geometry.ts"
import { MissingAsset, TextWithoutFontError } from "../assets/errors.ts"
import { layoutText } from "../layout/text-lines.ts"

export { Trace }
export { Fields as ShaderFields, type NativeProgram } from "../pixels/sksl.ts"

/**
 * A layer drawn to pixels: their image href, and the box they cover in the layer group's own
 * coordinates.
 *
 * @category models
 */
export interface Layer {
  readonly href: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly sampling: Drawn.Sampling
  readonly opacity?: number
}

// A hidden group has no entries for its descendants. Keep that decision so
// command generation can skip the entire subtree, including the mask.
const hidden = { hidden: true } as const
type Resolved = Layer | { readonly textures: NativeShader["inputs"] } | typeof hidden

/**
 * A frame's layers and batches, resolved: `resolveLayers` makes them, and renderers show each in place of its
 * group's children. Keyed by where each layer group is in the frame.
 *
 * @category models
 */
export type Layers = ReadonlyMap<string, Resolved>

export const noLayers: Layers = new Map()

// Layers: groups drawn to pixels of their own, which the frame then shows as images.

const hasBitmaps = (node: Drawn.Node): boolean =>
  node._tag === "Instances" ||
  Tiles.of(node).length > 0 ||
  node._tag === "Pixels" ||
  (node._tag === "Group" &&
    (node.layer !== undefined || node.children.some(hasBitmaps) || (node.mask?.some(hasBitmaps) ?? false)))

/** What a frame draws to pixels before compositing: a layer group, or pixels from a source. */
type Placement =
  | { readonly kind: "hidden"; readonly path: string }
  | { readonly kind: "pattern"; readonly tile: Drawn.Pattern; readonly path: string }
  | {
      readonly kind: "layer"
      readonly node: Drawn.Group
      readonly layer: Drawn.Layer
      readonly path: string
      /** From the layer's own coordinates to the frame's pixels. */
      readonly toFrame: Geometry.Affine
      readonly viewport: Geometry.Bounds
    }
  | { readonly kind: "textures"; readonly node: Drawn.Instances; readonly path: string }
  | {
      readonly kind: "pixels"
      readonly node: Drawn.Pixels
      readonly path: string
      /** From the coordinates the node's box is in to the frame's pixels. */
      readonly toFrame: Geometry.Affine
      readonly viewport: Geometry.Bounds
    }

/** The layers and pixels a frame draws itself. The ones inside its layers are theirs to draw. */
const layersIn = ({ root, width, height }: Drawn.Frame, fonts: Metrics.Fonts): ReadonlyArray<Placement> => {
  const found: Array<Placement> = []
  // `seen`: what the groups above let show, in the frame's pixels. What shows nothing isn't drawn,
  // nor what it holds, as scene inspection passes it by: faded out, clipped away, or under a mask
  // that paints nothing.
  const visit = (
    node: Drawn.Node,
    path: string,
    outside: Geometry.Affine,
    seen: Geometry.Bounds | undefined,
    viewport: Geometry.Bounds,
  ): void => {
    if (Geometry.fadedOut(node)) return
    if (node._tag === "Instances" && node.placements.length > 0) found.push({ kind: "textures", node, path })
    if (node._tag !== "Group" || node.layer === undefined) {
      for (const tile of Tiles.of(node)) found.push({ kind: "pattern", tile, path })
    }
    if (node._tag === "Pixels") found.push({ kind: "pixels", node, path, toFrame: outside, viewport })
    if (node._tag !== "Group") return
    const inside = Geometry.compose(outside, Geometry.affineOf(node))
    const sight = Geometry.sightOf(node, inside, seen, fonts)
    if (sight === undefined) {
      found.push({ kind: "hidden", path })
      return
    }
    // A layer's mask is drawn in the frame, over its pixels.
    node.mask?.forEach((child, index) => visit(child, Geometry.maskPath(path, index), inside, sight.mask, viewport))
    // Draw the whole rest box into the sheet, even when it starts outside the frame.
    // Its mask is applied afterwards, so it keeps the enclosing viewport.
    const rest = node.deformation === undefined ? viewport : (sight.rest ?? viewport)
    if (node.layer !== undefined) {
      found.push({ kind: "layer", node, layer: node.layer, path, toFrame: inside, viewport: rest })
      return
    }
    node.children.forEach((child, index) =>
      visit(child, Geometry.childPath(node, path, index), inside, sight.rest, rest),
    )
  }
  if (hasBitmaps(root)) {
    visit(root, Geometry.rootPath, Geometry.identity, undefined, { left: 0, top: 0, right: width, bottom: height })
  }
  return found
}

// Grid edges that land on a whole pixel stay there, whatever the floating point says.
const tolerance = 1e-6

/**
 * How far past a whole frame pixel a layer's grid starts, in its pixels, when its pixels are the
 * frame's: shown unturned and at their own size, they land on the frame's pixels as drawn, never
 * resampled, so a pattern of single pixels stays sharp at any position. Otherwise none.
 */
const offsetOf = ({ a, b, c, d, e, f }: Geometry.Affine, resolution: number) => {
  const same = (value: number, to: number) => Math.abs(value - to) <= tolerance * Math.max(1, Math.abs(to))
  if (!(same(a, resolution) && same(d, resolution) && same(b, 0) && same(c, 0))) return { x: 0, y: 0 }
  const past = (value: number) => {
    const fraction = value - Math.floor(value)
    return fraction < tolerance || fraction > 1 - tolerance ? 0 : fraction
  }
  return { x: past(e), y: past(f) }
}

/**
 * Where a layer's pixels go: a frame at least as big as the one the layer is in, so a rasterizer
 * draws it on the surface it already has, with the layer's children on a grid of `resolution`
 * pixels a unit. The grid covers what the frame can show of the layer, and `reach` units more on
 * every side, which its filters read. It starts from the layer's own origin, or, for a layer whose
 * pixels are the frame's, from the frame pixel the origin falls in, so they land on the frame's.
 */
const planLayer = (
  { node, layer, toFrame, viewport }: Extract<Placement, { readonly kind: "layer" }>,
  { width, height }: Drawn.Viewport,
  reach: number,
) => {
  const { a, b, c, d, e, f } = toFrame
  const determinant = a * d - b * c
  // Scaled to nothing, the layer shows nothing.
  if (!(Math.abs(determinant) > 1e-12)) return undefined
  // The source viewport in the layer's own coordinates. Keep the frame's raster budget.
  const corners = [
    [viewport.left, viewport.top],
    [viewport.right, viewport.top],
    [viewport.left, viewport.bottom],
    [viewport.right, viewport.bottom],
  ].map(
    ([x = 0, y = 0]) => [(d * (x - e) - c * (y - f)) / determinant, (a * (y - f) - b * (x - e)) / determinant] as const,
  )
  const shown = {
    left: Math.min(...corners.map(([x]) => x)),
    right: Math.max(...corners.map(([x]) => x)),
    top: Math.min(...corners.map(([, y]) => y)),
    bottom: Math.max(...corners.map(([, y]) => y)),
  }
  // Never finer than the frame shows the layer in any direction, and at least one pixel across.
  const finest = Math.min(layer.resolution ?? 1, Geometry.stretchOf(toFrame))
  // What its filters read past the frame, as many pixels as the frame has across at most.
  const margin = Math.min(reach, Math.max(width, height) / finest)
  const left = shown.left - margin
  const right = shown.right + margin
  const top = shown.top - margin
  const bottom = shown.bottom + margin
  let resolution = Math.max(finest, 1 / Math.max(right - left, bottom - top))
  const surface = {
    width: width + 2 * Math.ceil(margin * resolution),
    height: height + 2 * Math.ceil(margin * resolution),
  }
  // In the grid's pixels, `offset` from the layer's origin.
  const grid = (share: number, offset: { readonly x: number; readonly y: number }) => ({
    x: Math.floor(left * share + offset.x + tolerance),
    y: Math.floor(top * share + offset.y + tolerance),
    columns: Math.max(
      1,
      Math.ceil(right * share + offset.x - tolerance) - Math.floor(left * share + offset.x + tolerance),
    ),
    rows: Math.max(
      1,
      Math.ceil(bottom * share + offset.y - tolerance) - Math.floor(top * share + offset.y + tolerance),
    ),
  })
  let offset = offsetOf(toFrame, resolution)
  let cells = grid(resolution, offset)
  // A turned layer can need more pixels than the frame has: it gets as many as fit.
  if (cells.columns > surface.width || cells.rows > surface.height) {
    resolution = Math.min(
      resolution,
      Math.max(1, surface.width - 1) / (right - left),
      Math.max(1, surface.height - 1) / (bottom - top),
    )
    offset = { x: 0, y: 0 }
    cells = grid(resolution, offset)
  }
  // Where the layer's origin is in its pixels.
  const origin = { x: offset.x - cells.x, y: offset.y - cells.y }
  const columns = Math.min(surface.width, cells.columns)
  const rows = Math.min(surface.height, cells.rows)
  // Its pixels hold what the group draws: its box behind its children, in their zIndex order.
  const { backdrop, children, order } = node
  return {
    frame: Drawn.Frame({
      width: columns,
      height: rows,
      root: Drawn.Group({
        antialias: layer.antialias ?? true,
        translate: origin,
        transform: { scale: resolution },
        ...(backdrop === undefined ? {} : { backdrop }),
        ...(order === undefined ? {} : { order }),
        children,
      }),
    }),
    columns,
    rows,
    /** Where the layer's box is in its pixels, which its filters are measured on. */
    placement: {
      box: {
        left: origin.x,
        top: origin.y,
        width: (node.size?.width ?? 0) * resolution,
        height: (node.size?.height ?? 0) * resolution,
      },
      scale: resolution,
    },
    place: {
      x: -origin.x / resolution,
      y: -origin.y / resolution,
      width: columns / resolution,
      height: rows / resolution,
    },
  }
}

/**
 * How many pixels a source draws its box with: as many as the frame shows the box with in its
 * most stretched direction, or a `resolution` share of them. Nothing for a box out of the frame.
 */
const planPixels = ({ node, toFrame, viewport }: Extract<Placement, { readonly kind: "pixels" }>) => {
  const { x, y, width: across, height: down } = node
  const { a, b, c, d, e, f } = toFrame
  const corners = [
    [x, y],
    [x + across, y],
    [x, y + down],
    [x + across, y + down],
  ].map(([px = 0, py = 0]) => [a * px + c * py + e, b * px + d * py + f] as const)
  const outside =
    corners.every(([cx]) => cx < viewport.left) ||
    corners.every(([cx]) => cx > viewport.right) ||
    corners.every(([, cy]) => cy < viewport.top) ||
    corners.every(([, cy]) => cy > viewport.bottom)
  return outside ? undefined : Geometry.pixelSize(node, toFrame)
}

type LayerPlacement = Extract<Placement, { readonly kind: "layer" }>
type PixelsPlacement = Extract<Placement, { readonly kind: "pixels" }>

/** Where the node at a path in a frame drawn for a layer or an input is in the frame around it. */
type Within = (path: string) => string

/** A layer's frame: its root is the layer group itself. */
const layerWithin =
  ({ path }: LayerPlacement): Within =>
  (inner) =>
    inner.startsWith(Geometry.rootPath) ? path + inner.slice(Geometry.rootPath.length) : path

/** An input's frame: its root is the input, and its children are the input's. */
const inputWithin =
  ({ path }: { readonly path: string }, index: number): Within =>
  (inner) =>
    Geometry.inputPath(path, index) + inner.slice(Geometry.rootPath.length)

/** Text without a font in a frame drawn for a layer or an input, named where it is in the frame around it. */
const rebased =
  (within: Within) =>
  <E>(error: E | TextWithoutFontError): E | TextWithoutFontError =>
    error instanceof TextWithoutFontError
      ? new TextWithoutFontError({
          node: within(error.node),
          text: error.text,
          ...(error.frame === undefined ? {} : { frame: error.frame }),
          ...(error.unavailable === undefined ? {} : { unavailable: error.unavailable }),
        })
      : error

/** A layer a native rasterizer draws and filters directly without JS pixels. */
export interface NativeLayer {
  readonly frame: Drawn.Frame
  readonly layers: Layers
  readonly samples?: ReadonlyArray<{ readonly frame: Drawn.Frame; readonly layers: Layers }>
  readonly columns: number
  readonly rows: number
  readonly placement: Pixels.Placement
  readonly filters:
    | { readonly kind: "BuiltIn"; readonly passes: ReadonlyArray<Filters.NativeFilter> }
    | {
        readonly kind: "SkSL"
        readonly passes: ReadonlyArray<{ readonly shader: Sksl.Program; readonly inputs: NativeShader["inputs"] }>
      }
}

/** An SkSL source whose input scenes a rasterizer can draw on its own backend. */
export interface NativeShader {
  readonly columns: number
  readonly rows: number
  readonly program: Sksl.Program
  readonly inputs: ReadonlyArray<{ readonly name: string; readonly scene: Drawn.Frame; readonly layers: Layers }>
}

/** A 3D Space source whose input scenes and output a rasterizer can draw natively without CPU round trips. */
export interface NativeSpace {
  readonly columns: number
  readonly rows: number
  readonly stage: unknown
  readonly frames: ReadonlyArray<WorldFrame>
  readonly inputs: ReadonlyArray<{
    readonly scene: Drawn.Frame
    readonly layers: Layers
    readonly pixelated: boolean
    readonly color: boolean
  }>
}

/**
 * How layers are resolved: `frame` draws or writes a frame whose own layers are resolved, and
 * `layer` and `pixels` make the href of a layer's picture and of a pixels node's from what it gave.
 */
interface Resolver<A, E> {
  readonly checkTextures?: boolean
  readonly pattern: (tile: Drawn.Pattern, pixels: A) => Effect.Effect<string, E>
  readonly frame: (frame: Drawn.Frame, layers: Layers) => Effect.Effect<A, E>
  readonly exposures: (
    frame: Drawn.Frame,
    samples: ReadonlyArray<Effect.Effect<A, E | TextWithoutFontError>>,
  ) => Effect.Effect<A, E | TextWithoutFontError>
  /** How far, in the layer's units, its filters read past what the frame shows of it. */
  readonly reach: (placement: LayerPlacement) => Effect.Effect<number, E>
  readonly nativeShader?: {
    readonly bind: (node: Drawn.Pixels) => Effect.Effect<Sksl.Program | undefined, E>
    readonly register: (shader: NativeShader) => string
  }
  readonly nativeSpace?: {
    readonly bind: (
      node: Drawn.Pixels,
      size: Pick<Pixels.Canvas, "width" | "height">,
      linearPath: string | undefined,
    ) => Effect.Effect<NativeSpaceBinding | undefined, E>
    readonly register: (space: NativeSpace) => string
  }
  readonly nativeFilters?: (placement: LayerPlacement) => NativeLayer["filters"]["kind"] | undefined
  readonly nativeLayer?: (
    placement: LayerPlacement,
    plan: NonNullable<ReturnType<typeof planLayer>>,
    layers: Layers,
    kind: NativeLayer["filters"]["kind"],
    inputs: ReadonlyArray<NativeShader["inputs"][number] & { readonly pass: number }>,
    samples?: NativeLayer["samples"],
  ) => Effect.Effect<string, E>
  readonly layer: (
    placement: LayerPlacement,
    plan: NonNullable<ReturnType<typeof planLayer>>,
    drawn: A,
    inputs: ReadonlyArray<{ readonly input: Drawn.PixelsInput & { readonly pass: number }; readonly drawn: A }>,
  ) => Effect.Effect<string, E>
  readonly pixels: (
    placement: PixelsPlacement,
    plan: NonNullable<ReturnType<typeof planPixels>>,
    inputs: ReadonlyArray<{ readonly input: Drawn.PixelsInput<Drawn.Node>; readonly drawn: A }>,
  ) => Effect.Effect<string, E>
}

/** A frame's layers and pixels from sources, innermost first, as a resolver draws or writes them. */
const resolveWith = <A, E>(scene: Drawn.Frame, fonts: Metrics.Fonts, resolver: Resolver<A, E>) => {
  const resolve: (frame: Drawn.Frame, linearPath?: string) => Effect.Effect<Layers, E | TextWithoutFontError> =
    Effect.fnUntraced(function* (frame, linearPath) {
      const placements = layersIn(frame, fonts)
      if (placements.length === 0) return noLayers
      // A frame drawn for a layer or an input names text without a font in it where it is in this one.
      const inPlace = (inner: Drawn.Frame, within: Within) =>
        resolve(inner).pipe(
          Effect.flatMap((layers) => resolver.frame(inner, layers)),
          Effect.mapError(rebased(within)),
        )
      const pictures = <I extends Drawn.PixelsInput>(
        placement: { readonly path: string },
        given: ReadonlyArray<I>,
        plan?: { readonly columns: number; readonly rows: number },
      ) => {
        const inputs = given.map((input, index) => {
          // Only the raster changes. Text, alignment and Video.Size stay in the layout box.
          const width = input.followsSource && plan ? plan.columns : input.width
          const height = input.followsSource && plan ? plan.rows : input.height
          return {
            input: { ...input, width, height },
            within: inputWithin(placement, index),
            scene: Drawn.Frame({
              width,
              height,
              root: Drawn.Group({
                // Source inputs start their own raster, including on the native worker.
                antialias: true,
                ...(input.followsSource
                  ? { transform: { scaleX: width / input.width, scaleY: height / input.height } }
                  : {}),
                children: input.children,
                ...(input.order === undefined ? {} : { order: input.order }),
              }),
            }),
          }
        })
        const resolveInputs = () =>
          Effect.forEach(inputs, ({ input, within, scene }) =>
            resolve(scene).pipe(
              Effect.map((layers) => ({ ...input, scene, layers })),
              Effect.mapError(rebased(within)),
            ),
          )
        return { inputs, resolveInputs }
      }
      const drawn = new Map<string, Resolved>()
      for (const placement of placements) {
        if (placement.kind === "pattern") {
          const { tile } = placement
          const { name, width, height, children, order } = tile
          if (drawn.has(name)) continue
          const pixels = yield* inPlace(
            Drawn.Frame({ width, height, root: Drawn.Group({ children, order }) }),
            (inner) => name + inner.slice(1),
          )
          const href = yield* resolver.pattern(tile, pixels)
          drawn.set(name, { href, x: 0, y: 0, width, height, sampling: "smooth" })
          continue
        }
        if (placement.kind === "hidden") {
          drawn.set(placement.path, hidden)
          continue
        }
        if (placement.kind !== "layer") {
          const plan = placement.kind === "pixels" ? planPixels(placement) : undefined
          if (placement.kind === "pixels" && plan === undefined) continue
          const { inputs, resolveInputs } = pictures(placement, placement.node.inputs ?? [], plan)
          if (placement.kind === "textures") {
            const textures = yield* resolveInputs()
            if (resolver.checkTextures) {
              yield* Effect.forEach(
                textures,
                ({ scene, layers }, i) =>
                  resolver.frame(scene, layers).pipe(Effect.mapError(rebased(inputWithin(placement, i)))),
                { discard: true },
              )
            }
            drawn.set(placement.path, { textures })
            continue
          }
          if (plan === undefined) continue
          const { node } = placement
          const shader = resolver.nativeShader
          const program = shader === undefined ? undefined : yield* shader.bind(node)
          const trace = yield* Trace.current
          // Space keys its own resources. Resolve its drawings normally so their
          // video, pixel source and filter dependencies still reach the trace.
          const space = program === undefined ? resolver.nativeSpace : undefined
          const spaceBinding =
            space === undefined
              ? undefined
              : yield* space.bind(node, { width: plan.columns, height: plan.rows }, linearPath)
          let href: string
          if (shader !== undefined && program !== undefined) {
            const drawnInputs = yield* resolveInputs()
            if (trace !== undefined) {
              yield* trace.shader(
                program,
                given(node.params),
                drawnInputs.map(({ name }) => name),
              )
            }
            href = shader.register({ ...plan, program, inputs: drawnInputs })
          } else if (space !== undefined && spaceBinding !== undefined) {
            const drawnInputs = yield* Effect.forEach(inputs, ({ within, scene }, index) =>
              resolve(scene).pipe(
                Effect.map((layers) => ({
                  scene,
                  layers,
                  pixelated: spaceBinding.textures[index]?.pixelated ?? false,
                  color: spaceBinding.textures[index]?.color ?? true,
                })),
                Effect.mapError(rebased(within)),
              ),
            )
            href = space.register({
              ...plan,
              stage: spaceBinding.stage,
              frames: spaceBinding.frames,
              inputs: drawnInputs,
            })
          } else {
            const drawnInputs = yield* Effect.forEach(inputs, ({ input, scene, within }) =>
              inPlace(scene, within).pipe(Effect.map((drawn) => ({ input, drawn }))),
            )
            href = yield* resolver.pixels(placement, plan, drawnInputs)
          }
          drawn.set(placement.path, {
            href,
            x: node.x,
            y: node.y,
            width: node.width,
            height: node.height,
            sampling: node.sampling ?? "smooth",
            ...(node.opacity === undefined ? {} : { opacity: node.opacity }),
          })
          continue
        }
        const plan = planLayer(placement, frame, yield* resolver.reach(placement))
        if (plan === undefined) {
          drawn.set(placement.path, hidden)
          continue
        }
        const exposures = placement.layer.composite === "average" && plan.frame.root.children.length > 1
        const { inputs, resolveInputs } = pictures(placement, placement.node.inputs ?? [], {
          columns: Math.max(1, Math.ceil(plan.placement.box.width)),
          rows: Math.max(1, Math.ceil(plan.placement.box.height)),
        })
        const native = resolver.nativeFilters?.(placement)
        if (resolver.nativeLayer !== undefined && native !== undefined) {
          const images = yield* resolveInputs()
          if (exposures) {
            const samples = yield* Effect.forEach(plan.frame.root.children, (child, index) => {
              const sampleFrame: Drawn.Frame = {
                ...plan.frame,
                root: { ...plan.frame.root, children: [child], order: undefined },
              }
              const path = Geometry.childPath(placement.node, placement.path, index)
              return resolve(sampleFrame).pipe(
                Effect.map((innerLayers) => ({ frame: sampleFrame, layers: innerLayers })),
                Effect.mapError(rebased((inner) => path + inner.slice(`${Geometry.rootPath}.0`.length))),
              )
            })
            drawn.set(placement.path, {
              href: yield* resolver.nativeLayer(placement, plan, noLayers, native, images, samples),
              ...plan.place,
              sampling: placement.layer.sampling ?? "smooth",
            })
            continue
          }
          const innerLayers = yield* resolve(plan.frame, placement.layer.linear ? placement.path : linearPath).pipe(
            Effect.mapError(rebased(layerWithin(placement))),
          )
          drawn.set(placement.path, {
            href: yield* resolver.nativeLayer(placement, plan, innerLayers, native, images),
            ...plan.place,
            sampling: placement.layer.sampling ?? "smooth",
          })
          continue
        }
        const pixels = yield* exposures
          ? resolver.exposures(
              plan.frame,
              plan.frame.root.children.map((child, index) => {
                const path = Geometry.childPath(placement.node, placement.path, index)
                return inPlace(
                  { ...plan.frame, root: { ...plan.frame.root, children: [child], order: undefined } },
                  (inner) => path + inner.slice(`${Geometry.rootPath}.0`.length),
                )
              }),
            )
          : inPlace(plan.frame, layerWithin(placement))
        drawn.set(placement.path, {
          href: yield* resolver.layer(
            placement,
            plan,
            pixels,
            yield* Effect.forEach(inputs, ({ input, scene, within }) =>
              inPlace(scene, within).pipe(Effect.map((drawn) => ({ input, drawn }))),
            ),
          ),
          ...plan.place,
          sampling: placement.layer.sampling ?? "smooth",
        })
      }
      return drawn
    })
  return resolve(scene)
}

/** A filter's failure, saying which layer it filtered. */
const onLayer =
  (path: string) =>
  ({ source, reason }: Pixels.SourceError): Pixels.SourceError =>
    new Pixels.SourceError({ source, reason, layer: path })

// Params a frame leaves out are an empty struct; any it gives, `null` included, are given as they are.
const given = (params: Schema.Json | undefined): Schema.Json => (params === undefined ? {} : params)

// How far a layer's filters read past it, in its units: the sum of their reaches.
const reachOf = (filters: ReadonlyMap<string, Pixels.FilterDrawer>) =>
  Effect.fnUntraced(function* ({ layer, path }: LayerPlacement) {
    let reach = 0
    for (const { filter, params } of layer.filters ?? []) {
      const drawer = filters.get(filter) ?? Filters.byName.get(filter)?.drawer
      if (drawer === undefined) return yield* new MissingAsset({ kind: "filter", key: filter })
      const input = given(params)
      const distance = yield* drawer.reach(input).pipe(Effect.mapError(onLayer(path)))
      if (!Filters.isBuiltIn(filter)) {
        const trace = yield* Trace.current
        if (trace !== undefined) {
          yield* trace.filter(filter, drawer, input, distance).pipe(Effect.mapError(onLayer(path)))
        }
      }
      reach += distance
    }
    return reach
  })

const linearChannel = Float64Array.from({ length: 256 }, (_, channel) => toLinear(channel / 255))

// Each sample is straight RGBA. Weight linear color by coverage before combining the samples,
// then return straight RGBA so the frame can composite the result once over what's behind it.
const averageExposures = <E>(
  { width, height }: Drawn.Frame,
  samples: ReadonlyArray<Effect.Effect<Uint8Array, E>>,
): Effect.Effect<Uint8Array, E> =>
  Effect.gen(function* () {
    const sum = new Float32Array(width * height * 4)
    for (const draw of samples) {
      const pixels = yield* draw
      if (pixels.length !== sum.length) {
        return yield* Effect.die(new Error(`An exposure drew ${pixels.length} bytes, expected ${sum.length}`))
      }
      for (let offset = 0; offset < pixels.length; offset += 4) {
        const alpha = pixels[offset + 3] ?? 0
        if (alpha === 0) continue
        for (let channel = offset; channel < offset + 3; channel++) {
          sum[channel] = (sum[channel] ?? 0) + (linearChannel[pixels[channel] ?? 0] ?? 0) * alpha
        }
        sum[offset + 3] = (sum[offset + 3] ?? 0) + alpha
      }
    }
    const pixels = new Uint8Array(sum.length)
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const alpha = sum[offset + 3] ?? 0
      const coverage = Math.round(alpha / samples.length)
      if (coverage === 0) continue
      for (let channel = offset; channel < offset + 3; channel++) {
        pixels[channel] = Math.round(255 * fromLinear((sum[channel] ?? 0) / alpha))
      }
      pixels[offset + 3] = coverage
    }
    return pixels
  })

/**
 * Draws a frame's layers and its pixels from sources, innermost first, for a rasterizer to show.
 * A rasterizer passes `draw`, which draws a frame whose own layers are already
 * drawn as straight RGBA over transparency, `register`, which makes straight RGBA an image it can
 * draw, under the href it returns, and the film's declared `sources` and its `filters`,
 * corte's own included. A frame without layers or sources costs one walk of its tree. Text without
 * a font in a layer or an input is named where it is in `scene`.
 *
 * @category rendering
 */
export const resolveLayers = <E>({
  scene,
  fonts,
  sources,
  filters,
  draw,
  register,
  nativeLayer,
  nativeShader,
  nativeSpace,
}: {
  readonly scene: Drawn.Frame
  readonly fonts: Metrics.Fonts
  readonly sources: ReadonlyMap<string, Pixels.Drawer>
  readonly filters: ReadonlyMap<string, Pixels.FilterDrawer>
  readonly draw: (frame: Drawn.Frame, layers: Layers) => Effect.Effect<Uint8Array, E>
  readonly register: (pixels: Pixels.Canvas) => Effect.Effect<string, E>
  /**
   * Draws a layer with a native filter chain and returns its href without round-tripping pixels.
   */
  readonly nativeLayer?: ((layer: NativeLayer) => Effect.Effect<string, E | TextWithoutFontError>) | undefined
  readonly nativeShader?: ((shader: NativeShader) => string) | undefined
  readonly nativeSpace?: ((space: NativeSpace) => string) | undefined
}): Effect.Effect<Layers, E | MissingAsset | Pixels.SourceError | TextWithoutFontError> =>
  resolveWith<Uint8Array, E | MissingAsset | Pixels.SourceError | TextWithoutFontError>(scene, fonts, {
    frame: draw,
    pattern: ({ width, height }, rgba) => register({ width, height, rgba }),
    exposures: averageExposures,
    reach: reachOf(filters),
    ...(nativeShader === undefined
      ? {}
      : {
          nativeShader: {
            register: nativeShader,
            bind: (node: Drawn.Pixels) => {
              const drawer = sources.get(node.source)
              const bind = drawer === undefined ? undefined : Sksl.preparedSources.get(drawer)
              return bind === undefined
                ? Effect.undefined
                : bind(
                    given(node.params),
                    (node.inputs ?? []).map(({ name }) => name),
                  )
            },
          },
        }),
    ...(nativeSpace === undefined
      ? {}
      : {
          nativeSpace: {
            register: nativeSpace,
            bind: Effect.fnUntraced(function* (
              node: Drawn.Pixels,
              size: Pick<Pixels.Canvas, "width" | "height">,
              linearPath: string | undefined,
            ) {
              const drawer = sources.get(node.source)
              const bind = drawer === undefined ? undefined : nativeSpaceBinders.get(drawer)?.bind
              if (bind === undefined) return undefined
              const binding = yield* bind(
                size,
                given(node.params),
                (node.inputs ?? []).map(({ name }) => name),
              )
              if (linearPath !== undefined && (binding === undefined || binding.hasTone)) {
                return yield* new Pixels.SourceError({
                  source: node.source,
                  reason: new Pixels.InvalidParamsError({
                    issue:
                      binding === undefined
                        ? `Move the Space source outside the linear layer at ${linearPath}. This renderer only supplies SDR pixels.`
                        : `Remove tone from the Space camera and set tone once on the linear layer at ${linearPath}.`,
                  }),
                })
              }
              return binding
            }),
          },
        }),
    ...(nativeLayer === undefined
      ? {}
      : {
          nativeFilters: ({ layer }) => {
            const chain = layer.filters ?? []
            if (chain.every(({ filter }) => Filters.isBuiltIn(filter))) return "BuiltIn"
            if (
              chain.every(({ filter }) => {
                const drawer = filters.get(filter)
                return drawer !== undefined && Sksl.preparedFilters.has(drawer)
              })
            ) {
              return "SkSL"
            }
            return undefined
          },
          nativeLayer: Effect.fnUntraced(function* (placement, plan, innerLayers, kind, images, samples) {
            const { layer, path } = placement
            const chain = layer.filters ?? []
            const decoded: NativeLayer["filters"] =
              kind === "BuiltIn"
                ? {
                    kind,
                    passes: yield* Effect.forEach(chain, ({ filter, params }) =>
                      Filters.decodeNative(filter, params).pipe(Effect.mapError(onLayer(path))),
                    ),
                  }
                : {
                    kind,
                    passes: yield* Effect.forEach(chain, ({ filter, params }, pass) => {
                      const drawer = filters.get(filter)
                      const bind = drawer === undefined ? undefined : Sksl.preparedFilters.get(drawer)
                      const inputs = images.filter((i) => i.pass === pass)
                      return bind === undefined
                        ? Effect.fail<MissingAsset | Pixels.SourceError>(
                            new MissingAsset({ kind: "filter", key: filter }),
                          )
                        : bind(
                            given(params),
                            inputs.map((i) => i.name),
                          ).pipe(
                            Effect.mapError(onLayer(path)),
                            Effect.map((shader) => ({ shader, inputs })),
                          )
                    }),
                  }
            return yield* nativeLayer({
              frame: plan.frame,
              layers: innerLayers,
              ...(samples === undefined ? {} : { samples }),
              columns: plan.columns,
              rows: plan.rows,
              placement: plan.placement,
              filters: decoded,
            }).pipe(Effect.mapError(rebased(layerWithin(placement))))
          }),
        }),
    layer: Effect.fnUntraced(function* ({ layer, path }, plan, pixels, images) {
      const { width, height } = plan.frame
      if (pixels.length !== width * height * 4) {
        return yield* Effect.die(
          new Error(`A layer drew ${pixels.length} bytes; a ${width}×${height} RGBA frame has ${width * height * 4}`),
        )
      }
      // Each filter draws anew what the one before drew, on the same grid. Point filters built into
      // corte never read neighbors from `layer`, so they write straight into `drawn` without a copy.
      let drawn = { width: plan.columns, height: plan.rows, rgba: pixels }
      for (const [pass, { filter, params }] of (layer.filters ?? []).entries()) {
        const native = Filters.byName.get(filter)
        const drawer = filters.get(filter) ?? native?.drawer
        if (drawer === undefined) return yield* new MissingAsset({ kind: "filter", key: filter })
        const canvas = native?.inPlace
          ? drawn
          : { width: drawn.width, height: drawn.height, rgba: new Uint8Array(drawn.rgba.length) }
        yield* drawer
          .fill(
            canvas,
            given(params),
            drawn,
            plan.placement,
            new Map(
              images
                .filter((i) => i.input.pass === pass)
                .map(({ input, drawn }) => [input.name, { width: input.width, height: input.height, rgba: drawn }]),
            ),
          )
          .pipe(
            Effect.mapError(onLayer(path)),
            Effect.withSpan(Measure.drawing.filters, { attributes: { [Measure.name]: filter } }),
          )
        drawn = canvas
      }
      return yield* register(drawn)
    }),
    pixels: Effect.fnUntraced(function* ({ node }, plan, inputs) {
      const source = sources.get(node.source)
      if (source === undefined) return yield* new MissingAsset({ kind: "source", key: node.source })
      const size = { width: plan.columns, height: plan.rows }
      const canvases = new Map(
        inputs.map(({ input: { name, width, height }, drawn }) => [name, { width, height, rgba: drawn }] as const),
      )
      const span = Effect.withSpan(Measure.drawing.source, { attributes: { [Measure.name]: node.source } })
      const canvas = { ...size, rgba: new Uint8Array(size.width * size.height * 4) }
      yield* Trace.fill(node.source, source, canvas, given(node.params), canvases).pipe(span)
      return yield* register(canvas)
    }),
  })

const hasText = (node: Drawn.Node): boolean => {
  if (Tiles.of(node).some((tile) => tile.children.some(hasText))) return true
  if (node.opacity === 0) return false
  switch (node._tag) {
    case "Text":
    case "TextPath":
      return node.fontSize > 0
    case "Group":
      return (
        node.inputs?.some((i) => i.children.some(hasText)) ||
        node.children.some(hasText) ||
        (node.mask?.some(hasText) ?? false)
      )
    case "Instances":
    case "Pixels":
      return node.inputs?.some((input) => input.children.some(hasText)) ?? false
    default:
      return false
  }
}

type FontCheckError = MissingAsset | TextWithoutFontError

// Walks a laid frame using the shared visibility rules to diagnose fontless text in drawing order.
const checkNode = Effect.fnUntraced(function* (
  node: Drawn.Node,
  fonts: Metrics.Fonts,
  layers: Layers,
  path: string,
  sight: Geometry.Sight,
): Effect.fn.Return<Geometry.Bounds | undefined, FontCheckError> {
  switch (node._tag) {
    case "Group": {
      const found = layers.get(path)
      if (found !== undefined && "hidden" in found) return undefined
      const group = Geometry.groupSight(node, sight)
      if (group === undefined) return undefined
      const childSight: Geometry.Sight = { toFrame: group.inside, view: group.view }
      const masks =
        node.mask === undefined
          ? undefined
          : (yield* Effect.forEach(node.mask, (child, index) =>
              checkNode(child, fonts, layers, Geometry.maskPath(path, index), childSight),
            )).filter((box) => box !== undefined)
      if (masks !== undefined && masks.length === 0) return undefined
      const restSight =
        node.deformation === undefined
          ? childSight
          : { toFrame: group.inside, view: Geometry.through(Sheet.rest(node.deformation), group.inside) }
      const layer = found !== undefined && "href" in found ? found : undefined
      const placed = layer !== undefined ? [] : (node.order ?? node.children.map((_, index) => index))
      const drawnChildren =
        layer !== undefined
          ? [
              Geometry.through(
                { left: layer.x, top: layer.y, right: layer.x + layer.width, bottom: layer.y + layer.height },
                group.inside,
              ),
            ]
          : yield* Effect.forEach(placed, (index) => {
              const child = node.children[index]
              return child === undefined
                ? Effect.undefined
                : checkNode(child, fonts, layers, Geometry.childPath(node, path, index), restSight)
            })
      const backdrop = layer === undefined ? node.backdrop : undefined
      const behind = backdrop === undefined ? undefined : yield* checkNode(backdrop, fonts, layers, path, restSight)
      const contents = [behind, ...drawnChildren].filter((box) => box !== undefined)
      const [first, ...rest] = contents
      if (first === undefined) return undefined
      const content = rest.reduce((box, next) => Geometry.hull(box, next), first)
      return Geometry.groupBox(node, group, content)?.box
    }
    case "Rect":
    case "Ellipse":
    case "Path":
      return Geometry.shapeBox(node, sight)
    case "Text": {
      const { fontSize, opacity = 1 } = node
      if (fontSize === 0 || opacity === 0) return undefined
      yield* Geometry.textFaceOf(fonts, node.family, path, node.text)
      yield* Effect.forEach(
        node.runs ?? [],
        ({ family }) => (family === undefined ? Effect.void : Geometry.faceOf(fonts, family)),
        { discard: true },
      )
      const layout = layoutText(node, fonts)
      return Geometry.visible(sight, Geometry.paintedText(node, layout, fonts), opacity)
    }
    case "TextPath": {
      const { fontSize, opacity = 1, stroke } = node
      if (fontSize === 0 || opacity === 0) return undefined
      yield* Geometry.textFaceOf(fonts, node.family, path, node.text)
      const bounds = Geometry.boundsOf(node, fonts)
      return Geometry.visible(
        sight,
        bounds === undefined ? undefined : Geometry.grow(bounds, Geometry.strokeReach(stroke)),
        opacity,
      )
    }
    case "Image":
    case "Video":
      return Geometry.rectBox(node, node.opacity, sight)
    case "Instances": {
      const bounds = Geometry.boundsOf(node, fonts)
      return bounds === undefined ? undefined : Geometry.visible(sight, bounds, node.opacity)
    }
    case "Pixels": {
      const drawn = layers.get(path)
      if (drawn === undefined || !("href" in drawn)) return undefined
      return Geometry.visible(
        sight,
        { left: drawn.x, top: drawn.y, right: drawn.x + drawn.width, bottom: drawn.y + drawn.height },
        drawn.opacity,
      )
    }
  }
})

/**
 * Checks whether a frame needs a default font that couldn't be loaded. Visits masks, layers and
 * inputs in drawing order so a failure names the text where rendering would encounter it.
 *
 * @category rendering
 */
export const checkTextWithoutFont = Effect.fnUntraced(function* ({
  scene,
  fonts,
  filters,
}: {
  readonly scene: Drawn.Frame
  /** The declared fonts: the keys text may name, their faces, and the metrics boxes are sized with. */
  readonly fonts: Metrics.Fonts
  /** The declared filters, corte's own included: a layer's is written as far past the frame as they read. */
  readonly filters: ReadonlyMap<string, Pixels.FilterDrawer>
}) {
  if (fonts.defaultFamily !== undefined || !hasText(scene.root)) return
  const check = (frame: Drawn.Frame, layers: Layers) =>
    checkNode(frame.root, fonts, layers, Geometry.rootPath, {
      toFrame: Geometry.identity,
      view: { left: 0, top: 0, right: frame.width, bottom: frame.height },
    }).pipe(Effect.asVoid)
  const layers = yield* resolveWith<void, FontCheckError | Pixels.SourceError>(scene, fonts, {
    checkTextures: true,
    frame: check,
    pattern: () => Effect.succeed(""),
    exposures: (_, samples) => Effect.all(samples, { discard: true }),
    reach: reachOf(filters),
    layer: () => Effect.succeed(""),
    pixels: () => Effect.succeed(""),
  })
  yield* check(scene, layers)
})
