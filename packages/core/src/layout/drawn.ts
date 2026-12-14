import type { Projection } from "../scene/deformation.ts"
import type { Grid } from "../deform.ts"
// The laid tree: what layout makes of a frame and what Skia draws. Every box is where layout put
// it, in its parent group's coordinates, and every size, clip and origin is in pixels.
// Stroke-space paints keep their percentages until the renderer measures the contours.
// It's corte's own: a view writes the Scene IR, which says where things go; this says where they
// are. A node of the frame is one node here, at the same path, so what drawing finds wrong names
// the node the view drew: a node with effects of its own is wrapped in a group marked `same`, whose
// only child is drawn at the group's path.
import type * as Scene from "../scene.ts"

export type { AssetId, Viewport, Sampling, Fit, Layer, Filter, Matrix, Shadow, BlendMode } from "../scene.ts"
export type { ColorAdjust, Translation } from "../scene.ts"

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Pattern extends PixelsInput {
  readonly _tag: "Pattern"
  readonly repeat?: Scene.Position | undefined
  readonly matrix: Scene.Matrix["matrix"]
}

export type Gradient = Exclude<Scene.Paint, string | { readonly _tag: "Pattern" }>
export type Fill = string | Gradient | Pattern
export interface Stroke extends Omit<Scene.Stroke, "paint" | "width"> {
  readonly width: number
  readonly profile?: ReadonlyArray<readonly [number, number]>
  readonly paint: Fill
}

export interface ShapeStyle {
  readonly fill?: Fill | undefined
  readonly fillOpacity?: number | undefined
  readonly stroke?: Stroke | undefined
  readonly opacity?: number | undefined
}

export interface TransformParts {
  readonly scale?: number | undefined
  readonly scaleX?: number | undefined
  readonly scaleY?: number | undefined
  readonly skewX?: number | undefined
  readonly skewY?: number | undefined
  readonly rotation?: number | undefined
  readonly origin?: Point | undefined
}

export type Transform = TransformParts | Scene.Matrix

export interface ClipRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly radius?: number | undefined
  /** Its corners' vertical radius, when it isn't `radius`. */
  readonly radiusY?: number | undefined
}

export interface ClipPath {
  readonly d: string
}

export type Clip = ClipRect | ClipPath

export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** What laid out this occurrence, and where the group's layout put it before its own effects. */
export interface Source {
  readonly node: Scene.Node
  readonly box?: Box | undefined
}

export interface Rect extends Box, ShapeStyle {
  readonly _tag: "Rect"
  readonly radius?: number | undefined
  readonly radiusY?: number | undefined
}

export interface Ellipse extends ShapeStyle {
  readonly _tag: "Ellipse"
  readonly cx: number
  readonly cy: number
  readonly rx: number
  readonly ry: number
}

export interface Path extends ShapeStyle {
  readonly _tag: "Path"
  readonly d: string
  readonly fillRule?: "nonzero" | "evenodd" | undefined
}

export interface TextBox {
  readonly fill: Fill
  readonly padding?: number | { readonly x: number; readonly y: number } | undefined
  readonly radius?: number | undefined
  readonly stroke?: Stroke | undefined
  readonly opacity?: number | undefined
}

export interface Run {
  readonly text: string
  readonly fill?: Fill | undefined
  readonly family?: string | undefined
  readonly opacity?: number | undefined
  readonly fontSize?: number | undefined
  readonly box?: TextBox | undefined
  readonly translate?: Scene.Translation | undefined
  /** About a point of the run's own box on its line, which the renderer knows once it's shaped. */
  readonly transform?: Scene.Transform | undefined
  readonly blur?: number | undefined
  /** Names its box for references. */
  readonly id?: string | undefined
}

export interface GlyphStyle {
  readonly fontSize: number
  readonly fill: Fill
  readonly opacity?: number | undefined
  readonly family?: string | undefined
  readonly anchor?: "start" | "middle" | "end" | undefined
  readonly letterSpacing?: number | undefined
  readonly stroke?: Stroke | undefined
}

/** Text in lines from (`x`, `y`): its first line's baseline at `y`, or its last's. */
export interface Text extends GlyphStyle {
  readonly _tag: "Text"
  readonly x: number
  readonly y: number
  readonly text: string
  readonly runs?: readonly [Run, ...Array<Run>] | undefined
  readonly lineHeight?: number | undefined
  readonly maxWidth?: number | undefined
  readonly baseline?: "first" | "last" | undefined
  readonly box?: TextBox | undefined
}

export interface TextPath extends GlyphStyle {
  readonly _tag: "TextPath"
  readonly x: number
  readonly y: number
  readonly path: { readonly d: string; readonly offset?: number | undefined }
  readonly text: string
}

export interface Image extends Box {
  readonly _tag: "Image"
  readonly asset: Scene.AssetId
  readonly fit?: Scene.Fit | undefined
  readonly sampling?: Scene.Sampling | undefined
  readonly opacity?: number | undefined
}

export interface Video extends Box {
  readonly _tag: "Video"
  readonly asset: Scene.AssetId
  readonly time: number
  readonly fit?: Scene.Fit | undefined
  readonly sampling?: Scene.Sampling | undefined
  readonly opacity?: number | undefined
}

export interface PixelsInput<Child = Node> {
  /** Rasterize this logical box at the source's actual sample count. */
  readonly followsSource?: boolean
  readonly name: string
  readonly width: number
  readonly height: number
  readonly children: ReadonlyArray<Child>
  /** The order its children are painted in, by index, when it isn't theirs: by `zIndex`. */
  readonly order?: ReadonlyArray<number> | undefined
}

export interface Instances extends Box, Scene.InstancesStyle {
  readonly _tag: "Instances"
  readonly inputs: ReadonlyArray<PixelsInput>
  readonly placements: Scene.Instances["placements"]
  readonly opacity?: number | undefined
}

export interface Pixels extends Box {
  readonly _tag: "Pixels"
  readonly source: string
  readonly params?: Scene.PixelsSource["params"]
  readonly resolution?: number | undefined
  readonly sampling?: Scene.Sampling | undefined
  readonly opacity?: number | undefined
  readonly inputs?: ReadonlyArray<PixelsInput> | undefined
}

export interface Camera {
  readonly center: Point
  readonly zoom: number
  readonly viewport: Scene.Viewport
}

export interface Group {
  /** Set on the root of an offscreen drawing. Ordinary groups inherit its edge coverage. */
  readonly antialias?: boolean
  readonly camera?: Camera
  readonly deformation?: (typeof Grid.Encoded | { readonly projection: Projection }) & {
    readonly width: number
    readonly height: number
  }
  readonly _tag: "Group"
  readonly translate?: Scene.Translation | undefined
  readonly transform?: Transform | undefined
  readonly opacity?: number | undefined
  readonly clip?: Clip | undefined
  readonly blur?: number | undefined
  readonly shadow?: Scene.Shadow | undefined
  readonly blend?: Scene.BlendMode | undefined
  readonly color?: Scene.ColorAdjust | undefined
  readonly mask?: ReadonlyArray<Node> | undefined
  readonly layer?: Scene.Layer | undefined
  readonly inputs?: ReadonlyArray<PixelsInput & { readonly pass: number }> | undefined
  /** A layer's laid size, its box from its origin, which its filters are measured on. */
  readonly size?: { readonly width: number; readonly height: number } | undefined
  /** Its box, painted behind its children, at its own path. */
  readonly backdrop?: Rect | undefined
  /** It's its only child's effects: the child is drawn at the group's path. */
  readonly same?: true | undefined
  /** The order its children are drawn in, by index, when it isn't theirs: by `zIndex`. */
  readonly order?: ReadonlyArray<number> | undefined
  readonly children: ReadonlyArray<Node>
}

export type Node = Group | Rect | Ellipse | Path | Text | TextPath | Image | Video | Pixels | Instances

/** A frame laid out: its size and its laid root. */
export interface Frame {
  readonly _tag: "Laid"
  readonly width: number
  readonly height: number
  readonly root: Group
}

export const Group = (fields: Omit<Group, "_tag">): Group => ({ ...fields, _tag: "Group" })
export const Frame = (fields: Omit<Frame, "_tag">): Frame => ({ ...fields, _tag: "Laid" })
