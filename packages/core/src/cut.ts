import * as Component from "effect/ui/Component"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { View } from "./film.ts"
import { Shot, type Timing } from "./internal/timeline.ts"
import * as Moment from "./moment.ts"

// The laid-out film as Effect UI shared state, for the parts of the picture that read across time:
// a cold open that shows a later shot, a recap, a caption styled by the shot it's over. The frame's
// root shares it; a view reads it with `reads: { cut: Cut.Cut }`.

/**
 * The cut a view reads: the film's end, and its shots laid out.
 *
 * @category models
 */
export const Shape = Schema.Struct({ end: Moment.Moment, shots: Schema.Array(Shot) })
export type Shape = typeof Shape.Type

/**
 * The film's cut, for a view to read: `reads: { cut: Cut.Cut }`, then `h.reads.cut`.
 *
 * @category shared state
 */
export const Cut = Component.sharedKey({ name: "CutProvider", schema: Shape })

/**
 * The cut a layout's `Timing` gives.
 *
 * @category constructors
 */
export const fromTiming = (timing: Timing): Shape => ({ end: timing.end, shots: timing.shots })

/**
 * A shot as the cut has it: its key, its view's name and its span.
 *
 * @category models
 */
export interface Placement {
  readonly key: string
  readonly view: string
  readonly start: Moment.Moment
  readonly end: Moment.Moment
}

/**
 * A shot of a view, found: its place in the cut, and the props it's drawn with.
 *
 * @category models
 */
export interface Found<Props> extends Placement {
  readonly props: Props
}

const placement = (shot: Shot): Placement => ({ key: shot.key, view: shot.view, start: shot.start, end: shot.end })

/**
 * The shot of `view`, and of `key` when the film has two of it: its place in the cut and its props,
 * decoded with the view's own Schema, as `Array.findFirst` finds, `None` when the film has no such
 * shot. A view drawn by a shot that shares a value has no props: it's found with `{}`. A layout gives
 * every view a name of its own, so its name finds it.
 *
 * @category finding
 */
export const find = <const Name extends string, Props, Model, Msg, Events, S>(
  cut: Shape,
  view: View<Name, Props, Model, Msg, Events, S>,
  options: { readonly key?: string } = {},
): Option.Option<Found<Props>> =>
  Option.flatMap(
    Option.fromUndefinedOr(
      cut.shots.find(
        (candidate) =>
          candidate.view === view.definition.name && (options.key === undefined || candidate.key === options.key),
      ),
    ),
    (shot) =>
      Option.map(
        Schema.decodeUnknownOption(Schema.toCodecJson(view.props))(shot._tag === "Props" ? shot.props : {}),
        (props) => ({ ...placement(shot), props }),
      ),
  )

/**
 * The shot on screen at a moment of the film, `None` past its end.
 *
 * @category finding
 */
export const at = (cut: Shape, moment: Moment.Moment): Option.Option<Placement> =>
  Option.map(
    Option.fromUndefinedOr(
      cut.shots.find(
        (shot) => Moment.isGreaterThanOrEqualTo(moment, shot.start) && Moment.isLessThan(moment, shot.end),
      ),
    ),
    placement,
  )
