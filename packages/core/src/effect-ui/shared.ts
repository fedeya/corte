import * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import * as Schema from "effect/Schema"
import * as Clock from "../internal/clock.ts"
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
export { type Edge, frame, makeNow, Now, posterize, since, type Window, within } from "../internal/clock.ts"

// What every part of a frame's tree shares, as Effect UI shared state: the moment it's at, and the
// fonts it measures text with. Readers name the keys, `reads: { time: Video.Time }`; the owners
// behind them, named for the keys they adopt, are VideoUI's, `Video.during`'s and `Video.at`'s. The
// moment itself, and the arithmetic on it, is `internal/clock.ts`'s.

type Now = Clock.Now
const Now = Clock.Now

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

// A window's props, as they cross the runtime: the window read once, and for `Video.at`, how far
// into it to draw.
const Stretch = Schema.Struct({
  ...Clock.Read.fields,
  /** Seconds into the window to draw at; without it, the same instant as the stretch it's in. */
  age: Schema.optional(Schema.Finite),
})

/** A window of the moment above: its age counts from where it opens. */
const TimeStretch = component({
  name: "TimeProvider",
  props: Stretch,
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Time, schema: Now, value: ({ props, reads }) => Clock.inside(reads.parent, props, props.age) },
  reads: { parent: Time },
}).make({
  init: () => ({}),
  update: {},
  parts: (p) => ({
    now: Clock.inside(p.reads.parent, p.props, p.props.age),
    open: Clock.isOpen(Clock.place(p.reads.parent, p.props)),
  }),
})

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
 * Draws while a window is open, as Remotion's `<Sequence>` does: `draw` runs only on the frames the
 * window is open on, and gets the window's moment, whose `age` counts from where it opened and
 * whose `remaining` counts to where it closes. Components inside read that moment too.
 *
 * A window is said as `Video.Window` says, in the film's moments and in lengths of time, wherever
 * its shot is: a line passes as it is, `Video.during(h, line, …)`, and is drawn from the frame it
 * starts in.
 *
 * Its key, among the other windows of the view, is where it opens and how long it lasts; two that
 * open and last alike take a `key` each, beside the window's fields, as `Video.sized` and
 * `Video.shutter` take theirs. A range with a key of its own, as a shot found has, lends it, which
 * tells two shots' windows apart.
 *
 * Call the window's moment `now`, as the view's: inside, it's the window's, and `h.reads.time` is
 * still the view's.
 *
 * ```ts
 * import { Schema } from "effect"
 * import { Animation, Moment, Video } from "corte-video"
 *
 * // Parts of a view, drawn at the moment they're given.
 * const Words = (h: Video.H, text: string, opacity = 1) =>
 *   h.label.geometry({ align: "center" }).style({ fontSize: 96, fill: "#FFFFFF", opacity }).children(text)
 * const Title = (h: Video.H, now: Video.Now) =>
 *   Words(h, "corte", Animation.progress(now, { length: "0.5 seconds" }))
 * const EndCard = (h: Video.H, now: Video.Now) => Words(h, "fin", 1 - Animation.progress(now))
 *
 * // The title for the first two seconds, from its own start; the credits from then on; a flash for
 * // a tenth of a second from the hit; the line while it's said; an end card over the last two seconds.
 * export const Film = Video.view({
 *   name: "Film",
 *   props: Schema.Struct({ hit: Moment.Moment, line: Moment.Range }),
 *   view: (h) =>
 *     h.group(
 *       Video.during(h, { length: "2 seconds" }, (now) => Title(h, now)),
 *       Video.during(h, { start: "2 seconds" }, () => Words(h, "credits")),
 *       Video.during(h, { start: h.props.hit, length: "0.1 seconds" }, () => Words(h, "!")),
 *       Video.during(h, h.props.line, () => Words(h, "a line")),
 *       Video.during(h, { last: "2 seconds" }, (now) => EndCard(h, now)),
 *     ),
 * })
 * ```
 *
 * @category timing
 */
export function during<Msg, R = never>(
  h: H<Msg>,
  window: Clock.Window & { readonly key?: string },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed>
export function during<Msg, const W extends object, R = never>(
  h: H<Msg>,
  window: W & { readonly key?: string } & NoInfer<Clock.Checked<W, "key">>,
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed>
export function during<Msg, R = never>(
  h: H<Msg>,
  window: Clock.Written & { readonly key?: string },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed> {
  const read = Clock.read(window)
  return TimeStretch(h, {
    key: keyOf(window, "during", read),
    props: read,
    view: ({ now, open }) => (open ? countingTextures(h, () => draw(now)) : h.group()),
  })
}

// A window's key among its view's others: its own, or where it opens and how long it lasts.
const keyOf = (window: { readonly key?: unknown }, kind: string, read: Clock.Read) =>
  typeof window.key === "string" ? window.key : `${kind} ${Clock.keyOf(read)}`

/**
 * Draws at another moment, whatever the moment around it: windows and components inside count from
 * that moment, not from the one drawing them.
 *
 * - Another stretch of the same film: a window, as `Video.during` takes, drawn `age` seconds from
 *   where it opens, or at the same instant without one. `age` is a number, as `now.age` is, since
 *   it's computed from one: a replay of the shot's first two seconds, four seconds in, is
 *   `Video.at(h, { length: "2 seconds", age: now.age - 4 }, (replay) => Recap(h, replay))`, and of
 *   a line, `Video.at(h, { ...line, age }, …)`. At half speed, `age: (now.age - 4) / 2`: an age
 *   between two frames stretches its time.
 * - Something with a timeline of its own, such as a film inside the film, or another shot found with
 *   `Cut.find`: its whole `now`, from `Cut.time`, `Video.posterize` or `Video.makeNow`.
 *
 * ```ts
 * import { Animation, Video } from "corte-video"
 *
 * const Recap = (h: Video.H, now: Video.Now) =>
 *   h.label.style({ fontSize: 96, opacity: 1 - Animation.progress(now) }).children("earlier")
 *
 * // From four seconds in, the shot's first two seconds again, at half speed.
 * export const Shot = Video.view({
 *   name: "Shot",
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const now = h.reads.time
 *     return Video.during(h, { start: "4 seconds", length: "4 seconds" }, (replaying) =>
 *       Video.at(h, { length: "2 seconds", age: replaying.age / 2 }, (replay) => Recap(h, replay)),
 *     )
 *   },
 * })
 * ```
 *
 * @category timing
 */
export function at<Msg, R = never>(
  h: H<Msg>,
  options: { readonly key?: string; readonly now: Now },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed>>
export function at<Msg, R = never>(
  h: H<Msg>,
  options: Clock.Window & { readonly key?: string; readonly age?: number },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed>
export function at<Msg, const W extends object, R = never>(
  h: H<Msg>,
  options: W & { readonly key?: string; readonly age?: number } & NoInfer<Clock.Checked<W, "key" | "age">>,
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed>
export function at<Msg, R = never>(
  h: H<Msg>,
  options:
    | (Clock.Written & { readonly key?: string; readonly age?: number })
    | { readonly key?: string; readonly now: Now },
  draw: (now: Now) => Drawn<Msg, R>,
): View.Child<Msg, Exclude<R, Timed> | Timed> {
  if ("now" in options) {
    const now = Clock.checked(options.now, "Video.at")
    return TimeAt(h, { key: options.key ?? "at", props: { now }, view: () => countingTextures(h, () => draw(now)) })
  }
  const read = Clock.read(options)
  const { age } = options
  return TimeStretch(h, {
    key: keyOf(options, "at", read),
    props: age === undefined ? read : { ...read, age },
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

// The samples of an exposure centered on the frame, each a moment between two frames: counted in
// frames, as a shutter's opening is a share of one, and kept inside the stretch.
const exposuresAt = (time: Now, open: number, samples: number): ReadonlyArray<Now> => {
  const { fps, at } = time
  const frame = time.age * fps
  const left = time.remaining * fps
  if (open === 0 || samples === 1 || frame < 0 || left <= 0) return [time]
  const first = Math.max(0, frame - open / 2)
  const last = frame + Math.min(left, open / 2)
  return Array.from({ length: samples }, (_, index) => {
    const moved = first + ((last - first) * (index + 0.5)) / samples - frame
    return {
      age: time.age + moved / fps,
      remaining: time.remaining - moved / fps,
      fps,
      at: MomentValue.fromFlicksUnsafe(Rate.shift(at.flicks, moved, fps)),
    }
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
 *         .style({ transform: { origin: { x: 0, y: 0 }, rotation: now.age * 960 } })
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
