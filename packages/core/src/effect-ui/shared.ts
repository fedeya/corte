import * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import * as Schema from "effect/Schema"
import { framesBefore } from "../internal/frames.ts"
import * as Rate from "../internal/rate.ts"
import * as MomentValue from "../moment.ts"
import * as Metrics from "../text/metrics.ts"
import * as Scene from "../scene.ts"
import { component, countingTextures, type Drawn, type H, provideTextureSize } from "./elements.ts"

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
  /** Its frame rate: the film's, or the stretch's own, as a reel of 24 fps footage inside a film keeps. */
  fps: MomentValue.FrameRate,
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
 * The rate is a plain number, decoded as `Moment.FrameRate` decodes it: `fps: 24`, or
 * `fps: 30000 / 1001`. Decoded as `Now` decodes, and throwing a `SchemaError` where it fails: a rate
 * that isn't a frame rate, such as `29.97`, or a length below zero, isn't a moment.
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
}): Now => {
  const { frame, durationInFrames, fps } = decodeMade({
    frame: options.frame,
    durationInFrames: options.durationInFrames,
    fps: options.fps,
  })
  return Now.make({ frame, durationInFrames, fps, at: options.at ?? MomentValue.fromFrameUnsafe(frame, fps) })
}

const decodeMade = Schema.decodeUnknownSync(Now.mapFields(({ at: _, ...fields }) => fields))

/**
 * Frames since `mark` at `now`: 0 on the frame the mark falls in, as a shot counts its frames from
 * the frame its start falls in, below 0 before it, and between two when time is stretched. A motion
 * that starts on a mark the timeline gave, a hit or a line, counts from it, so it starts on the frame
 * the hit is heard in.
 *
 * ```ts
 * import { Schema } from "effect"
 * import { Animation, Moment, Video } from "corte"
 *
 * // A card that slams in from twice its size when the hit is heard.
 * export const Card = Video.view({
 *   name: "Card",
 *   props: Schema.Struct({ hit: Moment.Moment }),
 *   reads: { time: Video.Time },
 *   view: (h, { hit }) => {
 *     const now = h.reads.time
 *     const scale = Animation.spring({ frame: Video.since(now, hit), fps: now.fps, from: 2, to: 1 })
 *     return h.group
 *       .translateBy({ x: 960, y: 540 })
 *       .transform({ scale })
 *       .children(h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 120, anchor: "middle" }).children("30 fps"))
 *   },
 * })
 * ```
 *
 * @category timing
 */
export const since = (now: Now, mark: MomentValue.Moment): number => {
  const from = MomentValue.toFrame(mark, now.fps)
  // On a frame's start, as every frame but one stretched in time is, the count is whole and exact at
  // any rate; between two, the fraction of a frame past the mark's.
  const frame = MomentValue.toFrame(now.at, now.fps)
  return Rate.frameStart(frame, now.fps) === now.at.flicks
    ? frame - from
    : ((now.at.flicks - Rate.frameStart(from, now.fps)) * now.fps) / MomentValue.flicksPerSecond
}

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
 * The size of the frame, in pixels: `reads: { size: Video.Size }`, then `h.reads.size`. VideoUI
 * puts it above everything it draws, so one view lays out a 16:9 and a 9:16 version of a film
 * from its size alone.
 *
 * ```ts
 * import { Video } from "corte"
 *
 * // A title that sits a tenth of the way up from the bottom, in the middle, at any size.
 * export const Lower = Video.view({
 *   name: "Lower",
 *   reads: { size: Video.Size },
 *   view: (h) => {
 *     const { width, height } = h.reads.size
 *     return h.label
 *       .geometry({ x: width / 2, y: height * 0.9 })
 *       .style({ fontSize: Math.min(width, height) / 12, anchor: "middle", maxWidth: width * 0.8 })
 *       .children("corte")
 *   },
 * })
 * ```
 *
 * @category shared state
 */
export const Size = Component.sharedKey({ name: "SizeProvider", schema: Scene.Viewport })
export type Size = Scene.Viewport

/**
 * What reading the moment adds to a component's requirements.
 *
 * @category shared state
 */
export type Timed = Component.Shared<"TimeProvider">

/**
 * What VideoUI puts above everything it draws, the moment, the fonts and the frame's size, as
 * requirements.
 *
 * @category shared state
 */
export type Provided = Timed | Component.Shared<"FontsProvider"> | Component.Shared<"SizeProvider">

// The owners, each named for the key it adopts, so a reader finds the nearest one, whichever.

/** Starts a timeline of its own at `now`: the root of a frame, or a part drawn at another moment. */
export const TimeAt = component({
  name: "TimeProvider",
  props: Schema.Struct({ now: Now }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Time, schema: Now, value: ({ props }) => props.now },
}).make({ init: () => ({}), update: {}, parts: (p) => ({ now: p.props.now }) })

// A window's props, as they cross the runtime. A frame and a moment are both numbers in JSON, a
// moment as flicks, so each has a field of its own: `from` or `opens`, `to` or `closes`.
const Stretch = Schema.Struct({
  /** Where the stretch starts, in the frames of the one it's in: 0 without it or `opens`. */
  from: Schema.optional(Schema.Int),
  /** Or the moment of the film it starts at: on the frame that moment falls in. */
  opens: Schema.optional(MomentValue.Moment),
  /** How long it lasts; without a length, `to` or `closes`, until the one it's in ends. */
  durationInFrames: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Or the frame of the one it's in that it ends before. */
  to: Schema.optional(Schema.Int),
  /** Or the moment of the film it ends at: it's on every frame that starts before it. */
  closes: Schema.optional(MomentValue.Moment),
  /** The stretch's frame to draw; without one, the same instant as the one it's in. */
  frame: Schema.optional(Schema.Finite),
})
const decodeStretch = Schema.decodeUnknownSync(Stretch)
// A moment someone built, checked where it's drawn: a frame that can't be fails, saying what's wrong.
const decodeNow = Schema.decodeUnknownSync(Now)

// The film's frame a stretch's frame 0 is at: a whole number of frames from the film's when it keeps
// the film's grid, slow motion included, and between two when its clock was set off the grid, as
// `Video.makeNow` with its own `at` can be. Moments are whole flicks, so a frame a flick off the grid
// is on it.
const origin = (above: Now) => {
  const frames = (above.at.flicks * above.fps) / MomentValue.flicksPerSecond - above.frame
  const whole = Math.round(frames)
  return Math.abs(frames - whole) * (MomentValue.flicksPerSecond / above.fps) <= 1 ? whole : frames
}

// The stretch of `above` that starts at its frame `from`, or on the frame `opens` falls in, and ends
// after `durationInFrames`, before its frame `to`, or after the last frame that starts before
// `closes`: its frames count from its start, and its film's moment follows the frame it's drawn at.
// `length` is where it ends, in its own frames, exactly: between two when its clock is off the grid,
// where its `durationInFrames` rounds it up, so a frame past it is still before that.
const stretch = (above: Now, { from, opens, durationInFrames, to, closes, frame }: typeof Stretch.Type) => {
  const start = opens === undefined ? (from ?? 0) : MomentValue.toFrame(opens, above.fps) - origin(above)
  const end = closes === undefined ? (to ?? above.durationInFrames) : framesBefore(closes, above.fps) - origin(above)
  const at = frame ?? above.frame - start
  const length = durationInFrames ?? Math.max(0, end - start)
  return {
    now: {
      frame: at,
      // Its frames count up from 0 by one: those before its end.
      durationInFrames: Math.ceil(length),
      fps: above.fps,
      // The film's moment moves with the frame: as many frames on, or back, as it's drawn from.
      at: MomentValue.fromFlicksUnsafe(Rate.shift(above.at.flicks, start + at - above.frame, above.fps)),
    } satisfies Now,
    length,
  }
}

/**
 * Where a window opens and how long it's open, for `Video.during` and `Video.at`. Each end is a frame
 * of the stretch it's in or a moment of the film, such as the start and end of a line: it opens on
 * the frame its moment falls in, as a shot does, and is open on every frame that starts before its
 * `until`, as a caption is on every frame its line is heard in. Frames are whole numbers.
 *
 * @category timing
 */
export type Window = {
  /** Tells two windows that open and last alike apart. */
  readonly key?: string | undefined
  /** Where it opens: a frame of the stretch it's in, 0 by default, or a moment of the film. */
  readonly from?: number | MomentValue.Moment | undefined
} & (
  | {
      /** How many frames it's open; without it or `until`, to the end of the stretch it's in. */
      readonly durationInFrames?: number | undefined
      readonly until?: undefined
    }
  | {
      /** Where it closes: a frame of the stretch it's in, which it's not open on, or a moment of the film. */
      readonly until: number | MomentValue.Moment
      readonly durationInFrames?: undefined
    }
)

const windowProps = ({ from, durationInFrames, until }: Window) =>
  decodeStretch({
    ...(typeof from === "number" ? { from } : from === undefined ? {} : { opens: from }),
    ...(durationInFrames === undefined ? {} : { durationInFrames }),
    ...(typeof until === "number" ? { to: until } : until === undefined ? {} : { closes: until }),
  })

// A window's key among its view's others: where it opens, then `+` how long it lasts or `..` where it
// closes, so two that open alike and close apart are told apart.
const windowKey = (kind: string, { from = 0, durationInFrames, until }: Window) => {
  const instant = (moment: number | MomentValue.Moment) =>
    typeof moment === "number" ? `${moment}` : `${MomentValue.toSeconds(moment)}s`
  return `${kind} ${instant(from)}${until === undefined ? `+${durationInFrames ?? ""}` : `..${instant(until)}`}`
}

/** A stretch of the moment above: its frames count from `from`. */
const TimeStretch = component({
  name: "TimeProvider",
  props: Stretch,
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Time, schema: Now, value: ({ props, reads }) => stretch(reads.parent, props).now },
  reads: { parent: Time },
}).make({ init: () => ({}), update: {}, parts: (p) => stretch(p.reads.parent, p.props) })

/** Shares the fonts' metrics with everything below it. */
export const FontsProvider = component({
  name: "FontsProvider",
  props: Schema.Struct({ fonts: Metrics.Fonts }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Fonts, schema: Metrics.Fonts, value: ({ props }) => props.fonts },
}).make({ init: () => ({}), update: {} })

/** Shares the frame's size with everything below it. */
export const SizeProvider = component({
  name: "SizeProvider",
  props: Schema.Struct({ size: Scene.Viewport }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Size, schema: Scene.Viewport, value: ({ props }) => props.size },
}).make({ init: () => ({}), update: {} })

// A texture's contents read its size. A component call reads the helper of the view it's in only for
// its type, `(_h, options) => make(component, options)` in effect/ui's Component.ts; a texture's
// builder has no helper, and the provider draws what it's handed.
const noHelper = <Msg>(): H<Msg> => undefined as never // oxlint-disable-line typescript/no-unsafe-type-assertion
provideTextureSize(<Msg>(key: string, size: Scene.Viewport, held: View.Content<Msg, unknown>) =>
  SizeProvider(noHelper<Msg>(), { key, props: { size }, view: () => held }),
)

/**
 * A window of the stretch it's in, as Remotion's `<Sequence from>`: `draw` runs only from frame
 * `from`, for `durationInFrames` or to the end, and gets the window's moment, whose frames count
 * from its start. Components inside read that moment too.
 *
 * In a film, a window opens and closes on the timeline's moments, wherever its shot is:
 * `{ from: said.start, until: said.end }` is open on every frame the line is heard in, from the one
 * it starts in, as its caption is.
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
    // Open on the frames before where it ends, exactly: off the grid, a frame can fall past its end
    // and still before the whole frames it rounds up to.
    view: ({ now, length }) => (now.frame >= 0 && now.frame < length ? countingTextures(() => draw(now)) : h.group()),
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
    readonly frame?: number | undefined
  },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed>
export function at<Msg, R = never>(
  h: H<Msg>,
  options: { readonly key?: string | undefined; readonly now: Now },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed>>
export function at<Msg, R = never>(
  h: H<Msg>,
  options:
    | (Window & { readonly frame?: number | undefined })
    | { readonly key?: string | undefined; readonly now: Now },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed> {
  if ("now" in options) {
    const now = decodeNow(options.now)
    return TimeAt(h, { key: options.key ?? "at", props: { now }, view: () => countingTextures(() => draw(now)) })
  }
  const { frame } = options
  return TimeStretch(h, {
    key: options.key ?? windowKey("at", options),
    props: frame === undefined ? windowProps(options) : { ...windowProps(options), frame },
    view: ({ now }) => countingTextures(() => draw(now)),
  })
}

/**
 * Draws at another size: what reads `Video.Size` inside gets `width` and `height` instead of the
 * frame's, as `Video.at` gives it another moment. It's drawn in the frame's coordinates still,
 * from its top-left corner: place it with a group, and clip it there if it spills. An `h.texture`
 * does this for what it holds, at its own size.
 *
 * ```ts
 * import { Video } from "corte"
 *
 * // A card laid out from the size it's drawn at.
 * const Card = Video.view({
 *   name: "Card",
 *   reads: { size: Video.Size },
 *   view: (h) => {
 *     const { width, height } = h.reads.size
 *     return h.label.geometry({ x: width / 2, y: height / 2 }).style({ fontSize: width / 12, anchor: "middle" }).children("hi")
 *   },
 * })
 *
 * // A split screen: each half lays the card out for 960×1080, not for the whole frame.
 * export const Split = Video.view({
 *   name: "Split",
 *   view: (h) =>
 *     h.group(
 *       Video.sized(h, { key: "left", width: 960, height: 1080 }, () => Card(h, {})),
 *       h.group.translateBy({ x: 960, y: 0 }).children(
 *         Video.sized(h, { key: "right", width: 960, height: 1080 }, () => Card(h, {})),
 *       ),
 *     ),
 * })
 * ```
 *
 * Its key, among the other children, is its size; two of one size side by side need a `key` each.
 *
 * @category layout
 */
export const sized = <Msg, R = never>(
  h: H<Msg>,
  size: Size & { readonly key?: string | undefined },
  draw: (size: Size) => Drawn<Msg, R>,
) => {
  const { key, ...given } = size
  return SizeProvider(h, {
    key: key ?? `sized ${given.width}×${given.height}`,
    props: { size: given },
    view: () => countingTextures(() => draw(given)),
  })
}
