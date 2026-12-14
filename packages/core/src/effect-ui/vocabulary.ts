import * as Cause from "effect/Cause"
import type * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import type * as Schema from "effect/Schema"
import { stateless } from "./stateless.ts"
import type * as Scene from "../scene.ts"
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

/**
 * A drawing's identity and the points that follow its box after layout.
 *
 * @category layout
 */
export interface DrawingRef {
  readonly id: string
  /** A point along each axis of the target box or fitted source region. An offset is in
   * layout pixels before the target's transforms. */
  readonly point: (
    point: Scene.AnchorRef["point"],
    options?: Pick<Scene.AnchorRef, "region" | "offset">,
  ) => Scene.AnchorRef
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
 * Use a point in `geometry({ at })` or a path started with `h.path.moveTo`. The point follows its target and the
 * groups around it, in the frame or the texture where the reference is drawn. An attached
 * drawing is positioned after layout and takes no space in its group's layout.
 *
 * @category layout
 */
export const ref = (id: string): DrawingRef => {
  const point: DrawingRef["point"] = (point, options) => ({
    _tag: "AnchorRef",
    id,
    point,
    ...(options?.region === undefined ? {} : { region: options.region }),
    ...(options?.offset === undefined ? {} : { offset: options.offset }),
  })
  const box: DrawingRef["box"] = ({ padding = 0 } = {}) => ({
    corners: [
      point({ x: "start", y: "start" }, { offset: { x: -padding, y: -padding } }),
      point({ x: "end", y: "start" }, { offset: { x: padding, y: -padding } }),
      point({ x: "end", y: "end" }, { offset: { x: padding, y: padding } }),
      point({ x: "start", y: "end" }, { offset: { x: -padding, y: padding } }),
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
