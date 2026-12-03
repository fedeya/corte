import * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import * as Schema from "effect/Schema"
import * as MomentValue from "../moment.ts"
import * as Metrics from "../text/metrics.ts"
import { component, type Drawn, type H } from "./elements.ts"

// What every part of a frame's tree shares, as Effect UI shared state: the moment it's at, and the
// fonts it measures text with. Readers name the keys, `reads: { time: Video.Time }`; the owners
// behind them, named for the keys they adopt, are VideoUI's, `Video.during`'s and `Video.at`'s.

/**
 * Where a stretch of the film is at the frame being drawn. A shot is one stretch, a window
 * (`Video.during`) one inside it, with its own frame zero.
 *
 * @category shared state
 */
export const Now = Schema.Struct({
  /**
   * The frame, counted from the stretch's start: negative before it starts, when it's drawn early,
   * and between two frames when time is stretched, as in slow motion.
   */
  frame: Schema.Finite,
  /** How long the stretch lasts, in frames. */
  durationInFrames: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  fps: Schema.Int.check(Schema.isGreaterThan(0)),
  /**
   * The same instant in the film, a `Moment` from its start: what keeps time with the whole film,
   * such as the beat or a sound, reads this. `Moment.toFrame(now.at, now.fps)` is the film's frame.
   */
  at: MomentValue.Moment,
})
export type Now = typeof Now.Type

/**
 * A moment to draw at, for `Video.at` and `VideoUI.prerender`: its frame, its length and its rate.
 * Its instant in the film, `at`, follows from its frame and rate unless given, as when a film inside
 * the film keeps its own frames but stays at the outer film's instant.
 *
 * Validated as `Now.make` validates, and throwing as it throws: a rate that isn't a whole number of
 * frames a second, or a length below zero, isn't a moment.
 *
 * ```ts
 * import { Video } from "corte"
 *
 * // A reel of 24 fps footage inside a film, at its own frame: half the film's, in slow motion.
 * const Reel = (h: Video.H, now: Video.Now) => h.label.geometry({ x: 960, y: 540 }).children(`reel ${now.frame}`)
 *
 * export const Screen = Video.view({
 *   name: "Screen",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     Video.at(
 *       h,
 *       { key: "reel", now: Video.makeNow({ frame: h.reads.time.frame / 2, durationInFrames: 240, fps: 24 }) },
 *       (now) => Reel(h, now),
 *     ),
 * })
 * ```
 *
 * @category constructors
 */
export const makeNow = (options: {
  readonly frame: number
  readonly durationInFrames: number
  readonly fps: number
  readonly at?: MomentValue.Moment
}): Now =>
  Now.make({
    frame: options.frame,
    durationInFrames: options.durationInFrames,
    fps: options.fps,
    at: options.at ?? MomentValue.fromFrameUnsafe(options.frame, options.fps),
  })

/**
 * The moment of the stretch a component is in: `reads: { time: Video.Time }`, then `h.reads.time`.
 * VideoUI puts one above everything it draws, and `Video.during` and `Video.at` give a part of the
 * tree a moment of its own. Rendering a reader with no moment above it doesn't type-check.
 *
 * @category shared state
 */
export const Time = Component.sharedKey({ name: "TimeProvider", schema: Now })

/**
 * The metrics of the composition's fonts, to measure text with `Video.textWidth`:
 * `reads: { fonts: Video.Fonts }`, then `h.reads.fonts`. VideoUI puts them above everything it draws.
 *
 * @category shared state
 */
export const Fonts = Component.sharedKey({ name: "FontsProvider", schema: Metrics.Fonts })
export type Fonts = Metrics.Fonts

/**
 * What reading the moment adds to a component's requirements.
 *
 * @category shared state
 */
export type Timed = Component.Shared<"TimeProvider">

/**
 * What VideoUI puts above everything it draws, the moment and the fonts, as requirements.
 *
 * @category shared state
 */
export type Provided = Timed | Component.Shared<"FontsProvider">

// The owners, each named for the key it adopts, so a reader finds the nearest one, whichever.

/** Starts a timeline of its own at `now`: the root of a frame, or a part drawn at another moment. */
export const TimeAt = component({
  name: "TimeProvider",
  props: Schema.Struct({ now: Now }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Time, schema: Now, value: ({ props }) => props.now },
}).make({ init: () => ({}), update: {}, parts: (p) => ({ now: p.props.now }) })

const Stretch = Schema.Struct({
  /** Where the stretch starts, in the frames of the one it's in: 0 without it or `opens`. */
  from: Schema.optional(Schema.Finite),
  /** Or the moment of the film it starts at: on the frame that moment falls in. */
  opens: Schema.optional(MomentValue.Moment),
  /** How long it lasts; without a length or `closes`, until the one it's in ends. */
  durationInFrames: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Or the moment of the film it ends at: it's over from the frame that moment falls in. */
  closes: Schema.optional(MomentValue.Moment),
  /** The stretch's frame to draw; without one, the same instant as the one it's in. */
  frame: Schema.optional(Schema.Finite),
})
const decodeStretch = Schema.decodeUnknownSync(Stretch)
// A moment someone built, checked where it's drawn: a frame that can't be fails, saying what's wrong.
const decodeNow = Schema.decodeUnknownSync(Now)

// The frame of `above` a moment of the film falls in, as a shot's start does: as many frames from
// the one drawn as the film's frames between them.
const frameOf = (above: Now, moment: MomentValue.Moment) =>
  above.frame - (MomentValue.toFrame(above.at, above.fps) - MomentValue.toFrame(moment, above.fps))

// The stretch of `above` that starts at its frame `from`, or on the frame `opens` falls in: its
// frames count from there, and its film's moment follows the frame it's drawn at.
const stretch = (above: Now, { from, opens, durationInFrames, closes, frame }: typeof Stretch.Type): Now => {
  const start = opens === undefined ? (from ?? 0) : frameOf(above, opens)
  const end = closes === undefined ? above.durationInFrames : frameOf(above, closes)
  const at = frame ?? above.frame - start
  return {
    frame: at,
    // Its frames count up from 0 by one: those before its end.
    durationInFrames: durationInFrames ?? Math.max(0, Math.ceil(end - start)),
    fps: above.fps,
    // The film's moment moves with the frame: as many frames on, or back, as it's drawn from.
    at: MomentValue.fromFlicksUnsafe(
      Math.ceil(above.at.flicks + ((start + at - above.frame) * MomentValue.flicksPerSecond) / above.fps),
    ),
  }
}

/**
 * Where a window opens and how long it's open, for `Video.during` and `Video.at`: from a frame of the
 * stretch it's in, or a moment of the film, for some frames, or until a moment.
 *
 * @category timing
 */
export type Window = {
  /** Tells two windows that open and last alike apart. */
  readonly key?: string
  /**
   * Where it opens: a frame of the stretch it's in, 0 by default, or a moment of the film, such as
   * the start of a line, on the frame that moment falls in, as a shot is.
   */
  readonly from?: number | MomentValue.Moment
} & (
  | {
      /** How many frames it's open; without it or `until`, to the end of the stretch it's in. */
      readonly durationInFrames?: number
      readonly until?: never
    }
  | {
      /** The moment of the film it closes at: it's over from the frame that moment falls in. */
      readonly until: MomentValue.Moment
      readonly durationInFrames?: never
    }
)

const windowProps = ({ from, durationInFrames, until }: Window) =>
  decodeStretch({
    ...(typeof from === "number" ? { from } : from === undefined ? {} : { opens: from }),
    ...(durationInFrames === undefined ? {} : { durationInFrames }),
    ...(until === undefined ? {} : { closes: until }),
  })

// A window's key among its view's others: where it opens and how long it lasts.
const windowKey = (kind: string, { from = 0, durationInFrames, until }: Window) => {
  const instant = (moment: number | MomentValue.Moment) =>
    typeof moment === "number" ? `${moment}` : `${MomentValue.toSeconds(moment)}s`
  return `${kind} ${instant(from)}+${until === undefined ? (durationInFrames ?? "") : `${instant(until)}`}`
}

/** A stretch of the moment above: its frames count from `from`. */
const TimeStretch = component({
  name: "TimeProvider",
  props: Stretch,
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Time, schema: Now, value: ({ props, reads }) => stretch(reads.parent, props) },
  reads: { parent: Time },
}).make({ init: () => ({}), update: {}, parts: (p) => ({ now: stretch(p.reads.parent, p.props) }) })

/** Shares the fonts' metrics with everything below it. */
export const FontsProvider = component({
  name: "FontsProvider",
  props: Schema.Struct({ fonts: Metrics.Fonts }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Fonts, schema: Metrics.Fonts, value: ({ props }) => props.fonts },
}).make({ init: () => ({}), update: {} })

/**
 * A window of the stretch it's in, as Remotion's `<Sequence from>`: `draw` runs only from frame
 * `from`, for `durationInFrames` or to the end, and gets the window's moment, whose frames count
 * from its start. Components inside read that moment too.
 *
 * In a film, a window opens on a moment, `from: said.start`, and closes on one, `until: said.end`,
 * from the frame each falls in, as a shot does, wherever in the film the shot is.
 *
 * Its key, among the other windows of the view, is where it opens and how long it lasts; two that
 * open and last alike need a `key` each, as any two children do.
 *
 * Call the window's moment `now`, as the view's: inside, it's the window's, and `h.reads.time` is
 * still the view's.
 *
 * ```ts
 * import { Animation, Video } from "corte"
 *
 * // Parts of a view, drawn at the moment they're given.
 * const Title = (h: Video.H, now: Video.Now) =>
 *   h.label
 *     .geometry({ x: 960, y: 540 })
 *     .style({ fontSize: 96, fill: "#FFFFFF", anchor: "middle", opacity: Animation.progress(now.frame, 0, 15) })
 *     .children("corte")
 * const Credits = (h: Video.H) =>
 *   h.label.geometry({ x: 960, y: 540 }).style({ fontSize: 48, fill: "#FFFFFF", anchor: "middle" }).children("fin")
 *
 * // The title for the first two seconds, from its own frame 0; the credits from then on.
 * const Film = Video.view({
 *   name: "Film",
 *   view: (h) =>
 *     h.group(
 *       Video.during(h, { durationInFrames: 60 }, (now) => Title(h, now)),
 *       Video.during(h, { from: 60 }, () => Credits(h)),
 *     ),
 * })
 * ```
 *
 * @category timing
 */
export const during = <Msg, R = never>(h: H<Msg>, window: Window, draw: (now: Now) => Drawn<Msg, R>) =>
  TimeStretch(h, {
    key: window.key ?? windowKey("during", window),
    props: windowProps(window),
    view: ({ now }) => (now.frame >= 0 && now.frame < now.durationInFrames ? draw(now) : h.group()),
  })

/**
 * Draws at another moment, whatever the moment around it: windows and components inside count from
 * that moment, not from the one drawing them.
 *
 * - Another stretch of the same film: a window, as `Video.during` takes, where it starts and how
 *   long it lasts, in this stretch's frames or at the film's moments. It's drawn at `frame`, or at
 *   the same instant without one: at 30 fps, a replay of the shot's first two seconds that starts on
 *   its frame 120 is
 *   `Video.at(h, { from: 0, durationInFrames: 60, frame: now.frame - 120 }, (replay) => Recap(h, replay))`,
 *   and of a line, `Video.at(h, { from: said.start, until: said.end, frame }, …)`. A `frame` between
 *   two, such as `(now.frame - 120) / 2`, stretches its time.
 * - Something with a timeline of its own, such as a film inside the film, or another shot found with
 *   `Cut.find`: its whole `now`, made with `Video.makeNow`.
 *
 * @category timing
 */
export function at<Msg, R = never>(
  h: H<Msg>,
  options: Window & {
    /** The window's frame to draw; without one, the same instant as the stretch it's in. */
    readonly frame?: number
  },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed>
export function at<Msg, R = never>(
  h: H<Msg>,
  options: { readonly key?: string; readonly now: Now },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed>>
export function at<Msg, R = never>(
  h: H<Msg>,
  options: (Window & { readonly frame?: number }) | { readonly key?: string; readonly now: Now },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed> {
  if ("now" in options) {
    const now = decodeNow(options.now)
    return TimeAt(h, { key: options.key ?? "at", props: { now }, view: () => draw(now) })
  }
  const { frame } = options
  return TimeStretch(h, {
    key: options.key ?? windowKey("at", options),
    props: frame === undefined ? windowProps(options) : { ...windowProps(options), frame },
    view: ({ now }) => draw(now),
  })
}
