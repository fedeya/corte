import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import { refuse, registerGroup, registerVoice, Timeline } from "../film/timeline.ts"
import { groupTarget, type InvalidValueError, Role, targetKey, voiceTarget } from "../film/timing.ts"
import {
  type Fade as FadeInput,
  gainRange,
  type Level,
  type PointTimes,
  panRange,
  type Resolved,
  type ResolvedFade,
  resolve,
  resolveFade,
} from "./level.ts"
import { type Kept as Filter, levelsOf, resolveFilter, type Filter as WrittenFilter } from "./mix-filter.ts"

/**
 * What a strip is, on a value that is one: `Mix.group` makes a group, `Speech.Voice` a voice's
 * class.
 */
export const StripTypeId = "~corte/Mix/Strip" as const

/**
 * A strip's own place in the mix, said where it's made, a group's or a voice's: numbers, which
 * changes move from and return to.
 *
 * @category models
 */
export interface StripOptions {
  /** How loud: 1 as it is, 0 for none. */
  readonly gain?: number | undefined
  /** From -1, left, to 1, right: the middle by default. */
  readonly pan?: number | undefined
  /** Played in order on what's summed on it, before what `Mix.insert` puts on it. Their knobs are numbers. */
  readonly filters?: ReadonlyArray<WrittenFilter> | undefined
}

/**
 * A group: a strip what goes through it is summed on, through its filters, gain and pan, and out as
 * its role: a church's reverb on the choir and the organ, a record's crackle on the band.
 *
 * @category models
 */
export interface Group<R extends Role = Role> {
  readonly [StripTypeId]: "group"
  /** What finds it in the film: one group a name. */
  readonly name: string
  /** What it goes out as: what goes through it goes out as this, whatever its own. */
  readonly role: R
  readonly gain: number
  readonly pan: number
  readonly filters: ReadonlyArray<WrittenFilter>
}

/**
 * A voice's class as a strip: the sum of its lines, through its filters, gain and pan, and out
 * through its group or as dialogue. `Speech.Voice` makes one.
 *
 * @category models
 */
export interface VoiceStrip {
  readonly [StripTypeId]: "voice"
  /** The voice's key, which names it in the film. */
  readonly key: string
  readonly gain: number
  readonly pan: number
  readonly filters: ReadonlyArray<WrittenFilter>
  /** The group its lines go through, unless a line says another. */
  readonly through: Group<"dialogue"> | undefined
}

/**
 * A strip's own place in the mix, checked: a gain and a pan a mix keeps, and filters whose knobs keep
 * still, as a strip's own are; changes move them.
 */
const ownOf = Effect.fnUntraced(function* (who: string, strip: Group | VoiceStrip) {
  if (!isGain(strip.gain)) {
    return yield* refuse("gain", `${who} at a gain of ${strip.gain}: a gain is a number from 0 up`)
  }
  if (!(Number.isFinite(strip.pan) && strip.pan >= -1 && strip.pan <= 1)) {
    return yield* refuse("pan", `${who} at a pan of ${strip.pan}: a pan is from -1, left, to 1, right`)
  }
  if (levelsOf(strip.filters).some((level) => typeof level !== "number")) {
    return yield* refuse(
      "filter",
      `${who} has a filter whose knob moves: a strip's own filters keep still. Move it with Mix.insert, whose points count from where it starts`,
    )
  }
  const filters = yield* filtersOf(who, strip.filters)
  return { gain: strip.gain, pan: strip.pan, filters }
})

/**
 * The voice's class `Speech.Voice` made, which a class extending it inherits from: one voice, however
 * it's named in the film's code.
 */
const made = (strip: VoiceStrip): VoiceStrip => {
  if (Object.hasOwn(strip, StripTypeId)) return strip
  const up: unknown = Object.getPrototypeOf(strip)
  return isVoiceStrip(up) ? made(up) : strip
}

const isVoiceStrip = (value: unknown): value is VoiceStrip =>
  typeof value === "function" && StripTypeId in value && value[StripTypeId] === "voice"

/**
 * A group or a voice as the timing keeps what a change acts on, and what it plays through, checked
 * and noted under its name: another group of one name is a clash, and a gain, a pan or a filter a
 * mix doesn't keep fails, naming it.
 */
export const stripTarget = Effect.fnUntraced(function* (strip: Group | VoiceStrip) {
  const recorder = yield* Timeline
  if (strip[StripTypeId] === "group") {
    registerGroup(recorder, strip)
    const target = groupTarget(strip.name)
    const own = yield* ownOf(`The group "${strip.name}"`, strip)
    if (!Role.literals.includes(strip.role)) {
      return yield* refuse(
        "group",
        `The group "${strip.name}" goes out as "${String(strip.role)}": a role is ${Role.literals.join(", ")}`,
      )
    }
    recorder.strips.set(targetKey(target), { _tag: "Group", name: strip.name, role: strip.role, ...own })
    return target
  }
  registerVoice(recorder, strip.key, made(strip))
  const target = voiceTarget(strip.key)
  const own = yield* ownOf(`The voice "${strip.key}"`, strip)
  recorder.strips.set(targetKey(target), { _tag: "Voice", voice: strip.key, ...own })
  return target
})

/**
 * Where a sound or a clip goes out: as `role`, instead of its own, or `through` a group, as the
 * group's role; one or the other.
 *
 * @category models
 */
export type Route =
  | {
      /** The role it goes out as, instead of its own: a chime that is music in this shot. */
      readonly role?: Role | undefined
      readonly through?:
        | Says<"a role or a group to go through, not both: the group goes out as its own role">
        | undefined
    }
  | {
      /** The group it goes through, summed with what else does, and out as the group's role. */
      readonly through: Group | undefined
      readonly role?: undefined
    }

/** What a key that can't be given says, in the type error that giving it makes. */
type Says<Text extends string> = Text & { readonly "~corte/Says": never }

/**
 * Where a sound goes out: through `through`, checked, as its role, or as `role`, its own unless it
 * says. Both said, it's refused: a group goes out as its own role.
 */
export const routeOf = Effect.fnUntraced(function* (says: string, options: Route, own: Role) {
  const { role, through } = options
  if (through === undefined) return { role: role ?? own }
  if (typeof through === "string" || role !== undefined) {
    return yield* refuse(
      "group",
      `${says} as ${String(role)} and through a group: it goes out as the group's role, so give one or the other`,
    )
  }
  yield* stripTarget(through)
  return { role: through.role, group: through.name }
})

/**
 * The filters a sound or a line goes through, as the timing keeps them, their knobs' points at the
 * times of `named` where they name one; one that isn't a filter, as a frequency past hearing, fails.
 */
export const filtersOf = (
  who: string,
  filters: ReadonlyArray<WrittenFilter<string>> | undefined,
  named: PointTimes = new Map(),
): Effect.Effect<ReadonlyArray<Filter>, InvalidValueError> => {
  if (filters === undefined) return Effect.succeed([])
  const resolved: Array<Filter> = []
  for (const filter of filters) {
    const done = resolveFilter(filter, who, named)
    if (typeof done === "string") return refuse("filter", done)
    resolved.push(done)
  }
  return Effect.succeed(resolved)
}

/**
 * Where a sound, a clip or a line plays in the mix, said where it's placed: `gain`, from 0 up, and
 * `pan`, from -1, left, to 1, right, each a number or an `Envelope` counted from where it starts,
 * its points at a Duration from there or at a point of what it moves by name, `At`, as a sound's
 * `"peak"` or its `"end"`, so they follow it when it's revised; `fadeIn` and `fadeOut` at its edges,
 * before its filters, so a reverb's tail still rings out; and the `filters` it goes through.
 *
 * A gain moves in decibels, so a fade sounds even. Stopped before its end, or a loop whose Scope
 * closes, it fades out over `fadeOut` from there, ringing past the stop. A fade out ends by the
 * film's end at the latest: a score that plays to the end fades over its last `fadeOut`.
 *
 * ```ts
 * import { Easing, Sound } from "corte-video"
 * import { Foley } from "corte-video/kit"
 *
 * // A car going by: in from the left, loudest at its peak, out to the right by its end.
 * export const by = Sound.play(Foley.whoosh({ length: "2 seconds" }), {
 *   pan: [["start", -1], ["end", 1, Easing.easeInOut]],
 *   gain: [["start", 0.3], ["peak", 1], ["end", 0.3]],
 * })
 * ```
 *
 * @category models
 */
export interface PlacementOptions<At extends string = never> {
  /** How loud: 1 as it is, 0 for none. A number, or points over time, which move in decibels. */
  readonly gain?: Level<At> | undefined
  /** From -1, left, to 1, right: the middle by default. A number, or points over time. */
  readonly pan?: Level<At> | undefined
  /** How long it takes to come in from silence at its start. */
  readonly fadeIn?: FadeInput | undefined
  /**
   * How long it takes to go to silence at its end, or from where it's stopped, ringing past it; by
   * the film's end at the latest.
   */
  readonly fadeOut?: FadeInput | undefined
  /**
   * What it goes through before it's mixed, in order: `Futz.radio()`, or filters of your own, whose
   * knobs may move as its gain does, their points at the same names.
   */
  readonly filters?: ReadonlyArray<WrittenFilter<At>> | undefined
}

/** A placement's place in the mix, as the timing keeps it. */
export interface Placement {
  readonly gain: Resolved
  readonly pan?: Resolved
  readonly filters: ReadonlyArray<Filter>
  readonly fadeIn?: ResolvedFade
  readonly fadeOut?: ResolvedFade
}

/**
 * A placement's place in the mix, checked: `says` how it plays, as `"thud" plays` or
 * `"film/Narrator" says "Hi."`, and `who` goes through its filters, as `"thud"` or `"Hi."`. A value no
 * mix keeps fails with what it is and what it may be.
 */
export const placementOf = Effect.fnUntraced(function* (
  says: string,
  who: string,
  options: PlacementOptions<string>,
  named: PointTimes = new Map(),
) {
  const gain = resolve(options.gain ?? 1, gainRange, "a gain", named)
  if (typeof gain === "string") return yield* refuse("gain", `${says} at ${gain}`)
  const pan = options.pan === undefined ? undefined : resolve(options.pan, panRange, "a pan", named)
  if (typeof pan === "string") return yield* refuse("pan", `${says} at ${pan}`)
  const fadeIn = options.fadeIn === undefined ? undefined : resolveFade(options.fadeIn, "a fade in")
  if (typeof fadeIn === "string") return yield* refuse("fade", `${says} with ${fadeIn}`)
  const fadeOut = options.fadeOut === undefined ? undefined : resolveFade(options.fadeOut, "a fade out")
  if (typeof fadeOut === "string") return yield* refuse("fade", `${says} with ${fadeOut}`)
  const filters = yield* filtersOf(who, options.filters, named)
  const placement: Placement = {
    gain,
    ...(pan === undefined || pan === 0 ? {} : { pan }),
    filters,
    ...(fadeIn === undefined || Duration.isZero(fadeIn.over) ? {} : { fadeIn }),
    ...(fadeOut === undefined || Duration.isZero(fadeOut.over) ? {} : { fadeOut }),
  }
  return placement
})

/** A gain, when it's one: a number from 0 up. */
export const gainOf = (gain: number, detail: string): Effect.Effect<number, InvalidValueError> =>
  isGain(gain) ? Effect.succeed(gain) : refuse("gain", detail)

/** A gain the mix can play: finite and not negative. */
const isGain = (gain: number) => Number.isFinite(gain) && gain >= 0
