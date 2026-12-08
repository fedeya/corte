import type * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import * as Schema from "effect/Schema"
import type * as Assets from "../render/assets.ts"
import * as DrawnBy from "../internal/drawn-by.ts"
import * as Metrics from "../text/metrics.ts"
import { component, countingTextures, type Drawn, type Elements, type H, viewProp } from "./elements.ts"
import type { Fonts, Provided } from "./shared.ts"

export { component, type Drawn, type DrawnInput, type Elements, type FilterInput, type H, name } from "./elements.ts"
export {
  at,
  during,
  Fonts,
  makeNow,
  Now,
  type Provided,
  since,
  Size,
  sized,
  Time,
  type Timed,
  type Window,
} from "./shared.ts"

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

/**
 * A component that draws its props and nothing else, which is what most video components are.
 * Nothing is stored between frames: what changes with the frame comes from the owners it reads,
 * `reads: { time: Video.Time }`, as `h.reads.time`. Read it once, as `now`.
 *
 * ```ts
 * import { Animation, Video } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ text: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h, { text }) => {
 *     const now = h.reads.time
 *     return h.label
 *       .geometry({ align: "center" })
 *       .style({ fontSize: 96, fill: "#FFFFFF", opacity: Animation.progress(now.frame, 0, 20) })
 *       .children(text)
 *   },
 * })
 * ```
 *
 * @category views
 */
export const view = <
  const Name extends string,
  Props = Record<never, never>,
  const SR extends ViewReads = Record<never, never>,
  R = never,
>(options: {
  readonly name: Name
  /** The props, when the view takes any. */
  readonly props?: Schema.Codec<Props, unknown>
  /** The owners it reads, by the name `h.reads` has them: `{ time: Video.Time, fonts: Video.Fonts }`. */
  readonly reads?: SR
  readonly view: (h: H & Component.SharedHelpers<SR>, props: Props) => Drawn<never, R>
}): Component.Component<
  Name,
  Props,
  Record<never, never>,
  never,
  never,
  R | Component.SharedRequirements<SR>,
  Elements
> => {
  const { view: draw, ...definition } = options
  DrawnBy.register(options.name)
  // Why `as any`, the one cast here: `component` (Effect UI's `define`) infers what a component
  // reads from the `reads` it's given, and here `reads` is the generic `SR`, which TypeScript can't
  // check against `define`'s inferred constraints. Called without the cast, `tsc` fails three ways:
  // `SR` "is not assignable to" `define`'s `reads`, the name widens to `string` and no longer
  // matches `Name`, and the `view`'s helper loses `SharedHelpers<SR>`. So this signature does the
  // checking, for every caller, and the call only forwards what it checked; the returned type is
  // the one declared above. Effect UI's own `withElements` casts its `define` call the same way, for
  // the same reason (`effect/src/ui/Component.ts`). Try again without it after upgrading `effect`.
  // oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-type-assertion, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/no-unsafe-return
  return (component as any)({ ...definition, model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: {},
    // What it draws carries its name, for an error about a value it drew to name it: a view that
    // keeps no state leaves no other trace in what's drawn.
    view: (h: H & Component.SharedHelpers<SR> & { readonly props: Props }) => {
      const drawn = countingTextures(h, () => draw(h, h.props))
      return View.isElementBuilder(drawn) ? drawn.prop(viewProp, options.name) : drawn
    },
  })
}

/**
 * Width of `text` at `fontSize`, in `font` or the default face, in pixels, from the fonts a view
 * reads: `Video.textWidth(h.reads.fonts, text, 96, Bold)`. Kerning isn't applied. Reach for it only
 * where boxes, badges, wrapping, rows, columns and grids don't already lay the text out. A face the composition
 * doesn't declare measures 0.
 *
 * @category measuring
 */
export const textWidth = (fonts: Fonts, text: string, fontSize: number, font?: Assets.FontFile): number =>
  Metrics.width(fonts, text, fontSize, font?.name)
