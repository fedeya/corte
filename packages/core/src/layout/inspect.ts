import { describe as describeShader } from "../pixels/bindings.ts"
import type { Clips, Models } from "../space/resources.ts"
import * as Sheet from "./sheet.ts"
// Scene inspection: where each laid-out node lands in frame pixels, what text fits or lacks
// glyphs, and which view instances start at each node. Used by `corte inspect`, `check`,
// `motion`, `frame --focus`, and `find`, sharing geometry and visibility rules from `geometry.ts`.
import * as Copies from "../scene/instances.ts"
import type { Count, SpatialContents } from "../space/inspection.ts"
import * as Tiles from "../scene/tiles.ts"
import * as DrawnBy from "../scene/drawn-by.ts"
import type * as Scene from "../scene.ts"
import * as Metrics from "../text/metrics.ts"
import type * as Drawn from "./drawn.ts"
import * as Geometry from "./geometry.ts"
import * as Layout from "./layout.ts"
import type * as Anchors from "./anchors.ts"
import { pictureFit } from "./picture-fit.ts"
import { inspectLines, layoutText, runMatrix } from "./text-lines.ts"

export type { Affine, Bounds } from "./geometry.ts"

// Spaces, controls and formatting characters can affect shaping without showing a glyph.
const missingGlyphs = (missing: string) => [
  ...new Set(Array.from(missing).filter((character) => !/^[\p{Z}\p{Cc}\p{Cf}]$/u.test(character))),
]

/**
 * A node as a frame lays it out, for an agent to check what it can't see: where it lands, in the
 * frame's pixels; for text in lines, the size it's drawn at once fitted, and whether its words fit
 * its width there; for what its group placed past the group's box, that box, where the clips
 * around it let that show: what's faded out doesn't.
 *
 * @category inspection
 */
export type InspectedNode = SpatialContents & {
  /** SkSL reads by program and input name, in pass order. */
  readonly pixelPrograms?: ReturnType<typeof describeShader>
  /**
   * The points `Video.measure` read here, by name: `local` in its group's axes, `picture` in pixels
   * of the picture it's drawn in, the texture's for a node inside one.
   */
  readonly points?: Readonly<Record<string, { readonly local: Drawn.Point; readonly picture: Drawn.Point }>>
  /**
   * For a drawing pinned at a point: that point and where its anchor landed, in pixels of the picture
   * it's drawn in, how far apart they are, and how much it turned (degrees) and scaled (times) with
   * the point it inherits from.
   */
  readonly joint?: Anchors.Joint
  /**
   * For an image that declares points: where each lands, in pixels of the picture it's drawn in, and
   * which way it faces there, in degrees clockwise from the right.
   */
  readonly named?: Readonly<Record<string, { readonly x: number; readonly y: number; readonly angle: number }>>
  /**
   * Where it is in the frame's tree, as errors name it: `r.0.2` is the third child of the root's
   * first, `r.0~1` the second node of its mask, and `r.3:0.1` the second thing the first texture
   * of the pixels node `r.3` draws.
   */
  readonly node: string
  /** Number of placements in this batch before clipping or fading individual copies. */
  readonly copies?: number
  /** Counts for each selected 2D variant, in first-use order. */
  readonly variants?: Count["variants"]
  /** Paint and stroke geometry before layout, with the same profile and range drawing reads. */
  readonly fill?: Scene.Paint
  readonly stroke?: Scene.Stroke
  /** The identifier a geometry reference can target. */
  readonly id?: string
  /** The resolved center before magnification, zoom and viewport, in camera-local pixels. */
  readonly camera?: Drawn.Camera
  /** The oriented box, in corner order, and its enclosing rectangle in frame or texture pixels. */
  readonly geometry?: {
    readonly corners: readonly [Drawn.Point, Drawn.Point, Drawn.Point, Drawn.Point]
    readonly bounds: Geometry.Bounds
  }
  /**
   * What it covers, in the frame's pixels, inside the clips around it; nothing for what draws
   * nothing. In a texture, in the texture's pixels.
   */
  readonly box: Geometry.Bounds | undefined
  /**
   * Where layout put it, in the frame's pixels: its box before its own `translate` and
   * `transform`, which move what's drawn and nothing else. In a texture, in the texture's pixels.
   */
  readonly place?: Geometry.Bounds
  /** A path resolved after layout, with the transform from its coordinates to frame or texture pixels. */
  readonly path?: { readonly d: string; readonly transform: Geometry.Affine }
  /**
   * For a node whose drawing runs past its group's box, or past its own when its room held it
   * smaller than its content, that box, in the frame's pixels: what it runs past.
   */
  readonly overflows?: Geometry.Bounds
  /** For an image or a video, the asset it draws. */
  readonly asset?: Drawn.AssetId
  /**
   * For an image or a video, where its picture lands, so a point of it can be found on the frame:
   * the box it fills in its own coordinates, how it fills it, `contain` (centered whole), `cover`
   * (centered, cropped to the box) or `fill` (stretched), and the map from those coordinates to the
   * frame's pixels, as SVG writes one, `x' = a x + c y + e`, `y' = b x + d y + f`; for a video, the
   * time it shows, in seconds into the video. In a texture, to the texture's pixels.
   */
  readonly picture?: {
    readonly box: Geometry.Bounds
    readonly fit: Scene.Fit
    readonly transform: Geometry.Affine
    readonly time?: number
    /** For a Lottie, the names of the layers it shows at that time, front first. */
    readonly layers?: ReadonlyArray<string>
  }
  /**
   * The owning pixels node, input name and logical layout dimensions. Boxes inside a texture
   * use these coordinates. A direct input can be sampled at a different resolution.
   */
  readonly texture?: { readonly node: string; readonly name: string; readonly width: number; readonly height: number }
  /**
   * The view instances it starts, outermost first: each view's name, and what tells its instance
   * apart from another of the same view, the path of the range Effect UI wraps it in where its
   * nodes sit, or this node's. An instance of several nodes is each of them. Nothing for what a
   * frame built by hand holds.
   */
  readonly views?: ReadonlyArray<Pick<InspectedView, "name" | "instance">>
  /**
   * For a node that starts a view instance, what it paints, in the frame's pixels: its box with
   * its strokes, blur and shadows, which its box leaves out.
   */
  readonly painted?: Geometry.Bounds
} & (
    | {
        readonly kind: "Text"
        readonly text: InspectedText & {
          /** Whether every laid-out line fits the wrapping width. See findings for maxLines cuts. */
          readonly fits: boolean
          /** The lines after clipping. */
          readonly lines: Geometry.Bounds | undefined
          /** The lines before clipping. */
          readonly whole: Geometry.Bounds
        }
      }
    | {
        readonly kind: "TextPath"
        /** Text along a curve has no line width to check. */
        readonly text: InspectedText & { readonly fits?: never; readonly lines?: never; readonly whole?: never }
      }
    | { readonly kind: Exclude<Scene.Node["_tag"], "Text" | "TextPath">; readonly text?: never }
  )

/**
 * Glyph information shared by text in lines and text on a path.
 *
 * @category inspection
 */
export interface InspectedText {
  readonly text: string
  /** The size the renderer chose after fitting. */
  readonly fontSize: number
  /** Characters missing from the fonts. */
  readonly missing?: ReadonlyArray<string>
  /** It names no font and the film declares none, so it can't be drawn. */
  readonly fontless?: true
}

// What a group does to what it holds as it draws it: cuts it to its clip and its mask, then blurs it
// and casts its shadow, all in its own coordinates, which `inside` maps to the frame's.
interface Filter {
  readonly inside: Geometry.Affine
  readonly deformation?: Drawn.Group["deformation"]
  readonly region: Geometry.Bounds | undefined
  readonly blur: number
  readonly shadow: Drawn.Group["shadow"]
}

// Where a box in the frame's pixels shows once the groups around it draw it, innermost first, as
// rendering does and `paintedOf` measures a group's own: cut, then spread. Nothing for what the
// cuts leave nothing of.
const spread = (box: Geometry.Bounds, filters: ReadonlyArray<Filter>): Geometry.Bounds | undefined =>
  filters.reduceRight<Geometry.Bounds | undefined>((reach, { inside, region, blur, shadow, deformation }) => {
    const back = Geometry.invert(inside)
    if (reach === undefined || back === undefined) return undefined
    const local = Geometry.through(reach, back)
    const own = deformation === undefined ? local : Sheet.mapped(deformation, local)
    if (own === undefined) return undefined
    const cut = region === undefined ? own : Geometry.touch(own, region)
    if (cut === undefined) return undefined
    const blurred = Geometry.grow(cut, 3 * Math.max(0, blur))
    const filtered =
      shadow === undefined
        ? blurred
        : Geometry.hull(
            blurred,
            Geometry.grow(Geometry.shift(blurred, shadow.x, shadow.y), 3 * Math.max(0, shadow.blur)),
          )
    return Geometry.through(filtered, inside)
  }, box)

/**
 * Where each node of a frame lands once it's laid out and its text is fitted, in the
 * frame's pixels, root first and a group's mask after what it holds, cut by the clips around it:
 * what `corte inspect --json` prints as `layout`. What a fade or a clip hides whole is left out.
 * What a pixels node's textures draw follows the node, in each texture's layout coordinates.
 *
 * @category rendering
 */
export const layout = (scene: Scene.Frame, fonts: Metrics.Fonts, sizes: Layout.Sizes): ReadonlyArray<InspectedNode> =>
  nodes(Layout.lay(scene, fonts, sizes), fonts)

/** Keep the line box for counters, the unclipped lettering for motion and the clipped lettering for edges. */
export interface Lettering {
  readonly text: string
  readonly layout: Geometry.Bounds
  readonly whole: Geometry.Bounds
  readonly shown: Geometry.Bounds
}

const lettering = (
  node: Drawn.Text,
  shaped: ReturnType<typeof inspectLines>,
  outside: Geometry.Affine,
  seen: Geometry.Bounds | undefined,
) => {
  const pieces = shaped.flatMap(({ pieces, x, y }) =>
    pieces.flatMap(({ piece, ink }) => {
      if (piece.run.opacity === 0) return []
      const matrix = runMatrix(piece.run, piece.span)
      const map = matrix === undefined ? outside : Geometry.compose(outside, Geometry.transformAffine({ matrix }))
      if (Geometry.invert(map) === undefined) return []
      const stroked = Geometry.grow(Geometry.shift(ink, x, y), (node.stroke?.width ?? 0) / 2)
      const whole = Geometry.through(stroked, map)
      return [{ whole, shown: seen === undefined ? whole : Geometry.meet(whole, seen) }]
    }),
  )
  const whole = Geometry.union(pieces.map(({ whole }) => whole))
  const shown = Geometry.union(pieces.map(({ shown }) => shown))
  return whole === undefined || shown === undefined ? undefined : { whole, shown }
}

/**
 * What a walk of the laid-out frame tells besides its nodes: the lettering of each text, and the
 * scene nodes each view instance starts, by its `instance`, which `corte motion` compares from one
 * frame to the next to tell a drawing held from a new one.
 */
export interface Listeners {
  readonly onLetters?: (path: string, letters: Lettering) => void
  readonly onView?: (instance: string, node: Scene.Node) => void
}

export const nodes = (
  laid: Layout.Laid,
  fonts: Metrics.Fonts,
  reads: {
    /** The models a 3D world opened, to say what it drew of them. */
    readonly models?: Models | undefined
    /** The clip files a 3D world opened, for clips it plays on those models. */
    readonly clips?: Clips | undefined
    /** The layers a Lottie video shows at a time, or nothing for a video that isn't one. */
    readonly lottieLayers?: ((asset: string, seconds: number) => ReadonlyArray<string> | undefined) | undefined
  } = {},
  { onLetters, onView }: Listeners = {},
): ReadonlyArray<InspectedNode> => {
  const found: Array<InspectedNode> = []
  const layersOf = (asset: string, time: number) => {
    const layers = reads.lottieLayers?.(asset, time)
    return layers === undefined ? {} : { layers }
  }
  // Where an image's declared points land, through its fit and every map above it.
  const namedOf = (node: Drawn.Node, source: Scene.Node | undefined, toFrame: (at: Drawn.Point) => Drawn.Point) => {
    if (node._tag !== "Image" || source?._tag !== "Image" || source.points === undefined) return {}
    const size = laid.sizes.get(node.asset)
    if (size === undefined || !(size.width > 0 && size.height > 0)) return {}
    const fit = pictureFit(size, node, source.fit)
    const at = (x: number, y: number) =>
      toFrame({ x: node.x + fit.x + x * fit.scaleX, y: node.y + fit.y + y * fit.scaleY })
    const round = (value: number) => Math.round(value * 100) / 100
    const named = Object.entries(source.points).map(([name, point]) => {
      const turn = ((point.angle ?? 0) * Math.PI) / 180
      const here = at(point.x, point.y)
      const ahead = at(point.x + Math.cos(turn), point.y + Math.sin(turn))
      const angle = (Math.atan2(ahead.y - here.y, ahead.x - here.x) * 180) / Math.PI
      return [name, { x: round(here.x), y: round(here.y), angle: round(angle) }] as const
    })
    return { named: Object.fromEntries(named) }
  }
  const shows = new Map<string, Geometry.Bounds>()
  const holds = new Map<string, Geometry.Bounds>()
  // `seen`: where the groups above clip what they hold to, in the frame's pixels.
  const visit = (
    node: Drawn.Node,
    path: string,
    outside: Geometry.Affine,
    seen: Geometry.Bounds | undefined,
    texture: InspectedNode["texture"],
    // The blurs and shadows of the groups around it, outermost first, each in its group's
    // coordinates: they spread what it paints.
    filters: ReadonlyArray<Filter>,
    // Its group's coordinates, in the frame's, where layout placed it: outside the group that's its
    // own effects, which `outside` has gone through.
    group: Geometry.Affine = outside,
  ): void => {
    if (Geometry.fadedOut(node)) return
    // A group that's its child's effects is that child, at its path: what it moves, the child shows.
    if (node._tag === "Group" && node.same === true) {
      const [only] = node.children
      if (only === undefined) return
      const inside = Geometry.compose(outside, Geometry.affineOf(node))
      const sight = Geometry.sightOf(node, inside, seen, fonts)
      if (sight === undefined) return
      const { blur = 0, shadow } = node
      const within =
        sight.region !== undefined || blur > 0 || shadow !== undefined
          ? [...filters, { inside, region: sight.region, blur, shadow }]
          : filters
      visit(only, path, inside, sight.children, texture, within, group)
      return
    }
    const here = laid.sources.get(node)
    const source = here?.node
    // What it shows, for what its group placed past it: not what's faded out or paints nothing.
    const showing = Geometry.shownOf(node, fonts)
    const seenShowing = showing === undefined ? undefined : Geometry.through(showing, outside)
    const shown = seenShowing === undefined || seen === undefined ? seenShowing : Geometry.meet(seenShowing, seen)
    if (shown !== undefined) shows.set(path, shown)
    const ink = Geometry.boundsOf(node, fonts)
    const drawn = ink === undefined ? undefined : Geometry.through(ink, outside)
    const localBox = drawn === undefined || seen === undefined ? drawn : Geometry.meet(drawn, seen)
    const warps = filters.filter((f) => f.deformation !== undefined)
    // A point in the frame through the deformations of the groups above, as it's drawn.
    const warped = (at: Drawn.Point) =>
      warps.reduceRight((p, f) => {
        const back = Geometry.invert(f.inside)
        return back === undefined || f.deformation === undefined
          ? p
          : Geometry.pointThrough(Sheet.follow(f.deformation, Geometry.pointThrough(p, back)), f.inside)
      }, at)
    const box =
      localBox === undefined || warps.length === 0
        ? localBox
        : spread(
            localBox,
            warps.map((f) => ({ ...f, blur: 0, shadow: undefined })),
          )
    // Where layout put it, before its own `translate` and `transform`, in the frame's pixels.
    const placed = here?.box
    const place =
      placed === undefined
        ? undefined
        : Geometry.through(
            { left: placed.x, top: placed.y, right: placed.x + placed.width, bottom: placed.y + placed.height },
            group,
          )
    // The view instances that start here, and what they paint.
    const starts = source === undefined ? [] : DrawnBy.of(source)
    // A range is shared by the nodes at its top, siblings, and by every copy of it a film places,
    // as a nest played twice: where its nodes sit in this frame tells the copies apart.
    const parent = path.replace(/[.~][^.~]*$/, "")
    const views = starts.map(({ view, range }) => ({
      name: view,
      instance: range === undefined ? path : `${parent} ${range}`,
    }))
    if (onView !== undefined && source !== undefined) for (const { instance } of views) onView(instance, source)
    const paint = starts.length === 0 ? undefined : Geometry.paintedOf(node, fonts)
    // Cut and spread by each group around it in turn: a clip cuts before its group's shadow casts.
    const painted = paint === undefined ? undefined : spread(Geometry.through(paint, outside), filters)
    const id = source === undefined || source._tag === "LinkedPath" ? undefined : source.id
    const geometry =
      id === undefined || placed === undefined
        ? undefined
        : (() => {
            const { x, y, width, height } = placed
            const transform =
              node._tag === "Group"
                ? Geometry.compose(outside, Geometry.affineOf(node))
                : outside === group
                  ? Geometry.compose(outside, Geometry.moved(x, y))
                  : outside
            const point = (at: Drawn.Point) => {
              const local =
                node._tag === "Group" && node.deformation !== undefined ? Sheet.follow(node.deformation, at) : at
              return warped(Geometry.pointThrough(local, transform))
            }
            return {
              corners: [
                point({ x: 0, y: 0 }),
                point({ x: width, y: 0 }),
                point({ x: width, y: height }),
                point({ x: 0, y: height }),
              ] as const,
              bounds:
                ((node._tag === "Group" && node.deformation !== undefined) || warps.length > 0 ? box : undefined) ??
                Geometry.through({ left: 0, top: 0, right: width, bottom: height }, transform),
            }
          })()
    const points = laid.points.get(node)
    const joint = laid.joints.get(node)
    const add = (entry: InspectedNode) => {
      const programs =
        node._tag === "Pixels"
          ? describeShader(node.source, node.params)
          : node._tag === "Group"
            ? node.layer?.filters?.flatMap(({ filter, params }) => describeShader(filter, params))
            : undefined
      const viewed = views.length === 0 ? entry : { ...entry, views, ...(painted === undefined ? {} : { painted }) }
      const at = {
        ...viewed,
        ...(programs?.length ? { pixelPrograms: programs } : {}),
        ...(points === undefined ? {} : { points: Object.fromEntries(points) }),
        ...(joint === undefined ? {} : { joint }),
        ...(source !== undefined && "fill" in source && source.fill !== undefined ? { fill: source.fill } : {}),
        ...(source !== undefined && "stroke" in source && source.stroke !== undefined ? { stroke: source.stroke } : {}),
        ...(place === undefined ? {} : { place }),
        ...(id === undefined ? {} : { id }),
        ...(geometry === undefined ? {} : { geometry }),
      }
      found.push(texture === undefined ? at : { ...at, texture })
      // A texture draws what it holds to pixels of its own, cut at its edges; what the clips around
      // the node hide whole shows none of them.
      if ((node._tag === "Group" || node._tag === "Pixels" || node._tag === "Instances") && box !== undefined) {
        node.inputs?.forEach(({ name, width, height, children }, input) => {
          // As the frame's own, its boxes aren't cut at its edges, so what runs past them shows.
          const into = { node: path, name, width, height }
          children.forEach((child, index) =>
            visit(child, `${Geometry.inputPath(path, input)}.${index}`, Geometry.identity, undefined, into, []),
          )
        })
      }
    }
    if (box !== undefined) {
      for (const { name, width, height, children } of Tiles.of(node)) {
        const into = { node: path, name, width, height }
        children.forEach((child, index) => visit(child, `${name}.${index}`, Geometry.identity, undefined, into, []))
      }
    }
    // Along a curve, its characters are checked as any text's; it has no lines to fit or keep in.
    if (node._tag === "TextPath") {
      const shaped = Metrics.inspect(
        fonts,
        [{ text: node.text, key: node.family, size: node.fontSize }],
        node.letterSpacing ?? 0,
      )
      const missing = missingGlyphs(shaped.missing)
      const text = {
        text: node.text,
        fontSize: node.fontSize,
        ...(missing.length === 0 ? {} : { missing }),
        ...(node.family === undefined && fonts.defaultFamily === undefined && node.fontSize > 0
          ? { fontless: true as const }
          : {}),
      }
      add({ node: path, kind: node._tag, box, text })
      return
    }
    if (node._tag === "Text") {
      const layout = layoutText(node, fonts)
      const { bounds, lines: set } = layout
      const own = Geometry.through(
        { left: bounds.left, top: bounds.top, right: bounds.left + bounds.width, bottom: bounds.bottom },
        outside,
      )
      const lines = seen === undefined ? own : Geometry.meet(own, seen)
      const shaped = inspectLines(node, fonts, layout)
      const missing = missingGlyphs(shaped.map(({ missing }) => missing).join(""))
      if (onLetters !== undefined) {
        const letters = lettering(node, shaped, outside, seen)
        if (letters !== undefined) onLetters(path, { text: node.text, layout: own, ...letters })
      }
      const fontless = node.family === undefined && fonts.defaultFamily === undefined && node.fontSize > 0
      const { maxWidth } = node
      const text = {
        text: node.text,
        fontSize: node.fontSize,
        fits: maxWidth === undefined || set.every(({ width }) => width <= maxWidth + 1e-6),
        lines,
        whole: own,
        ...(missing.length === 0 ? {} : { missing }),
        ...(fontless ? { fontless: true as const } : {}),
      }
      add({ node: path, kind: node._tag, box, text })
      return
    }
    const kind = source === undefined || source._tag === "Text" || source._tag === "TextPath" ? node._tag : source._tag
    if (node._tag !== "Group") {
      const raster = node._tag === "Pixels" ? Geometry.pixelSize(node, outside) : undefined
      add({
        node: path,
        kind,
        ...(node._tag === "Instances"
          ? { copies: node.placements.length, ...Copies.byVariant(Copies.counts(node.placements)) }
          : {}),
        ...(source?._tag === "Pixels"
          ? DrawnBy.worlds.get(source)?.(
              source.inputs,
              reads.models,
              reads.clips,
              raster === undefined ? undefined : raster.columns / raster.rows,
            )
          : {}),
        box,
        ...(node._tag === "Path" && source?._tag === "LinkedPath" ? { path: { d: node.d, transform: outside } } : {}),
        ...(node._tag === "Image" || node._tag === "Video"
          ? {
              asset: node.asset,
              ...namedOf(node, source, (at) => warped(Geometry.pointThrough(at, outside))),
              picture: {
                box: { left: node.x, top: node.y, right: node.x + node.width, bottom: node.y + node.height },
                fit: node.fit ?? "contain",
                transform: outside,
                ...(node._tag === "Video" ? { time: node.time } : {}),
                ...(node._tag === "Video" ? layersOf(node.asset, node.time) : {}),
              },
            }
          : {}),
      })
      return
    }
    const inside = Geometry.compose(outside, Geometry.affineOf(node))
    // The box it lays its children out in, where they're drawn: moved and turned with them.
    if (placed !== undefined) {
      holds.set(path, Geometry.through({ left: 0, top: 0, right: placed.width, bottom: placed.height }, inside))
    }
    const sight = Geometry.sightOf(node, inside, seen, fonts)
    if (sight === undefined) return
    const { region, children: shownWithin } = sight
    const { blur = 0, shadow } = node
    const within =
      region !== undefined || blur > 0 || shadow !== undefined || node.deformation !== undefined
        ? [...filters, { inside, region, blur, shadow, deformation: node.deformation }]
        : filters
    // What it shows is cut by its own clip and mask too.
    add({
      node: path,
      kind,
      ...(node.camera === undefined ? {} : { camera: node.camera }),
      box: box === undefined || shownWithin === undefined ? box : Geometry.meet(box, shownWithin),
    })
    node.children.forEach((child, index) =>
      visit(child, Geometry.childPath(node, path, index), inside, sight.rest, texture, within),
    )
    // A mask is drawn in the group's coordinates, cut by the clip, not by itself.
    node.mask?.forEach((child, index) =>
      visit(child, Geometry.maskPath(path, index), inside, sight.mask, texture, filters),
    )
  }
  visit(laid.frame.root, Geometry.rootPath, Geometry.identity, undefined, undefined, [])
  // What layout placed past its group's box, and still shows there: a clip, a mask or a fade can
  // hide it.
  const groups = new Map(
    laid.findings.flatMap((finding) =>
      finding.kind === "overflow" && finding.group !== undefined ? [[finding.node, finding.group]] : [],
    ),
  )
  if (groups.size === 0) return found
  return found.map((entry) => {
    const group = groups.get(entry.node)
    const within = group === undefined ? undefined : holds.get(group)
    const shown = shows.get(entry.node)
    return within === undefined || shown === undefined || !Geometry.runsPast(shown, within)
      ? entry
      : { ...entry, overflows: within }
  })
}

/**
 * A view that paints on the frame, including drawings that extend beyond its edges.
 * Multiple roots of the same instance contribute to a single box.
 *
 * @category inspection
 */
export interface InspectedView {
  /** The name supplied to the view. */
  readonly name: string
  /** The first node this instance paints. */
  readonly node: string
  /** Identifies this instance within the frame. Editing the surrounding tree can change it. */
  readonly instance: string
  /** The painted bounds, including stroke, blur and shadow, after ancestor clips. */
  readonly box: Geometry.Bounds
}

export const views = (layout: ReadonlyArray<InspectedNode>): ReadonlyArray<InspectedView> => {
  const found = new Map<string, InspectedView>()
  for (const { node, views, painted, texture } of layout) {
    if (views === undefined || painted === undefined || texture !== undefined) continue
    for (const { name, instance } of views) {
      const known = found.get(instance)
      found.set(
        instance,
        known === undefined
          ? { name, node, instance, box: painted }
          : { ...known, box: Geometry.hull(known.box, painted) },
      )
    }
  }
  return [...found.values()]
}
