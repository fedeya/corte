import { checked } from "./component.ts"
import type * as Children from "./content.ts"
import type * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import type * as Schema from "effect/Schema"
import { stateless } from "./stateless.ts"
import type * as Scene from "../scene.ts"
import { component as define, type Drawn, type DrawnInput, type Elements } from "./elements.ts"
import type { Provided } from "./shared.ts"

/** Defines a video component with a Model and messages, such as one that replays recorded edits.
 * @category views
 */
export const component = checked(define)

export {
  type Drawn,
  type DrawnInput,
  type Elements,
  type FilterInput,
  type H,
  name,
  texture,
  type Texture,
} from "./elements.ts"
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
  /** A point along each axis of the target box. An offset is in the target's own pixels. */
  readonly point: (
    point: Scene.AnchorRef["point"],
    options?: { readonly offset?: Scene.Translation },
  ) => Scene.AnchorRef
  /** Corners in top-left, top-right, bottom-right, bottom-left order, before the target turns. */
  readonly box: (options?: { readonly padding?: number }) => {
    readonly corners: readonly [Scene.AnchorRef, Scene.AnchorRef, Scene.AnchorRef, Scene.AnchorRef]
  }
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
    ...(options?.offset === undefined ? {} : { offset: options.offset }),
  })
  return {
    id,
    point,
    box: ({ padding = 0 } = {}) => ({
      corners: [
        point({ x: "start", y: "start" }, { offset: { x: -padding, y: -padding } }),
        point({ x: "end", y: "start" }, { offset: { x: padding, y: -padding } }),
        point({ x: "end", y: "end" }, { offset: { x: padding, y: padding } }),
        point({ x: "start", y: "end" }, { offset: { x: -padding, y: padding } }),
      ],
    }),
  }
}

/**
 * A drawing that can stand on its own. For helpers returning a span or mask, leave the result
 * inferred so the caller knows which parent it needs. A drawing may read time, size and fonts.
 *
 * @category views
 */
export type Content<Msg = never, R = Provided> = Drawn<Msg, R>

/**
 * What a group or layer takes, including masks, holes and arrays. Use it as a constraint
 * to keep the requirements of the supplied child.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * const Frame = <M, C extends Video.GroupChild<M>>(h: Video.H<M>, child: C) => h.group(child)
 * ```
 *
 * @category views
 */
export type GroupChild<Msg = never> = DrawnInput<Msg, Children.GroupItem>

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
> &
  Children.Slots<Sl>

/**
 * A video component without state. Read its decoded `h.props` and shared values, such as
 * `h.reads.time` with `reads: { time: Video.Time }`. To let the parent supply part of the drawing,
 * declare `slots: ["body"]` and place `h.slots.body` in the view. The parent of the slot determines
 * what its caller can pass. A label takes text and spans, a span takes text, a group or layer
 * takes drawings and masks, and a mask takes drawings.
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
  C extends Drawn<never, unknown> = Drawn<never>,
>(
  options: ViewDefinition<Name, Props, Sl> & {
    /** The props, when the view takes any. */
    readonly props?: Schema.Codec<Props, unknown> | undefined
    /** The owners it reads, by the name `h.reads` has them: `{ time: Video.Time, fonts: Video.Fonts }`. */
    readonly reads?: SR | undefined
    readonly view: (h: ViewHelper<NoInfer<Props>, NoInfer<Sl>, NoInfer<SR>>) => C
  } & Children.Root<C> &
    (Empty extends NoInfer<Props> ? unknown : { readonly props: Schema.Codec<Props, unknown> }) &
    (Empty extends NoInfer<SR> ? unknown : { readonly reads: SR }) &
    ([NoInfer<Sl>] extends [never] ? unknown : { readonly slots: ReadonlyArray<Sl> }),
): Children.Mounted<Name, Props, View.Requirements<C> | Component.SharedRequirements<SR>, Elements, Sl> => {
  return stateless(define, options)
}
