import * as Function from "effect/Function"
import * as Cause from "effect/Cause"
import type * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import type * as Schema from "effect/Schema"
import { stateless } from "./stateless.ts"
import type * as Scene from "../scene.ts"
import type * as Assets from "../assets/assets.ts"
import { component, type Drawn, type Elements, type NonText } from "./elements.ts"
import type { Provided } from "./shared.ts"

export {
  component,
  type Drawn,
  type DrawnInput,
  type Elements,
  type FilterInput,
  type H,
  name,
  type SizedTexture,
  tags,
  texture,
  type Texture,
} from "./elements.ts"
export { window, WindowSample } from "../time/clock.ts"
export {
  at,
  during,
  type Edge,
  Fonts,
  frame,
  makeNow,
  measure,
  Now,
  posterize,
  type Provided,
  room,
  shutter,
  since,
  Size,
  sized,
  Time,
  type Timed,
  type Window,
  within,
} from "./shared.ts"

type Shift = { readonly x: number; readonly y?: number } | { readonly y: number; readonly x?: number }
type PictureShift = { readonly space: "picture" } & Shift
type DrawingShift = { readonly space: "drawing" } & Shift

/**
 * Moves a point by pixels, in one of two spaces:
 *
 * - `"picture"`: pixels of the picture it's drawn in, after every camera, transform and
 *   deformation, so 45 pixels above a drawing stay 45 pixels above it on screen while a camera
 *   zooms in or the drawing turns. Inside a texture or a nested film, the picture is that texture
 *   or film before it's placed in another. It takes any point: a literal one starts in the
 *   receiving group's axes.
 * - `"drawing"`: the target drawing's own pixels, before its transforms, so the point turns and
 *   scales with it, as a handle on a mug does. It takes a `Video.ref(id).point(…)`. For a point an
 *   image declares, those are the picture's own pixels.
 *
 * A point keeps the way it faces, which a drawing hung on it with `inherit` turns to.
 *
 * An axis left out moves by zero. Move in the drawing first, then in the picture. Use the result in
 * `geometry({ at })`, a path or `Video.measure`. A transform layout can't undo on the way back to
 * the receiving drawing, such as a scale of 0, fails with a `FrameLayoutError`.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * const mug = Video.ref("mug")
 * // On the handle, 4 pixels out from the mug's right edge, turning as the mug tilts.
 * export const handle = Video.offset(mug.point({ x: "end", y: "center" }), { space: "drawing", x: 4 })
 * // A label 24 pixels above the mug on screen, whatever the camera does.
 * export const tag = Video.offset(mug.point({ x: "center", y: "start" }), { space: "picture", y: -24 })
 * ```
 *
 * @category layout
 */
export const offset: {
  (by: DrawingShift): (point: Scene.AnchorRef) => Scene.AnchorRef
  (by: PictureShift): (point: Scene.DrawingPoint) => Scene.PictureOffset
  (point: Scene.AnchorRef, by: DrawingShift): Scene.AnchorRef
  (point: Scene.DrawingPoint, by: PictureShift): Scene.PictureOffset
} = Function.dual(
  2,
  (point: Scene.DrawingPoint, by: DrawingShift | PictureShift): Scene.AnchorRef | Scene.PictureOffset => {
    const x = by.x ?? 0
    const y = by.y ?? 0
    if (by.space === "drawing") {
      if (point._tag !== "AnchorRef") {
        throw new Cause.IllegalArgumentError(
          'Move a Video.ref(id).point(…) in "drawing" space; add to a literal point\'s numbers, or use "picture"',
        )
      }
      return { ...point, offset: { x: (point.offset?.x ?? 0) + x, y: (point.offset?.y ?? 0) + y } }
    }
    const shifted = point._tag === "PictureOffset"
    return {
      _tag: "PictureOffset",
      point: shifted ? point.point : point,
      by: { x: (shifted ? point.by.x : 0) + x, y: (shifted ? point.by.y : 0) + y },
    }
  },
)

type BoxPoint = Exclude<Scene.AnchorRef["point"], string>

/**
 * A drawing's identity and the points that follow it after layout: points of its box, and, when
 * the reference was made with the image it draws, the points that image declares, by name.
 *
 * @category layout
 */
export interface DrawingRef<Points extends string = never> {
  readonly id: string
  /**
   * A point along each axis of the target box or fitted source region, or a point the image
   * declares, by name: `point("crown")`. A named point follows the picture through its fit and
   * crop, faces the way it declares, and its pixels are the picture's own. Move it with
   * `Video.offset`.
   */
  readonly point: {
    (point: BoxPoint, options?: Pick<Scene.AnchorRef, "region"> & { readonly offset?: never }): Scene.AnchorRef
    (name: Points): Scene.AnchorRef
  }
  /** Corners in top-left, top-right, bottom-right, bottom-left order, before the target turns. */
  readonly box: (options?: { readonly padding?: number }) => Scene.AnchorBox
  /** Part of an image, video or nest in source pixels, or its whole visible picture without the letterbox.
   * A given region must fit inside the picture and survive `cover` cropping. */
  readonly region: (...args: [] | [rect: Scene.Region]) => Scene.AnchorBox
}

/**
 * Refers to a drawing with a nonempty `.id()`. Use the view's `h.id()` to generate distinct IDs
 * for repeated view instances. A shot overlay can also read IDs from its shot's picture.
 *
 * Use a point in `geometry({ at })`, as an `anchor`, or in a path started with `h.path.moveTo`.
 * The point follows its target and the groups around it, in the frame or the texture where the
 * reference is drawn. An attached drawing is positioned after layout and takes no space in its
 * group's layout.
 *
 * Give it the image the drawing draws, `Video.ref(id, Clac)`, to read the points that image
 * declares by name: a name the image doesn't declare is a type error. A pose that changes takes
 * any image that declares the names: `Video.ref(id, pose)` where `pose` is an
 * `Assets.ImageFile<"crown">`. When the drawn image lacks the point, the frame fails with a
 * `FrameLayoutError` that lists the points it has.
 *
 * ```ts
 * import { Assets, Video } from "corte-video"
 *
 * const Clac = Assets.image("Clac", new URL("./clac.svg", import.meta.url), {
 *   points: { crown: { x: 1090, y: 40, angle: -90 } },
 * })
 * const Beret = Assets.image("Beret", new URL("./beret.svg", import.meta.url), {
 *   points: { band: { x: 1350, y: 1700, angle: -90 } },
 * })
 *
 * export const Crowned = Video.view({
 *   name: "Crowned",
 *   view: (h) => {
 *     const head = Video.ref(h.id("head"), Clac)
 *     const beret = Video.ref(h.id("beret"), Beret)
 *     return h.group.children(
 *       h.image.source(Clac).id(head.id).geometry({ align: "center", height: 900 }),
 *       // The band on the crown, tilting and scaling with the drawing, 700 of its pixels wide.
 *       h.image
 *         .source(Beret)
 *         .id(beret.id)
 *         .geometry({ at: head.point("crown"), anchor: beret.point("band"), inherit: { rotation: 1, scale: 1 }, width: 700 }),
 *     )
 *   },
 * })
 * ```
 *
 * @category layout
 */
export function ref(id: string): DrawingRef
export function ref<Points extends string>(id: string, image: Assets.ImageFile<Points>): DrawingRef<Points>
export function ref(id: string): DrawingRef<string> {
  function point(at: BoxPoint, options?: Pick<Scene.AnchorRef, "region">): Scene.AnchorRef
  function point(name: string): Scene.AnchorRef
  function point(at: Scene.AnchorRef["point"], options?: Pick<Scene.AnchorRef, "region">): Scene.AnchorRef {
    return { _tag: "AnchorRef", id, point: at, ...(options?.region === undefined ? {} : { region: options.region }) }
  }
  const box: DrawingRef["box"] = ({ padding = 0 } = {}) => ({
    corners: [
      { ...point({ x: "start", y: "start" }), offset: { x: -padding, y: -padding } },
      { ...point({ x: "end", y: "start" }), offset: { x: padding, y: -padding } },
      { ...point({ x: "end", y: "end" }), offset: { x: padding, y: padding } },
      { ...point({ x: "start", y: "end" }), offset: { x: -padding, y: padding } },
    ],
  })
  const region: DrawingRef["region"] = (...args) => {
    const region = args.length === 0 ? "picture" : args[0]
    if (region === undefined) {
      throw new Cause.IllegalArgumentError(
        "Choose a source rectangle before calling region(rect), or use region() for the whole picture",
      )
    }
    const corner = (x: Scene.Point, y: Scene.Point) => point({ x, y }, { region })
    return { corners: [corner("start", "start"), corner("end", "start"), corner("end", "end"), corner("start", "end")] }
  }
  return { id, point, box, region }
}

/**
 * A drawing that can stand on its own. Let helpers returning a span or a mask infer their
 * result so callers can place it inside a label or group. A drawing may read time, size and fonts.
 *
 * @category views
 */
export type Content<Msg = never, R = Provided> = Drawn<Msg, R>

/**
 * What a view reads, by the name `h.reads` has it: an owner, or `{ owner, optional }`. A view has no
 * Model and no messages, so nothing to `report` or to send `onChange`.
 *
 * @category views
 */
export type ViewReads = {
  readonly [name: string]:
    | Component.Shared.Owner
    | {
        readonly owner: Component.Shared.Owner
        readonly optional?: boolean | undefined
        readonly onChange?: never
        readonly report?: never
      }
}

type Empty = Record<never, never>

type ViewDefinition<Name extends string, Props, Sl extends string> = Pick<
  Component.DefineOptions<
    Name,
    Empty,
    never,
    Props,
    never,
    Empty,
    Empty,
    Empty,
    never,
    Sl,
    Empty,
    Empty,
    Empty,
    never,
    never
  >,
  "name" | "slots"
>

type ViewHelper<Props, Sl extends string, SR extends ViewReads> = Component.ViewHelper<
  Props,
  never,
  Elements,
  Empty,
  Sl,
  SR
>

/**
 * A video component without state. Read its decoded `h.props` and shared values, such as
 * `h.reads.time` with `reads: { time: Video.Time }`. To let the parent supply part of the drawing,
 * declare `slots: ["body"]` and place `h.slots.body` in the view.
 *
 * - **What it reads**: a shot's view reads what the whole film shares, `Video.Time` (the moment),
 *   `Video.Fonts`, `Video.Size` and `Cut.Cut`. Anything else is a prop with a Schema,
 *   `props: Schema.Struct({ punch: Moment.Moment })`, read as `h.props.punch`. A view that reads
 *   what its place doesn't give fails to compile at the call, with a property named for what to do.
 * - **Drawn inside another**, it's a child: `Title(h, { key: "title", props: { text } })`. With
 *   slots, `Panel(h, { slots: { body: Title(h, {}) } })`; what a slot is given reads its caller's
 *   shared values.
 * - **Alone**, it's a film of one shot:
 *   `Film.make({ video, timeline: () => Film.shot(Title, { length: "3 seconds" }) })`.
 *
 * ```ts
 * import { Animation, Video } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ text: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const now = h.reads.time
 *     return h.label
 *       .geometry({ align: "center" })
 *       .style({ fontSize: 96, fill: "#FFFFFF", opacity: Animation.progress(now, { length: "0.6 seconds" }) })
 *       .children(h.props.text)
 *   },
 * })
 * ```
 *
 * @category views
 */
export const view = <
  const Name extends string,
  Props = Empty,
  const SR extends ViewReads = Empty,
  const Sl extends string = never,
  C extends NonText<never, unknown> = Drawn<never>,
>(
  options: ViewDefinition<Name, Props, Sl> & {
    /**
     * The props, when the view takes any: a Schema, `Schema.Struct({ punch: Moment.Moment })`, read
     * as `h.props.punch`. A shot's props are what its program returns.
     */
    readonly props?: Schema.Codec<Props, unknown> | undefined
    /**
     * The owners it reads, by the name `h.reads` has them: `{ time: Video.Time, fonts: Video.Fonts }`.
     * What the film shares with every shot's view: `Video.Time`, the moment; `Video.Fonts`, the
     * fonts' metrics; `Video.Size`, the size it draws in (the picture's at a shot's root, a room's
     * or `Video.sized`'s below); and `Cut.Cut`, the film laid out. Anything else is a prop, or what
     * its shot shares with `{ shares: Key }`.
     */
    readonly reads?: SR | undefined
    /**
     * What it draws, from `h`: its props, its reads, its slots and the vocabulary, `h.group`,
     * `h.label`, …. A pure function of them, drawn for any frame in any order: it reads no clock
     * and keeps nothing between frames.
     */
    readonly view: (h: ViewHelper<NoInfer<Props>, NoInfer<Sl>, NoInfer<SR>>) => C
  } & (Empty extends NoInfer<Props> ? unknown : { readonly props: Schema.Codec<Props, unknown> }) &
    (Empty extends NoInfer<SR> ? unknown : { readonly reads: SR }) &
    ([NoInfer<Sl>] extends [never] ? unknown : { readonly slots: ReadonlyArray<Sl> }),
): Component.Component<
  Name,
  Props,
  Empty,
  never,
  never,
  View.Requirements<C> | Component.SharedRequirements<SR>,
  Elements,
  Empty,
  Sl
> => {
  return stateless(component, options)
}
