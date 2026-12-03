import * as Component from "effect/ui/Component"
import * as Function from "effect/Function"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { View } from "./film.ts"
import { Shot, TempoChange, type Timing } from "./internal/timeline.ts"
import * as Moment from "./moment.ts"

// The laid-out film as Effect UI shared state, for the parts of the picture that read across time:
// a cold open that shows a later shot, a recap, a caption styled by the shot it's over. The frame's
// root shares it; a view reads it with `reads: { cut: Cut.Cut }`.

/**
 * The cut a view reads: the film's end, its shots laid out, and its tempo's changes, for `Cut.beat`.
 *
 * @category models
 */
export const Shape = Schema.Struct({ end: Moment.Moment, shots: Schema.Array(Shot), tempo: Schema.Array(TempoChange) })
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
export const fromTiming = (timing: Timing): Shape => ({ end: timing.end, shots: timing.shots, tempo: timing.tempo })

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
  options: { readonly key?: string | undefined } = {},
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

/**
 * Where a moment falls on the film's beat: its beat and bar since the film began, the beat in its
 * bar, and how far through that beat it is, at the tempo then. `Cut.beat` finds it.
 *
 * @category models
 */
export const BeatPosition = Schema.Struct({
  /** Beats since the film began, from 0. */
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Bars since the film began, from 0. */
  bar: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The beat in its bar, from 0, the downbeat. */
  beat: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** How far through its beat, from 0 on the beat line toward 1 at the next. */
  phase: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  /** The tempo then: beats a minute, and beats to a bar. */
  bpm: Schema.Finite.check(Schema.isGreaterThan(0)),
  beatsPerBar: Schema.Int.check(Schema.isGreaterThan(0)),
})
export type BeatPosition = typeof BeatPosition.Type

/**
 * Where `moment` falls on the film's beat, `None` in a film without a tempo or before it starts. A
 * `Tempo.set` starts a bar where it happens, as it does in the timeline, and a line falls on its
 * nearest flick, so a moment the timeline reached with `Tempo.next` is on its line, with phase 0.
 *
 * ```ts
 * import { Option } from "effect"
 * import { Cut, Video } from "corte"
 *
 * // A ring that swells on every beat and twice as much on the downbeat.
 * export const Pulse = Video.view({
 *   name: "Pulse",
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const swell = Option.match(Cut.beat(h.reads.cut, h.reads.time.at), {
 *       onNone: () => 0,
 *       onSome: ({ beat, phase }) => (beat === 0 ? 2 : 1) * (1 - phase) ** 3,
 *     })
 *     const r = 200 + 40 * swell
 *     return h.ellipse.geometry({ cx: 960, cy: 540, rx: r, ry: r }).style({ stroke: { width: 8, color: "#FFFFFF" } })
 *   },
 * })
 * ```
 *
 * @category finding
 */
export const beat: {
  (moment: Moment.Moment): (cut: Shape) => Option.Option<BeatPosition>
  (cut: Shape, moment: Moment.Moment): Option.Option<BeatPosition>
} = Function.dual(2, (cut: Shape, moment: Moment.Moment): Option.Option<BeatPosition> => {
  const changes = [...cut.tempo].sort((a, b) => Moment.Order(a.at, b.at))
  const at = moment.flicks
  let index = 0
  let bar = 0
  for (const [position, change] of changes.entries()) {
    if (at < change.at.flicks) break
    const next = changes[position + 1]
    const beatLength = (60 / change.bpm) * Moment.flicksPerSecond
    const barLength = beatLength * change.beatsPerBar
    // Lines at or before a moment, on a grid that starts with a downbeat at the change: a line is on
    // its nearest flick.
    const linesTo = (flicks: number, length: number) => Math.floor((flicks - change.at.flicks + 0.5) / length) + 1
    if (next !== undefined && at >= next.at.flicks) {
      index += linesTo(next.at.flicks - 1, beatLength)
      bar += linesTo(next.at.flicks - 1, barLength)
      continue
    }
    const beats = linesTo(at, beatLength) - 1
    const bars = linesTo(at, barLength) - 1
    const line = change.at.flicks + Math.round(beats * beatLength)
    return Option.some({
      index: index + beats,
      bar: bar + bars,
      beat: beats - bars * change.beatsPerBar,
      phase: Math.min(1, Math.max(0, (at - line) / beatLength)),
      bpm: change.bpm,
      beatsPerBar: change.beatsPerBar,
    })
  }
  return Option.none()
})
