import * as Cause from "effect/Cause"
import * as Formatter from "effect/Formatter"
import * as Function from "effect/Function"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Easing from "./easing.ts"
import * as Clock from "./time/clock.ts"
import * as Blend from "./internal/blend.ts"
import { hash } from "./internal/hash.ts"
import * as Rate from "./time/rate.ts"
import * as Moment from "./moment.ts"

/**
 * A point of a track for `interpolate`: `[at, value]`, or `[at, value, easing]` to ease the way to
 * it with its own curve. `at` is a number, or, for a track read with the view's `now`,
 * `Animation.Point<Video.Edge>`: a moment of the film or a span of time into the stretch `now` is
 * of, as a window's ends are. `value` is a number, or a value of the schema a track is read `as`,
 * or, for `Animation.overlay`, some of a struct's fields: `Animation.Point<number, Animation.Pose<typeof Face.fields>>`.
 *
 * @category motion
 */
export type Point<At = number, Value = number> =
  | readonly [at: At, value: Value]
  | readonly [at: At, value: Value, easing: Easing.Easing]

/**
 * The schema of a track of `value`'s values for `interpolate`, as data: `[at, value]` first, then
 * each `[at, value]` or `[at, value, easing]` with an `Easing` value, in ascending order of `at`,
 * every `at` a finite number, as `Schema.Array(item)` is an array of `item`'s. Decode a track that
 * comes from outside the code, a file or a model's answer, with it, and the points it gives are
 * what `interpolate` takes. It fails on a track that's empty, out of order, or whose first point
 * carries an easing. `Animation.Track(Schema.Finite)` is a track of numbers. For keys that set
 * some of a struct's fields, for `Animation.overlay`, decode them with the struct's fields made
 * optional: `Animation.Track(Face.mapFields(Struct.map(Schema.optionalKey)))`.
 *
 * ```ts
 * import { Animation, Easing } from "corte-video"
 * import { Schema } from "effect"
 *
 * // A camera's zoom, its points in seconds.
 * const track = Schema.decodeUnknownSync(Animation.Track(Schema.Finite))([[0, 1], [0.4, 1.3, Easing.backOut], [0.4, 1.2]])
 * export const zoom = (seconds: number) => Animation.interpolate(seconds, track)
 *
 * // Mouth cues from a file, which drawing from when.
 * const Mouth = Schema.Literals(["rest", "open", "closed", "round"])
 * const cues = Schema.decodeUnknownSync(Animation.Track(Mouth))(JSON.parse('[[0, "open"], [0.34, "closed"]]'))
 * export const mouth = (seconds: number) => Animation.interpolate(seconds, cues, { as: Mouth })
 * ```
 *
 * @category motion
 */
export const Track = <S extends Schema.Top>(value: S) =>
  Schema.TupleWithRest(Schema.Tuple([Schema.Tuple([Schema.Finite, value])]), [
    Schema.Union([Schema.Tuple([Schema.Finite, value]), Schema.Tuple([Schema.Finite, value, Easing.Easing])]),
  ]).check(
    Schema.makeFilter(([first, ...rest]) => {
      let before = first[0]
      for (const [at] of rest) {
        if (at < before) return `A point at ${at} can't come after the one at ${before}`
        before = at
      }
      return true
    }),
  )

/**
 * A track for `interpolate`, written apart from where it's read: at least a point, the first
 * without an easing. Of numbers, as `Track(Schema.Finite)` decodes one, or, for a track read with
 * the view's `now`, `Animation.Track<Video.Edge>`: a camera move a film keeps as a constant. Its
 * values are numbers unless it says, `Animation.Track<number, typeof Scene.Color.Type>`.
 *
 * ```ts
 * import { Animation, Easing, Video } from "corte-video"
 *
 * const zoom: Animation.Track<Video.Edge> = [
 *   ["0 seconds", 1],
 *   ["2 seconds", 1.4, Easing.easeInOut],
 * ]
 * export const zoomAt = (now: Video.Now) => Animation.interpolate(now, zoom)
 * ```
 *
 * @category motion
 */
export type Track<At = number, Value = number> = readonly [readonly [at: At, value: Value], ...Array<Point<At, Value>>]

// A track written out whose first point carries an easing, or one that may be empty, as the
// array's own `.map` gives, lacks a property named for the fix; one built from data is checked
// where it's read.
type FirstPlain<Track> = Track extends readonly [infer First, ...ReadonlyArray<unknown>]
  ? First extends readonly [unknown, unknown, unknown]
    ? Clock.Fix<"an easing eases the way to its point: the first point takes none, put it on the next">
    : unknown
  : unknown
type HasPoint<Track> = Track extends readonly [unknown, ...ReadonlyArray<unknown>]
  ? unknown
  : Clock.Fix<"a track has a point: map a non-empty array with Effect's Array.map, or check Array.isReadonlyArrayNonEmpty first">

interface Options {
  /** Linear unless given. */
  readonly easing?: Easing.Easing
}

const mistake = (message: string) => new Cause.IllegalArgumentError(message)

// Where each point of a track falls on a line, in order, as `place` puts it given where the one
// before fell. Every point is placed, so a mistake anywhere in the track throws.
const placed = <At>(ats: ReadonlyArray<At>, place: (at: At, before: number) => number): ReadonlyArray<number> => {
  let before = Number.NEGATIVE_INFINITY
  return ats.map((at) => (before = place(at, before)))
}

// The value at `t` along points placed on a line, in order: between two it eases with the second's
// easing and goes there as `blend` says; before the first and after the last it holds them; and of
// two at one place the second holds from there on. `kept` stops an easing that overshoots at the key.
const along = <A>(
  t: number,
  points: ReadonlyArray<{ readonly at: number; readonly value: A; readonly easing: Easing.Easing | undefined }>,
  blend: Blend.Blend<A>,
  easing: Easing.Easing,
  kept = false,
): A => {
  const [first, ...rest] = points
  if (first === undefined) throw mistake("Animation.interpolate takes a track with a point")
  if (t < first.at) return first.value
  let from = first
  for (const to of rest) {
    if (t < to.at) {
      if (t <= from.at) return from.value
      const share = Easing.evaluate(to.easing ?? easing, (t - from.at) / (to.at - from.at))
      return blend(from.value, to.value, kept ? Math.min(1, Math.max(0, share)) : share)
    }
    from = to
  }
  return from.value
}

const lerp: Blend.Blend<number> = (from, to, share) => from + (to - from) * share

// The track's own mistakes, the same for a track of numbers and one of a schema's values.
const checkTrack = (track: ReadonlyArray<readonly [unknown, unknown, Easing.Easing?]>, what: string) => {
  const [first] = track
  if (first === undefined) {
    throw mistake(
      `${what} takes a track with a point: map a non-empty array with Effect's Array.map, or check Array.isReadonlyArrayNonEmpty first`,
    )
  }
  if (first[2] !== undefined) {
    throw mistake(`${what}'s first point takes no easing: an easing eases the way to its point, so put it on the next`)
  }
}

// Where the points at numbers fall, refusing one before the point ahead of it.
const atNumbers = (ats: ReadonlyArray<unknown>, what: string): ReadonlyArray<number> =>
  placed(ats, (at, before) => {
    if (typeof at !== "number") {
      throw mistake(
        `${what} over a number takes points at numbers: for points at the film's marks or spans in words, pass the view's \`now\``,
      )
    }
    if (at < before) throw mistake(`A point at ${at} can't come after the one at ${before}`)
    return at
  })

// Where the points at the film's marks fall, as how long ago the film reached each, so the track is
// read at 0. A point that falls before the one written ahead of it is a step where that one is.
const atEdges = (now: Clock.Now, ats: ReadonlyArray<unknown>, what: string): ReadonlyArray<number> => {
  if (!Clock.isClock(now)) {
    throw mistake(
      Moment.isMoment(now)
        ? `${what} takes the view's \`now\`, not its moment \`now.at\``
        : `${what} takes the view's \`now\`, with points at the film's marks, or a number, with points at numbers`,
    )
  }
  return placed(ats, (at, before) => {
    if (!isEdge(at)) {
      throw mistake(
        `${what} over the view's \`now\` takes points at the film's marks or at spans in words, such as "0.4 seconds", not at the bare number ${String(at)}: for points in seconds, pass now.age`,
      )
    }
    return Math.max(before, -Clock.place(now, Clock.read({ start: at })).opened)
  })
}
const isEdge = (at: unknown): at is Clock.Edge => Moment.isMoment(at) || typeof at === "string"

const readEasing = (options: Options | undefined, what: string): Easing.Easing => {
  if (options !== undefined && isEasing(options)) throw mistake(`${what} takes its easing in an option: { easing }`)
  return options?.easing ?? Easing.linear
}
const isEasing = Schema.is(Easing.Easing)

/**
 * The value along a track of points, each `[at, value]` or `[at, value, easing]`. Between two
 * points it eases with the second point's easing, or with `easing`, linear unless given; before
 * the first and after the last it holds their values. An easing eases the way to its point, so the
 * first point takes none, and a track has a point: Effect's `Array.map` keeps a non-empty array
 * non-empty, where the array's own `.map` forgets it. Its first argument says along what.
 *
 * Given the view's `now`, the points are at the film's marks, in the order the film reaches them:
 * `Animation.progress` over a window is its case of two points, and it counts the same way, each
 * mark read as the frame it falls in, so the value of a point is seen on the frame that point's
 * sound is heard in. A point's span counts from the start of the stretch `now` is of: the shot's,
 * or a window's inside `Video.during`. When its points fall is the film's to say, so their order
 * never throws: a point that a revision moved before the one written ahead of it is a step where
 * that one is, as a window whose end comes before its start jumps. Two points in one frame are a
 * step.
 *
 * Given a number, the points are at numbers, in ascending order: an angle against a level, a
 * color against a count, a camera's keyframes decoded from a file with `Animation.Track(Schema.Finite)`. Two
 * points at one `at` are a step: the value jumps there. Written out, a point before the one ahead
 * of it is a mistake in the code, and throws an `IllegalArgumentError` that names them; as data,
 * `Track` fails on it instead. Seconds since a mark are a number too, so a move that starts at a
 * mark, its points in seconds, is `Animation.interpolate(Video.since(now, mark), …)`, as one from
 * the stretch's start is `Animation.interpolate(now.age, [[0, 1], [2, 1.4]])`, the same as
 * `Animation.interpolate(now, [["0 seconds", 1], ["2 seconds", 1.4]])`. Nothing checks that a
 * number's points aren't frames, which is why a length of the film has the form above.
 *
 * With `{ as: schema }` it reads a track of the schema's values, the same way: a color, a point,
 * which drawing. What a value does between keys comes from its schema, as `Animation.toInterpolator`
 * says: a number eases, and so do a whole number, rounded, and a `Scene.Color`, through OKLab; a
 * literal, a boolean and a string are choices that change at their key and hold until the next; and
 * a struct, a tuple or a record by name of those goes field by field. That is what animates: any
 * other schema, a bigint, a date, an optional field, a value that may be null, throws an
 * `IllegalArgumentError` that says where, unless `Animation.overrideToInterpolator` gives it its own
 * way. Where an easing runs past a key to a value the schema doesn't take, the value stops at the
 * key. A key that sets a value the schema doesn't take throws an `IllegalArgumentError` that says
 * which.
 *
 * A track of some of a struct's fields laid over a pose, a character's blink over its idle, is
 * `Animation.overlay`'s. A control that poses others, a head's turn that moves its jaw and swaps
 * its eye, is a track of a smaller struct's whole values, read at the control and spread over the
 * pose: it holds its ends.
 *
 * ```ts
 * import { Schema } from "effect"
 * import { Animation, Scene } from "corte-video"
 *
 * const Turn = Schema.Struct({ jaw: Scene.Translation, farEye: Schema.Literals(["full", "threeQuarter", "none"]) })
 * const Face = Schema.Struct({ ...Turn.fields, yaw: Schema.Finite })
 * type Face = typeof Face.Type
 *
 * // The turn, keyed at the head's yaw: the jaw goes, and the far eye is swapped at its keys.
 * export const turn = (face: Face): Face => ({
 *   ...face,
 *   ...Animation.interpolate(
 *     face.yaw,
 *     [
 *       [-1, { jaw: { x: -40, y: 6 }, farEye: "none" }],
 *       [-0.5, { jaw: { x: -22, y: 3 }, farEye: "threeQuarter" }],
 *       [0, { jaw: { x: 0, y: 0 }, farEye: "full" }],
 *     ],
 *     { as: Turn },
 *   ),
 * })
 * ```
 *
 * ```ts
 * import { Array } from "effect"
 * import { Animation, Easing, Video } from "corte-video"
 * import type { Moment } from "corte-video"
 *
 * interface Word extends Moment.Range {
 *   readonly x: number
 * }
 *
 * // A ball that is over each word of a line as it's sung: the option eases every hop.
 * export const ball = (now: Video.Now, words: Array.NonEmptyReadonlyArray<Word>) =>
 *   Animation.interpolate(
 *     now,
 *     Array.map(words, (word): Animation.Point<Video.Edge> => [word.start, word.x]),
 *     { easing: Easing.easeInOut },
 *   )
 *
 * // A zoom in three moves: held, in to the drop, back out by the landing.
 * export const zoom = (now: Video.Now, drop: Moment.Moment, land: Moment.Moment) =>
 *   Animation.interpolate(now, [["0 seconds", 1], [drop, 1.2, Easing.easeIn], [land, 1]])
 *
 * // Anticipation from a mark: a small counter-move, then the jump. Its points are seconds.
 * export const lift = (now: Video.Now, mark: Moment.Moment) =>
 *   Animation.interpolate(Video.since(now, mark), [[0, 0], [0.1, -0.08, Easing.easeOut], [0.5, 1, Easing.backOut]])
 *
 * // A needle against a level in dB.
 * export const needle = (db: number) => Animation.interpolate(db, [[-60, 8], [-6, 540]])
 * ```
 *
 * @also tween, lerp
 * @category motion
 */
export function interpolate<
  T extends number | Clock.Now,
  const Points extends ReadonlyArray<Point<At<T>, NoInfer<S["Type"]>>>,
  S extends Schema.Top = Schema.Finite,
>(
  along: T,
  track: Points & NoInfer<HasPoint<Points> & FirstPlain<Points>>,
  options?: Options & { readonly as?: S },
): S["Type"]
export function interpolate<S extends Schema.Top>(
  first: number | Clock.Now,
  track: ReadonlyArray<readonly [number | Clock.Edge, unknown, Easing.Easing?]>,
  options?: Options & { readonly as?: S },
): number | S["Type"] {
  const what = "Animation.interpolate"
  const easing = readEasing(options, what)
  checkTrack(track, what)
  const { t, places } = reading(first, track, what)
  const schema = options?.as
  if (schema === undefined) {
    return along(
      t,
      track.flatMap(([, value, eased], index) =>
        typeof value === "number" ? [{ at: places[index] ?? 0, value, easing: eased }] : [],
      ),
      lerp,
      easing,
    )
  }
  const blend = Blend.of(schema.ast, what)
  const takes = valid(what, "its value", schema, track)
  const value = kept(
    t,
    track.map(([, key, eased], index) => ({ at: places[index] ?? 0, value: takes(key, index), easing: eased })),
    schema,
    blend,
    easing,
  )
  if (Schema.is(Schema.toType(schema))(value)) return value
  throw mistake(`${what}: at ${t} the track gives ${Formatter.format(value)}, which isn't a value its schema takes`)
}

// What `at` a track read with `along` keys at: numbers for a number, the film's marks for `now`.
type At<T> = T extends number ? number : Clock.Edge
// A length along it: a number for a number, a span in words, such as "0.2 seconds", for `now`.
type Length<T> = T extends number ? number : Moment.PictureSpan

// Where a track is read: `t`, and where its keys fall, on numbers, or around the view's `now`, in
// flicks; and where a point or a length of it falls, the same way.
const reading = (
  first: number | Clock.Now,
  track: ReadonlyArray<readonly [number | Clock.Edge, unknown, Easing.Easing?]>,
  what: string,
) => {
  const ats = track.map(([at]) => at)
  if (typeof first === "number") {
    return {
      t: first,
      places: atNumbers(ats, what),
      place: (at: number | Clock.Edge, name: string): number => {
        if (typeof at !== "number") throw mistake(`${what}'s ${name} over a number is a number`)
        return at
      },
      length: (length: number | Moment.PictureSpan, name: string): number => {
        if (typeof length !== "number") throw mistake(`${what}'s ${name} over a number is a number`)
        return length
      },
    }
  }
  return {
    t: 0,
    places: atEdges(first, ats, what),
    place: (at: number | Clock.Edge, name: string): number => {
      if (typeof at === "number") {
        throw mistake(`${what}'s ${name} over the view's \`now\` is a mark of the film or a span in words`)
      }
      return -Clock.place(first, Clock.read({ start: at })).opened
    },
    length: (length: number | Moment.PictureSpan, name: string): number => {
      if (typeof length === "number") {
        throw mistake(`${what}'s ${name} over the view's \`now\` is a span in words, such as "0.2 seconds"`)
      }
      // Where the keys fall is counted in flicks, so a length is too.
      const sample = Clock.window({ length })(first)
      return (sample.age + sample.remaining) * Moment.flicksPerSecond
    },
  }
}

// A key's value, refused where its schema doesn't take it.
const valid = (
  what: string,
  name: PropertyKey,
  field: Schema.Constraint,
  track: ReadonlyArray<readonly [number | Clock.Edge, unknown, Easing.Easing?]>,
) => {
  const takes = Schema.is(Schema.toType(field))
  return (value: unknown, index: number) => {
    if (!takes(value)) {
      throw mistake(
        `${what}: the key at ${String(track[index]?.[0])} sets ${String(name)} to ${Formatter.format(value)}, which isn't a value it takes`,
      )
    }
    return value
  }
}

// One value along its points, kept to what its schema takes: where an easing runs past the keys
// beyond it, it stops at the key.
const kept = (
  t: number,
  points: ReadonlyArray<{ readonly at: number; readonly value: unknown; readonly easing: Easing.Easing | undefined }>,
  field: Schema.Constraint,
  blend: Blend.Blend<unknown>,
  easing: Easing.Easing,
) => {
  const value = along(t, points, blend, easing)
  return Schema.is(Schema.toType(field))(value) ? value : along(t, points, blend, easing, true)
}

const isStruct = (schema: Schema.Top): schema is Schema.Top & { readonly fields: Schema.Struct.Fields } =>
  Predicate.hasProperty(schema, "fields") && Predicate.isObject(schema.fields) && schema.ast._tag === "Objects"

/**
 * What a key of `Animation.overlay` sets: some of a struct's fields, each to a value it takes.
 *
 * @category motion
 */
export type Pose<F extends Schema.Struct.Fields> = {
  readonly [Name in keyof Schema.Struct<F>["Type"]]?: Schema.Struct<F>["Type"][Name]
}

/**
 * How `Animation.overlay` lays its keys over the pose under it, along a number or the view's `now`:
 * `as` the struct whose fields they set; `fadeIn`, how long before a field's first key it comes in
 * from the pose under it, at its first key if not given; `fadeOut`, how long after a field's last
 * key it gives the pose back, held after it if not given; `end`, where it gives every field back,
 * keys after it or not, as a take that's cut short; `weight`, how much of it shows, from 0 to 1;
 * and `easing` between keys, linear unless given. Over the view's `now`, lengths are spans in
 * words and `end` is a mark of the film.
 *
 * @category motion
 */
export interface OverlayOptions<S extends Schema.Top, T> {
  readonly as: S
  readonly fadeIn?: Length<T>
  readonly fadeOut?: Length<T>
  readonly end?: At<T>
  readonly weight?: number
  readonly easing?: Easing.Easing
}

/**
 * The pose `Animation.overlay` gives over `Under`: every field `Under` has, and those the overlay
 * can set as `Values` has them, so a field it laid over is any value its schema takes.
 *
 * @category motion
 */
export type Laid<Under, Values> = Omit<Under, keyof Values> & Values

// A key that sets something that isn't one of the struct's fields lacks a property named for the fix.
type Set<Points> =
  Points extends ReadonlyArray<infer P>
    ? P extends readonly [unknown, infer V, ...Array<unknown>]
      ? keyof V
      : never
    : never
type Strays<Points, F extends Schema.Struct.Fields> = [Exclude<Set<Points>, keyof F>] extends [never]
  ? unknown
  : Clock.Fix<`a key sets only the struct's fields: ${Exclude<Set<Points>, keyof F> & string} isn't one`>

// How far through a fade, eased in and out.
const faded = (share: number) => Easing.evaluate(Easing.easeInOut, Math.min(1, Math.max(0, share)))

/**
 * Lays keys of some of a struct's fields over the pose under it and gives the whole pose: a blink
 * over an idle, a glance over the blink, mouths over a line. A character is a view whose props are
 * its controls, a struct, and a performance is overlays of it, one over the other, in the order
 * `pipe` stacks them: `pipe(rest, overlay(…), overlay(…))`, or `overlay(rest, t, keys, options)`
 * for one. The pose it gives is the one it was given, whatever else that has, with the fields its
 * keys set laid over it, so one blink written for `{ lid }` closes any face's lids.
 *
 * Each field goes along the keys that set it, as `interpolate` reads them, and is in from its first
 * key to its last: before its first key the pose under it shows, or it comes in over `fadeIn`; after
 * its last key it holds, or gives the pose back over `fadeOut`. `end` gives every field back there,
 * keys after it or not. `weight` is how much of the overlay shows, times its fades. A number, a
 * color and the rest of what eases go part of the way; a choice, such as which eye drawing, is the
 * overlay's from halfway in, as `toInterpolator` mixes it, while between its keys it changes at its
 * key. Fades ease in and out. Where an easing runs past a key to a value the field doesn't take, it
 * stops at the key.
 *
 * A key that sets a value its field doesn't take, a field the struct doesn't have, an empty track,
 * an easing on the first key, keys at numbers out of order, a weight outside 0 to 1 and a fade below
 * 0 are mistakes in the code, and throw an `IllegalArgumentError` that says which.
 *
 * ```ts
 * import { pipe, Schema } from "effect"
 * import { Animation, Easing, Scene, Video } from "corte-video"
 * import type { Moment } from "corte-video"
 *
 * const Face = Schema.Struct({ yaw: Schema.Finite, lid: Schema.Finite, cheek: Scene.Color })
 * type Face = typeof Face.Type
 * const rest: Face = { yaw: 0, lid: 0.1, cheek: "#E8B0A0" }
 *
 * // A blink, shut at its mark, written for any pose with lids.
 * const Lids = Schema.Struct({ lid: Schema.Finite })
 * const blink = (t: number) => Animation.overlay(t, [[0, { lid: 1 }]], { as: Lids, fadeIn: 0.05, fadeOut: 0.1 })
 *
 * // An idle that blinks every four seconds, and a startled glance from a mark over it.
 * export const face = (now: Video.Now, alarm: Moment.Moment): Face =>
 *   pipe(
 *     rest,
 *     blink((now.age % 4) - 3.5),
 *     blink(Video.since(now, alarm) - 0.15),
 *     Animation.overlay(Video.since(now, alarm), [[0.9, { yaw: -0.6, cheek: "#E85050" }]], {
 *       as: Face,
 *       fadeIn: 0.6,
 *       easing: Easing.easeInOut,
 *     }),
 *   )
 * ```
 *
 * @also pose blending
 * @category motion
 */
export const overlay: {
  <
    T extends number | Clock.Now,
    F extends Schema.Struct.Fields,
    const Points extends ReadonlyArray<Point<At<T>, Pose<NoInfer<F>>>>,
  >(
    along: T,
    keys: Points & NoInfer<HasPoint<Points> & FirstPlain<Points> & Strays<Points, F>>,
    options: OverlayOptions<Schema.Struct<F>, T>,
  ): <A extends Schema.Struct<F>["Type"]>(under: A) => Laid<A, Schema.Struct<F>["Type"]>
  <
    A extends Schema.Struct<F>["Type"],
    T extends number | Clock.Now,
    F extends Schema.Struct.Fields,
    const Points extends ReadonlyArray<Point<At<T>, Pose<NoInfer<F>>>>,
  >(
    under: A,
    along: T,
    keys: Points & NoInfer<HasPoint<Points> & FirstPlain<Points> & Strays<Points, F>>,
    options: OverlayOptions<Schema.Struct<F>, T>,
  ): Laid<A, Schema.Struct<F>["Type"]>
} = Function.dual(
  4,
  <A extends Schema.Struct<F>["Type"], F extends Schema.Struct.Fields>(
    under: A,
    first: number | Clock.Now,
    keys: ReadonlyArray<readonly [number | Clock.Edge, object, Easing.Easing?]>,
    options: OverlayOptions<Schema.Struct<F>, number | Clock.Now>,
  ): Laid<A, Schema.Struct<F>["Type"]> => {
    const what = "Animation.overlay"
    const easing = readEasing(options, what)
    checkTrack(keys, what)
    const schema = options.as
    if (!isStruct(schema)) throw mistake(`${what} takes { as } a struct, whose fields its keys set`)
    // A struct that doesn't animate is refused on every frame, whether its overlay shows or not.
    Blend.of(schema.ast, what)
    const { t, places, place, length } = reading(first, keys, what)
    const weight = options.weight ?? 1
    if (!(weight >= 0 && weight <= 1)) throw mistake(`${what}'s weight is from 0 to 1, not ${weight}`)
    const fade = (given: number | Moment.PictureSpan | undefined, name: string) => {
      const seconds = given === undefined ? undefined : length(given, name)
      if (seconds !== undefined && !(seconds >= 0)) throw mistake(`${what}'s ${name} is at least 0, not ${seconds}`)
      return seconds
    }
    const fadeIn = fade(options.fadeIn, "fadeIn") ?? 0
    const fadeOut = fade(options.fadeOut, "fadeOut")
    const end = options.end === undefined ? undefined : place(options.end, "end")
    const names = [
      ...new Set(keys.flatMap(([, pose]) => [...Object.keys(pose), ...Object.getOwnPropertySymbols(pose)])),
    ]
    const laid = names.flatMap((name) => {
      const field = Object.hasOwn(schema.fields, name) ? schema.fields[name] : undefined
      if (field === undefined) {
        throw mistake(
          `${what}: "${String(name)}" isn't one of the struct's fields, which are ${Object.keys(schema.fields).join(", ")}`,
        )
      }
      const takes = valid(what, name, field, keys)
      const points = keys.flatMap(([, pose, eased], index) =>
        Object.hasOwn(pose, name) && Predicate.hasProperty(pose, name)
          ? [{ at: places[index] ?? 0, value: takes(pose[name], index), easing: eased }]
          : [],
      )
      // A field the pose under it leaves out stays out where the overlay doesn't show.
      const has = Object.hasOwn(under, name)
      // A field the pose computes, a getter's, is read as the pose gives it.
      const owned = Object.getOwnPropertyDescriptor(under, name)
      const below: unknown = owned === undefined ? undefined : "value" in owned ? owned.value : owned.get?.call(under)
      const start = points[0]?.at ?? 0
      const last = points.at(-1)?.at ?? start
      // At `end` the overlay stops where it is and goes out from there: nothing after it comes in.
      const at = end === undefined ? t : Math.min(t, end)
      // How much of it shows: in from its first key, out after its last or at the end.
      const comes = fadeIn > 0 ? faded((at - start + fadeIn) / fadeIn) : at < start ? 0 : 1
      const release = end ?? (fadeOut === undefined ? undefined : last)
      const goes =
        release === undefined
          ? 1
          : fadeOut !== undefined && fadeOut > 0
            ? 1 - faded((t - release) / fadeOut)
            : (end === undefined ? t <= release : t < release)
              ? 1
              : 0
      const shown = weight * comes * goes
      if (shown <= 0) return has ? [[name, below] as const] : []
      const own = kept(at, points, field, Blend.of(field.ast, what), easing)
      if (!Schema.is(Schema.toType(field))(own)) {
        throw mistake(
          `${what}: at ${t}, its keys give ${String(name)} ${Formatter.format(own)}, which isn't a value it takes`,
        )
      }
      if (shown >= 1) return [[name, own] as const]
      if (!has) return shown >= 0.5 ? [[name, own] as const] : []
      const mixed = Blend.mixOf(field.ast, what)(below, own, shown)
      if (!Schema.is(Schema.toType(field))(mixed)) {
        throw mistake(
          `${what}: at ${t}, ${String(name)} mixed ${shown} of the way from ${Formatter.format(below)} to ${Formatter.format(own)} is ${Formatter.format(mixed)}, which isn't a value it takes`,
        )
      }
      return [[name, mixed] as const]
    })
    const pose = { ...under, ...Object.fromEntries(laid) }
    if (!Schema.is(Schema.toType(schema))(pose)) {
      throw mistake(`${what}: at ${t} the pose it gives isn't one its struct takes: ${Formatter.format(pose)}`)
    }
    return { ...under, ...Object.fromEntries(laid) }
  },
)

/**
 * How a value goes from one key to the next: `share` is how far, eased, and may run past 0 or 1
 * on an easing that overshoots.
 *
 * @category motion
 */
export type Interpolator<A> = (from: A, to: A, share: number) => A

/**
 * How a schema's values go from one key to the next, as `interpolate` reads them `{ as }` it: two
 * faces mixed by a weight, two colors at a share of the way. A number eases, and so do a whole
 * number, rounded, and a `Scene.Color`, through OKLab; a literal, a boolean and a string are
 * choices, the first's below halfway and the second's from it (along a track a choice changes at
 * its key instead); and a struct, a tuple or a record by name of those goes field by field. A
 * value its schema doesn't take, where an easing ran past 0 or 1, stops at that end. Any other
 * schema throws an `IllegalArgumentError` that says where, unless
 * `Animation.overrideToInterpolator` gives it its own way.
 *
 * ```ts
 * import { Animation, Scene } from "corte-video"
 *
 * const mix = Animation.toInterpolator(Scene.Color)
 * // A violet, halfway from red to blue in OKLab.
 * export const violet = mix("#FF0000", "#0000FF", 0.5)
 * ```
 *
 * @category motion
 */
export const toInterpolator = <S extends Schema.Top>(schema: S): Interpolator<S["Type"]> => {
  const blend = Blend.mixOf(schema.ast, "Animation.toInterpolator")
  const takes = Schema.is(Schema.toType(schema))
  return (from, to, share) => {
    // At either end it's that value, as a track at a key is the key's.
    if (share === 0) return from
    if (share === 1) return to
    const value = blend(from, to, share)
    if (takes(value)) return value
    const kept = blend(from, to, Math.min(1, Math.max(0, share)))
    if (takes(kept)) return kept
    throw mistake(`Animation.toInterpolator: ${Formatter.format(kept)} isn't a value its schema takes`)
  }
}

/**
 * Gives a schema its own way between two keys of a track read `{ as }` it, as
 * `Schema.overrideToEquivalence` gives it its own equality: a zoom that doubles at each step goes
 * geometrically, an angle takes the short way round. It holds wherever the schema is used, a field
 * of a struct included, and a check added after it keeps it.
 *
 * ```ts
 * import { Schema } from "effect"
 * import { Animation } from "corte-video"
 *
 * const Zoom = Schema.Finite.pipe(
 *   Animation.overrideToInterpolator(() => (from: number, to: number, share: number) => from * (to / from) ** share),
 * )
 *
 * // Halfway from 1 to 4, the zoom is 2: each step doubles it.
 * export const zoom = (t: number) => Animation.interpolate(t, [[0, 1], [1, 4]], { as: Zoom })
 * ```
 *
 * @category motion
 */
export const overrideToInterpolator =
  <S extends Schema.Top>(toInterpolator: () => Interpolator<S["Type"]>) =>
  (self: S): S["Rebuild"] => {
    const takes = Schema.is(Schema.toType(self))
    return self.annotate({ [Blend.key]: () => Blend.given(takes, toInterpolator()) })
  }

/**
 * How far along, from 0 to 1, clamped, through `easing`, linear unless given. Its first argument
 * says along what.
 *
 * Given the view's `now`, how far the film is through a window, from 0 where it opens to 1 where
 * it closes, counted as `Video.Window` says: 0 up to the frame its start falls in, 1 from the
 * frame its end falls in, so what arrives on a mark arrives on the frame that mark's sound is
 * heard in. A window with no length jumps: 0 before its start's frame, 1 from it. Without a
 * window, through the stretch the view is in; eased, that's the window `{}`. It's the way to say
 * how far through a length of the film: an entrance, an exit, a move between two marks. What runs
 * past its end and comes back is its `easing`: `Easing.backOut`, or a curve of the film's own.
 *
 * Given a number, how far it is from `from` to `to`: a level, an angle, a count of beats. Where
 * `to` isn't past `from` it jumps at `to`. The two don't mix: the film's time takes a window, a
 * number takes numbers.
 *
 * ```ts
 * import { Animation, Easing, Video } from "corte-video"
 * import type { Moment } from "corte-video"
 *
 * export const moves = (now: Video.Now, drop: Moment.Moment, land: Moment.Moment, line: Moment.Range) => ({
 *   // Into the shot, and out of it.
 *   enter: Animation.progress(now, { length: "0.8 seconds" }, { easing: Easing.easeOut }),
 *   leave: 1 - Animation.progress(now, { last: "0.4 seconds" }),
 *   // Between two marks, from a mark for a while, and up to a mark.
 *   fall: Animation.progress(now, { start: drop, end: land }, { easing: Easing.easeIn }),
 *   slam: 2 - Animation.progress(now, { start: land, length: "0.35 seconds" }, { easing: Easing.backOut }),
 *   lead: Animation.progress(now, { end: line.start, length: "0.3 seconds" }),
 *   // Through a line, and through the shot.
 *   read: Animation.progress(now, line),
 *   whole: Animation.progress(now),
 * })
 *
 * // How full a meter is, from a level between -60 and 0 dB, and a pop a beat long.
 * export const full = (level: number) => Animation.progress(level, { from: -60, to: 0 }, { easing: Easing.easeOut })
 * export const pop = (beats: number) => Animation.progress(beats, { from: 0, to: 1 }, { easing: Easing.backOut })
 * ```
 *
 * @also map range, normalized time
 * @category motion
 */
export function progress(t: number, span: Between, options?: Options): number
export function progress(now: Clock.Now): number
export function progress(now: Clock.Now, window: Clock.Window, options?: Options): number
export function progress<const W extends object>(
  now: Clock.Now,
  window: W & NoInfer<Clock.Checked<W>>,
  options?: Options,
): number
export function progress(first: number | Clock.Now, second?: Between | Clock.Written, options?: Options): number {
  const easing = readEasing(options, "Animation.progress")
  if (typeof first === "number") {
    if (
      typeof second !== "object" ||
      second === null ||
      !("from" in second) ||
      typeof second.from !== "number" ||
      typeof second.to !== "number"
    ) {
      throw mistake(
        "Animation.progress over a number takes { from, to } as numbers: for a length of the film in words, pass the view's `now` and a window",
      )
    }
    if ("easing" in second) {
      throw mistake(
        "Animation.progress takes its easing after the span: Animation.progress(t, { from, to }, { easing })",
      )
    }
    return Easing.evaluate(easing, between(first, second))
  }
  if (!Clock.isClock(first)) {
    throw mistake(
      Moment.isMoment(first)
        ? "Animation.progress takes the view's `now`, not its moment `now.at`"
        : "Animation.progress takes the view's `now` and a window, or a number and { from, to }: it has no data-last form",
    )
  }
  if (second === undefined) return Easing.evaluate(easing, Clock.throughStretch(first))
  if (typeof second === "object" && second !== null && ("from" in second || "to" in second)) {
    throw mistake(
      'Animation.progress over the view\'s `now` takes a window, such as { start: mark, length: "0.4 seconds" }: `from` and `to` are for a number',
    )
  }
  return Easing.evaluate(easing, Clock.through(Clock.place(first, Clock.read(second))))
}

/** Two numbers to say how far between: `from`, where it's 0, and `to`, where it's 1. */
interface Between {
  readonly from: number
  readonly to: number
}

// How far `t` is from `from` to `to`, unclamped: where `to` isn't past `from` it jumps at `to`.
const between = (t: number, { from, to }: Between): number => {
  if (to <= from) return t < to ? 0 : 1
  const length = to - from
  // Halve finite endpoints when their difference exceeds the range of a number.
  return length === Infinity && Number.isFinite(from) && Number.isFinite(to)
    ? (t / 2 - from / 2) / (to / 2 - from / 2)
    : (t - from) / length
}

/**
 * A number in [0, 1) that is the same for the same seed and keys, on every render: the x of star
 * 7 is `random(seed, 7, 0)`, its y `random(seed, 7, 1)`. Frames are drawn in any order, so
 * randomness here is a function of what it's for, not the next number from a stream.
 *
 * @also seeded rng
 * @category randomness
 */
export const random = (seed: number, ...keys: ReadonlyArray<number>): number => hash(seed, keys) / 2 ** 32

/**
 * Smooth noise in [-1, 1) along `t`, the same for the same seed: a wiggle, a drift, a shake.
 * It passes through a random value at every whole `t` and eases between them, so
 * `noise(frame / 10, seed)` changes its mind about every ten frames. Add a few at different
 * speeds for something rougher.
 *
 * @also camera shake, jitter
 * @category randomness
 */
export const noise = (t: number, seed = 0): number => {
  const cell = Math.floor(t)
  const into = t - cell
  const eased = into * into * into * (into * (into * 6 - 15) + 10)
  const from = random(seed, cell) * 2 - 1
  return from + (random(seed, cell + 1) * 2 - 1 - from) * eased
}

/**
 * One live occurrence. `id` counts from zero at the start of emission, keeping its value as
 * earlier occurrences die. `born` reads the view's clock at birth, for sampling a moving source.
 * `life` counts from that birth to death. Its `at` is the current film moment.
 *
 * @category models
 */
export const Emission = Schema.Struct({ id: Schema.Natural, born: Clock.Now, life: Clock.Now })
export type Emission = typeof Emission.Type

/**
 * A burst at one edge or a steady stream through a window. A variable lifetime gives its
 * longest possible span so a late frame can skip every birth too old to be alive.
 *
 * @category models
 */
export type EmissionOptions = (
  | { readonly at: Clock.Edge; readonly count: number; readonly during?: never; readonly perSecond?: never }
  | { readonly during: Clock.Window; readonly perSecond: number; readonly at?: never; readonly count?: never }
) & {
  readonly lifetime:
    | Moment.PictureSpan
    | {
        readonly max: Moment.PictureSpan
        readonly duration: (birth: Pick<Emission, "id" | "born">) => Moment.PictureSpan
      }
}

/**
 * The occurrences alive at `now`, oldest first. A stream starts with birth zero when its window
 * opens and stops before it closes. Existing lives continue after the window. A burst gives all
 * its births the same time. Death is exclusive. Marks follow the view's usual frame rule. Births
 * between marks are spaced in seconds, rounded individually to the nearest flick.
 *
 * Only the last lifetime of births is visited, in any render order, with no saved state.
 * Use a pure duration function and key variation by `id`. Invalid rates, counts, lifetimes or
 * more than a million candidate births at once raise `Cause.IllegalArgumentError`.
 *
 * ```ts
 * import { Animation, Path, Video } from "corte-video"
 *
 * export const trail = (now: Video.Now, route: Path.Path, travel: Video.Window) =>
 *   Animation.emit(now, { during: travel, perSecond: 800, lifetime: "1 second" })
 *     .map(({ id, born, life }) => {
 *       const p = Path.sample(route, Animation.progress(born, travel)).position
 *       return {
 *         x: p.x + (Animation.random(42, id) - 0.5) * 120 * life.age,
 *         y: p.y + 45 * life.age ** 2,
 *         opacity: 1 - Animation.progress(life),
 *       }
 *     })
 * ```
 *
 * @also particle emitter, particle system
 * @category motion
 */
export const emit = (now: Clock.Now, options: EmissionOptions): ReadonlyArray<Emission> => {
  const fail = (message: string): never => {
    throw new Cause.IllegalArgumentError(`Animation.emit: ${message}`)
  }
  const second = Moment.flicksPerSecond
  const { lifetime } = options
  const variable = typeof lifetime === "object" && "duration" in lifetime
  const maximum = Clock.distance(variable ? lifetime.max : lifetime, "Animation.emit lifetime")
  // A frame spans at most the ceiling of its nominal length. Check each birth
  // on its own clock below, since adjacent frames need not be equally long.
  const limit = typeof maximum === "number" ? maximum : Rate.frameStart(maximum.frames, now.fps)
  if (limit <= 0) fail("give a positive lifetime")
  const burst = options.at !== undefined
  if (
    burst !== (options.count !== undefined) ||
    burst === (options.during !== undefined) ||
    burst === (options.perSecond !== undefined)
  ) {
    fail("give either at and count, or during and perSecond")
  }
  const rate = options.perSecond ?? 1
  if (!(Number.isFinite(rate) && rate > 0 && rate <= second)) fail(`perSecond must be positive and at most ${second}`)
  if (burst && (!Number.isSafeInteger(options.count) || options.count < 0)) fail("count must be a nonnegative integer")
  const { opened, closed, empty } = Clock.place(now, Clock.read(burst ? { start: options.at } : options.during))
  if (opened < 0 || (!burst && empty)) return []
  const offset = (id: number) => (burst ? 0 : Math.round((id * second) / rate))
  // First birth at or after a flick. Correct for rounding in the inverse at a boundary.
  const lowerBound = (flick: number) => {
    if (flick <= 0) return 0
    let id = Math.floor((flick / second) * rate)
    if (!Number.isSafeInteger(id) || id >= Number.MAX_SAFE_INTEGER) fail("birth index exceeds the safe integer range")
    while (id > 0 && offset(id - 1) >= flick) id--
    while (offset(id) < flick) {
      if (id >= Number.MAX_SAFE_INTEGER) fail("birth index exceeds the safe integer range")
      id++
    }
    return id
  }
  if (burst && opened >= limit) return []
  const first = burst ? 0 : lowerBound(opened - limit + 1)
  const end = burst ? options.count : lowerBound(Math.min(opened + 1, opened - closed))
  if (end - first > 1_000_000) fail("more than a million candidate births, reduce the count, rate or maximum lifetime")
  const live: Array<Emission> = []
  const elapsed = Math.round(now.age * second)
  const left = Math.round(now.remaining * second)
  for (let id = first; id < end; id++) {
    const age = opened - offset(id)
    const born = {
      age: (elapsed - age) / second,
      remaining: (left + age) / second,
      at: Moment.fromFlicksUnsafe(now.at.flicks - age),
      fps: now.fps,
    }
    const longest = -Clock.move(born, 0, maximum, 1)
    const length = variable
      ? -Clock.move(born, 0, Clock.distance(lifetime.duration({ id, born }), "Animation.emit duration"), 1)
      : longest
    if (length <= 0 || length > longest) fail(`birth ${id} needs a positive duration at most its lifetime.max`)
    if (age < length) {
      live.push({ id, born, life: { age: age / second, remaining: (length - age) / second, at: now.at, fps: now.fps } })
    }
  }
  return live
}

export {
  sample,
  simulate,
  type Simulation,
  SimulationError,
  type SimulationOptions,
  type Stepper,
} from "./time/simulation.ts"
