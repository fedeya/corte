import type * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import * as Schema from "effect/Schema"
import type * as Assets from "../render/assets.ts"
import * as DrawnBy from "../internal/drawn-by.ts"
import type * as Scene from "../scene.ts"
import * as Metrics from "../text/metrics.ts"
import { component, countingTextures, type Drawn, type Elements, viewProp } from "./elements.ts"
import type { Fonts, Provided } from "./shared.ts"

export { component, type Drawn, type DrawnInput, type Elements, type FilterInput, type H, name } from "./elements.ts"
export { PathCommand } from "./path-command.ts"
export {
  at,
  during,
  Fonts,
  makeNow,
  Now,
  type Provided,
  shutter,
  since,
  Size,
  sized,
  Time,
  type Timed,
  type Window,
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
 * What a view or a view helper returns: an element, or a builder still taking children. Never bare
 * text. It may hold windows and components that read the moment or the fonts, which VideoUI provides
 * above everything it draws.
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
 *       .style({ fontSize: 96, fill: "#FFFFFF", opacity: Animation.progress(now.frame, { from: 0, to: 20 }) })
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
  const { name, props, reads, slots, view: draw } = options
  DrawnBy.register(name)
  // As Effect UI's own `withElements`: `define` can't infer `reads` again from a generic, so the
  // signature above checks it and the call forwards it.
  // oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-type-assertion, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/no-unsafe-return
  return (component as any)({ name, props, reads, slots, model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: {},
    // What it draws carries its name, for an error about a value it drew to name it: a view that
    // keeps no state leaves no other trace in what's drawn.
    view: (h: ViewHelper<Props, Sl, SR>) => {
      const drawn = countingTextures(h, () => draw(h))
      return View.isElementBuilder(drawn) ? drawn.prop(viewProp, name) : drawn
    },
  })
}

/**
 * Advance width of one line of `text` at `fontSize`, in `font` or the default face, in pixels, from the fonts a view
 * reads: `Video.textWidth(h.reads.fonts, text, 96, Bold)`. Loaded fonts use the same text shaping as
 * the Skia render. Measure the complete line to include positioning between neighboring letters. Reach for it only
 * where boxes, badges, wrapping, rows, columns and grids don't already lay the text out. A face the composition
 * doesn't declare measures 0.
 *
 * @category measuring
 */
export const textWidth = (fonts: Fonts, text: string, fontSize: number, font?: Assets.FontFile): number =>
  Metrics.width(fonts, text, fontSize, font?.name)
