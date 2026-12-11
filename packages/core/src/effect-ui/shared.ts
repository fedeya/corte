import * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import * as Schema from "effect/Schema"
import { framesBefore } from "../internal/frames.ts"
import * as Rate from "../internal/rate.ts"
import * as MomentValue from "../moment.ts"
import * as Metrics from "../text/metrics.ts"
import {
  component,
  countingTextures,
  type Drawn,
  type Group,
  type H,
  type Size,
  SizeProvider,
  SizeSchema,
} from "./elements.ts"

export { Size, SizeProvider, SizeSchema } from "./elements.ts"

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
 * import { Video } from "corte-video"
 *
 * // A reel of 24 fps footage inside a film, at its own frame: half the film's, in slow motion.
 * const Reel = (h: Video.H, now: Video.Now) =>
 *   h.label.geometry({ align: "center" }).children(`reel ${now.frame}`)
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
 * import { Animation, Moment, Video } from "corte-video"
 *
 * // A card that slams in from twice its size when the hit is heard.
 * export const Card = Video.view({
 *   name: "Card",
 *   props: Schema.Struct({ hit: Moment.Moment }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { hit } = h.props
 *     const now = h.reads.time
 *     const scale = Animation.spring({ frame: Video.since(now, hit), fps: now.fps, from: 2, to: 1 })
 *     return h.label.geometry({ align: "center" }).style({ fontSize: 120, transform: { scale } }).children("30 fps")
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
 * The composition's loaded fonts, to lay text out with `Text.layout`: `reads: { fonts: Video.Fonts }`,
 * then `h.reads.fonts`. VideoUI shares them with every frame. When drawing a view alone, pass the value
 * returned by `Assets.fonts` in its shared state.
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

// `Now` describes a whole count of output frames. A window under a retimed clock can close
// between those frames. Remember its precise end while that clock is being used for sampling.
const exactLengths = new WeakMap<Now, number>()
const lengthOf = (now: Now) => exactLengths.get(now) ?? now.durationInFrames
const withLength = (now: Now, length: number) => {
  if (length !== now.durationInFrames) exactLengths.set(now, length)
  return now
}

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
  const end = closes === undefined ? (to ?? lengthOf(above)) : framesBefore(closes, above.fps) - origin(above)
  const at = frame ?? above.frame - start
  const length = durationInFrames ?? Math.max(0, end - start)
  return {
    now: withLength(
      {
        frame: at,
        // Its frames count up from 0 by one: those before its end.
        durationInFrames: Math.ceil(length),
        fps: above.fps,
        // The film's moment moves with the frame: as many frames on, or back, as it's drawn from.
        at: MomentValue.fromFlicksUnsafe(Rate.shift(above.at.flicks, start + at - above.frame, above.fps)),
      },
      length,
    ),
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

/** The rooms layout found for a frame's `Video.room`s, by the id each one's box goes by. */
const RoomsSchema = Schema.Record(Schema.String, SizeSchema)
export type Rooms = typeof RoomsSchema.Type
const Rooms = Component.sharedKey({ name: "RoomsProvider", schema: RoomsSchema })

/** The ids a `Video.room`'s box goes by: the renderer finds its room in the laid frame by it. */
export const roomPrefix = "corte/room:"

/** Shares the rooms a frame's layout found with everything below it. VideoUI puts it at every root. */
export const RoomsProvider = component({
  name: "RoomsProvider",
  props: Schema.Struct({ rooms: RoomsSchema }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Rooms, schema: RoomsSchema, value: ({ props }) => props.rooms },
}).make({ init: () => ({}), update: {} })

const RoomPart = component({
  name: "Room",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
  reads: { rooms: { owner: Rooms, optional: true } },
}).make({
  init: () => ({}),
  update: {},
  parts: (p) => {
    const id = `${roomPrefix}${p.id("room")}`
    return { id, room: p.reads.rooms?.[id] }
  },
})

/**
 * Draws with the room layout gives it: a grid's cell, a column's width, what a row's other children
 * leave. `draw` gets how wide and high the room is, and `Video.Size` read below it is the room, so
 * a view that sizes itself by `Video.Size` fits the room it's put in as it fits a frame. A room takes
 * all the room its parent offers, as a node sized `"fill"` both ways does, and what it draws is laid
 * out in it. Unlike the frame's size, a room's can be a fraction of a pixel, or 0.
 *
 * Reach for it for what layout doesn't decide: a type size, a stroke's width, `Text.layout`'s width.
 * A label wraps to its cell, and a node sized in `"%"` or `"fill"` follows it, without a room.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * // A count whose type is as big as its cell lets it be, whichever grid it's put in.
 * const Count = Video.view({
 *   name: "Count",
 *   view: (h) =>
 *     Video.room(h, (room) =>
 *       h.label
 *         .geometry({ align: "center" })
 *         .style({ fontSize: Math.min(room.width / 2, room.height * 0.8), fill: "#FFFAED" })
 *         .children("42"),
 *     ),
 * })
 *
 * export const Grid = Video.view({
 *   name: "Grid",
 *   view: (h) => h.group.grid({ columns: 3 }).children(Count(h, { key: "a" }), Count(h, { key: "b" }), Count(h, { key: "c" })),
 * })
 * ```
 *
 * The frame is laid out first with each room empty, then drawn again with what each room got: what
 * a room draws can't make it bigger. Drawing at a size of your own is `Video.sized`'s. Two rooms
 * side by side in one view need a `key` each.
 *
 * @category layout
 */
export function room<Msg, R = never>(
  h: H<Msg>,
  draw: (room: Size) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Component.Shared<"SizeProvider">>>
export function room<Msg, R = never>(
  h: H<Msg>,
  options: { readonly key: string },
  draw: (room: Size) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Component.Shared<"SizeProvider">>>
export function room<Msg, R = never>(
  h: H<Msg>,
  ...args: [(room: Size) => Drawn<Msg, R>] | [{ readonly key: string }, (room: Size) => Drawn<Msg, R>]
): View.Child<Msg, Exclude<R, Component.Shared<"SizeProvider">>> {
  const [options, draw] = args.length === 1 ? [{ key: "room" }, args[0]] : args
  return RoomPart(h, {
    key: options.key,
    props: {},
    // The box keeps taking all it's offered once its room is known, so every layout says what the
    // room is now, and a layout that can't give it any still says so. What it draws sits in a box of
    // the room's size inside, which what it draws can't grow.
    view: ({ id, room }) => {
      const box = h.group.id(id).geometry({ width: "fill", height: "fill" })
      return room === undefined
        ? box
        : box.children(
            h.group
              .geometry({ width: room.width, height: room.height })
              .overlap({ fit: "expand" })
              .children(SizeProvider(h, { props: { size: room }, view: () => countingTextures(h, () => draw(room)) })),
          )
    },
  })
}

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
 * import { Animation, Video } from "corte-video"
 *
 * // Parts of a view, drawn at the moment they're given.
 * const Title = (h: Video.H, now: Video.Now) =>
 *   h.label
 *     .geometry({ align: "center" })
 *     .style({ fontSize: 96, fill: "#FFFFFF", opacity: Animation.progress(now.frame, { from: 0, to: 15 }) })
 *     .children("corte")
 * const Credits = (h: Video.H) =>
 *   h.label.geometry({ align: "center" }).style({ fontSize: 48, fill: "#FFFFFF" }).children("fin")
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
    view: ({ now, length }) =>
      now.frame >= 0 && now.frame < length ? countingTextures(h, () => draw(now)) : h.group(),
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
    const now = withLength(decodeNow(options.now), lengthOf(options.now))
    return TimeAt(h, { key: options.key ?? "at", props: { now }, view: () => countingTextures(h, () => draw(now)) })
  }
  const { frame } = options
  return TimeStretch(h, {
    key: options.key ?? windowKey("at", options),
    props: frame === undefined ? windowProps(options) : { ...windowProps(options), frame },
    view: ({ now }) => countingTextures(h, () => draw(now)),
  })
}

const ShutterOptions = Schema.Struct({
  open: Schema.optional(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  samples: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))),
})
const decodeShutter = Schema.decodeUnknownSync(ShutterOptions)

const Shutter = component({
  name: "Shutter",
  props: ShutterOptions,
  model: Schema.Null,
  message: Schema.Never,
  reads: { time: Time },
}).make({
  init: () => null,
  update: {},
  parts: ({ reads: { time }, props: { open = 0.5, samples = 8 } }) => ({ exposures: exposuresAt(time, open, samples) }),
})

const exposuresAt = (time: Now, open: number, samples: number): ReadonlyArray<Now> => {
  const { frame, fps, at } = time
  const length = lengthOf(time)
  if (open === 0 || samples === 1 || frame < 0 || frame >= length) return [time]
  const first = Math.max(0, frame - open / 2)
  const last = Math.min(length, frame + open / 2)
  return Array.from({ length: samples }, (_, index) => {
    const sample = first + ((last - first) * (index + 0.5)) / samples
    return withLength(
      { ...time, frame: sample, at: MomentValue.fromFlicksUnsafe(Rate.shift(at.flicks, sample - frame, fps)) },
      length,
    )
  })
}

/**
 * Motion blur in a view. Draws `draw` at evenly spaced moments during an exposure centered on the
 * current frame and averages their pictures in linear light, including transparency. The callback's
 * `now` and the `Video.Time` read by its children both describe the sample. Put the animation inside
 * `draw` so it follows that time, including any transform that should contribute to the blur.
 *
 * `open` is a share of a frame between 0 and 1, half by default. `samples` is an integer from 1 to 64,
 * 8 by default. Zero exposure or one sample draws once at the current time. The window stays within
 * the current stretch, so it doesn't take a sample from a neighboring shot at a cut. If the current
 * time is already outside the stretch, as in a transition's preroll, it draws once at that time.
 * The shutter uses the time of its nearest `Video.Time` owner. Each sample costs a drawing of the
 * wrapped view. Its samples are placed in one layer. Set `geometry` to place that layer or size it
 * for its contents, for example `{ width: "fill", height: "fill" }` to align children in the parent's
 * box. Give sibling shutters distinct `key`s.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * export const Spinner = Video.view({
 *   name: "Spinner",
 *   view: (h) =>
 *     Video.shutter(h, { open: 0.5, samples: 8 }, (now) =>
 *       h.group.geometry({ at: { x: 160, y: 90 } })
 *         .style({ transform: { origin: { x: 0, y: 0 }, rotation: now.frame * 32 } })
 *         .children(h.rect.geometry({ width: 76, height: 9 }).style({ fill: "#FF6443" })),
 *     ),
 * })
 * ```
 *
 * @category timing
 */
export const shutter = <Msg, R = never>(
  h: H<Msg>,
  {
    key,
    geometry,
    ...options
  }: typeof ShutterOptions.Encoded & {
    readonly key?: string | undefined
    readonly geometry?: Parameters<H<Msg>["layer"]["geometry"]>[0] | undefined
  },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed> =>
  Shutter(h, {
    ...(key === undefined ? {} : { key }),
    props: decodeShutter(options),
    view: ({ exposures }) =>
      h.layer
        .prop("composite", "average")
        .geometry(geometry ?? {})
        .overlap({ fit: "expand" })
        .children(
          exposures.map((now, index) =>
            at(h, { key: String(index), now }, (sample) => h.group.overlap({ fit: "expand" }).children(draw(sample))),
          ),
        ),
  })

/**
 * Draws at another size: a group `width` by `height`, which lays out what it holds in that size, as
 * the frame lays out its root, and gives it that size when it reads `Video.Size`, as `Video.at`
 * gives it another moment. Place it as any group, `.geometry({ at })` included; it clips nothing,
 * so `.style({ clip: "box" })` cuts what spills. Its size stays the one given here: a width or a
 * height given it after sizes the box around what it draws, which is still laid out, and reads
 * `Video.Size`, at this size. An `h.texture` does this for what it holds, at its own size.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * // A card laid out from the size it's drawn at.
 * const Card = Video.view({
 *   name: "Card",
 *   reads: { size: Video.Size },
 *   view: (h) =>
 *     h.group.overlap({ align: "center" }).children(h.label.style({ fontSize: h.reads.size.width / 12 }).children("hi")),
 * })
 *
 * // A split screen: each half lays the card out for 960×1080, not for the whole frame.
 * export const Split = Video.view({
 *   name: "Split",
 *   view: (h) =>
 *     h.group.row().children(
 *       Video.sized(h, { key: "left", width: 960, height: 1080 }, () => Card(h, {})),
 *       Video.sized(h, { key: "right", width: 960, height: 1080 }, () => Card(h, {})),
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
): Group<Msg, Exclude<R, Component.Shared<"SizeProvider">>> => {
  const { key, ...given } = size
  const named = key ?? `sized ${given.width}×${given.height}`
  // The group returned is what's placed, at `given` unless sized again after; what it holds is laid
  // out at `given`, the size `Video.Size` reads inside, whatever size the group is given after.
  return h.group
    .key(named)
    .geometry(given)
    .children(
      h.group
        .geometry(given)
        .overlap({ fit: "expand" })
        .children(
          SizeProvider(h, { key: named, props: { size: given }, view: () => countingTextures(h, () => draw(given)) }),
        ),
    )
}
