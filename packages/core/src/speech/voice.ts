import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Layer from "effect/Layer"
import * as Replay from "./replay.ts"
import type * as Scope from "effect/Scope"
import { start as startPlayback } from "../audio/playback.ts"
import {
  type Group,
  placementOf,
  type PlacementOptions,
  type StripOptions,
  StripTypeId,
  stripTarget,
  type VoiceStrip,
} from "../audio/routing.ts"
import { now, type OpenLine, registerCast, refuse, type Take, Timeline } from "../film/timeline.ts"
import type { InvalidValueError } from "../film/timing.ts"
import { placeable } from "../audio/level.ts"
import { levelsOf } from "../audio/mix-filter.ts"
import * as Moment from "../moment.ts"
import * as Wav from "@corte/runtime/Wav"
import { stretch } from "@corte/audio/Pitch"
import {
  checkWords,
  isWord,
  Lexicon,
  type Part,
  pronounce,
  saidOf,
  type Word,
  type Words,
  writtenOf,
} from "./pronunciation.ts"

// A voice is a role in a film, as a service: its class is the key a timeline asks for, and a Layer
// casts it, before film time starts. `say` places a line in film time and waits for it; the layout
// asks the voice for the takes it doesn't have between runs, and runs the timeline again with them.

/**
 * A voice of a film, a role cast by a Layer: what its class makes, as `Command.Service` makes a
 * Command's.
 *
 * @category voices
 */
export interface Voice<in out Self, in out Key extends string, in out Acts extends Voice.Acting = never>
  extends Context.ServiceClass<Self, Key, Voice.Implementation<Voice.Acting, unknown>>, VoiceStrip {
  readonly key: Key
  /** Who says its lines, as captions name them. */
  readonly speaker: string | undefined
  /** What its lines ask of whoever plays it, beyond their words and pace: `"intensity"`, `"direction"`. */
  readonly acts: ReadonlyArray<Acts>
  /**
   * Says a line now, in film time, and waits until it's said, so a shot that says it lasts as long
   * as its take. With `wait: false` it goes on at once, and the line plays until it ends or its
   * `stop`. A line that's interrupted, by a race or the end of the shot it was forked in, is cut there.
   * An empty line, or a speed, an intensity, a direction, a gain or a filter a film can't keep, fails it with
   * `Film.InvalidValueError`, and nothing is said. The line is a string, or its parts, among them a
   * `Speech.word` said as it says: `["Welcome to ", Speech.word("Portcullis", { ipa: "pɔːtˈkʌlɪs" }), "."]`.
   */
  say(
    text: string | ReadonlyArray<string | Word>,
    options?: Voice.SayOptions & Pick<Voice.Acted, Acts>,
  ): Effect.Effect<Voice.Said, InvalidValueError, Self | Timeline>
  /**
   * Casts the voice: a Layer of what says its lines, `Speech.model("kokoro")` or one of your own,
   * built once, before film time starts. What plays it acts what the voice `acts`, or it doesn't
   * compile: the error names what it can't act.
   */
  toLayer<const Can extends Voice.Acting = never, E = never, R = never>(
    build:
      | (Voice.Implementation<Can, unknown> & Voice.CanPlay<Acts, Can>)
      | Effect.Effect<Voice.Implementation<Can, unknown> & Voice.CanPlay<Acts, Can>, E, R>,
  ): Layer.Layer<Self, E, Exclude<R, Scope.Scope>>
}

/**
 * Helper types for `Voice`.
 *
 * @category voices
 */
export declare namespace Voice {
  /**
   * How a line is acted, beyond its words and pace, by whoever plays a voice that `acts` it.
   *
   * @category voices
   */
  export interface Acted {
    /**
     * How much it acts, from 0, flat, through 1, the voice's own way, to 2, the most it gives: a
     * shout, a sob. A line's own wins over its cast's.
     */
    readonly intensity?: number | undefined
    /**
     * How it's said, in words, as a director gives an actor a line reading: `"whispering,
     * terrified"`, `"sarcastic, dragging each word"`. It's a line's own: who the voice is and how it
     * always sounds belong to its cast, such as a `Speech.designed` voice's description.
     */
    readonly direction?: string | undefined
  }

  /**
   * What a line may ask of whoever plays its voice: the names of `Acted`'s fields.
   *
   * @category voices
   */
  export type Acting = keyof Acted

  /**
   * A line a voice is asked to say: its text, its pace when the line sets one, and how it's acted,
   * as far as what plays the voice `acts`.
   *
   * @category voices
   */
  export type Line<Acts extends Acting = never> = {
    /**
     * What it says: the line's words, each pronounced word as its `alias` when it has one. Its
     * caption keeps them as written.
     */
    readonly text: string
    /**
     * The line in parts when a word in it is pronounced, by a `Speech.word` or a lexicon: the
     * text around them, and each `Speech.Word`, with its written form, its `alias` and its `ipa`.
     * An engine that reads phonemes says a word's `ipa`; another reads `text`.
     */
    readonly parts?: ReadonlyArray<string | Word>
    /** Its pace, when the line sets one: 1 is the voice's own, above is faster. */
    readonly speed?: number
  } & { readonly [Act in Acts]?: NonNullable<Acted[Act]> }

  /**
   * What says a voice's lines: a model, as `Speech.model` makes one, an engine of your own, such as
   * a cloud service, or a fake in a test. `speak` returns one WAV for each line, in order, 16-bit PCM
   * or 32-bit float. A line lasts as long as the take the film keeps of it, and its caption as long
   * as the line: the film takes the silence around each take off, unless what says it sets
   * `trim: false`. `Acts` is how it acts a line, which a voice whose lines ask for it needs to be
   * cast with it: `acts` says it for an engine written in place, as the annotation
   * `Implementation<"intensity">` does for one typed apart. `E` is the error returned by
   * `speak` and defaults to `never` for an engine that always succeeds. A film may cast several engines with different errors. If one fails, the
   * original error is available as the cause of `Film.UnsaidError`.
   *
   * @category voices
   */
  export interface Implementation<Acts extends Acting = never, E = never> {
    /** The language its lines are in, an ISO 639-1 code: what `corte listen` hears them in. */
    readonly language?: string | undefined
    /**
     * How it acts a line, for the type checker to cast it with: `["intensity"]`, `["direction"]`.
     * None unless set.
     */
    readonly acts?: ReadonlyArray<Acts> | undefined
    /**
     * What it reads of a pronounced word besides an `alias`: `["ipa"]` for an engine that reads a
     * word's phonemes from a line's `parts`. A word with only an `ipa`, said by a voice whose engine
     * doesn't read it, fails the line. None unless set.
     */
    readonly reads?: ReadonlyArray<"ipa"> | undefined
    /**
     * How this engine says words it would say wrong, in its language: a respelling only it needs,
     * "chádou" for shadow in a Spanish line. It wins over the film's `Speech.lexicon`.
     */
    readonly lexicon?: Words | undefined
    /**
     * Whether the film takes the silence around each of its takes off, which it does unless this is
     * `false`: what a model or a service says comes with silence around it that isn't the
     * performance's, so the film keeps 30 ms before a take's first sound above -40 dBFS and 150 ms
     * after its last, and a line starts when it's said. With `false` each take plays as `speak`
     * returned it, and its line lasts that long. A take that never gets above -40 dBFS is kept whole
     * either way.
     */
    readonly trim?: boolean | undefined
    readonly speak: (lines: ReadonlyArray<Line<Acts>>) => Effect.Effect<ReadonlyArray<Uint8Array>, E>
  }

  /**
   * Whether what can act `Can` plays a voice whose lines ask for `Acts`: nothing to add when it does,
   * and, when it doesn't, a field that names what it can't act, as the type error shows.
   *
   * @category type-level
   */
  export type CanPlay<Acts extends Acting, Can extends Acting> = [Acts] extends [Can]
    ? unknown
    : { readonly "this cast cannot act": Exclude<Acts, Can> }

  /**
   * How a line is said: whether `say` waits for it, its pace, its caption, and its place in the mix:
   * `gain`, `pan`, `fadeIn`, `fadeOut` and `filters`, as a voice on the radio, a call from the left.
   * Points of its `gain` and `pan` may name its `"start"` and its `"end"`, which follows its take:
   * `pan: [["start", -1], ["end", 1]]` crosses the room however long the line comes out.
   *
   * ```ts
   * import { Effect } from "effect"
   * import { Speech } from "corte-video"
   * import { Futz } from "corte-video/kit"
   *
   * class Caller extends Speech.Voice<Caller>()("film/Caller") {}
   *
   * export const call = Effect.asVoid(Caller.say("Are you there?", { pan: -0.6, filters: Futz.radio() }))
   * ```
   *
   * @category voices
   */
  export interface SayOptions extends PlacementOptions<"start" | "end"> {
    /**
     * The group its voice's strip goes through for this line, instead of the voice's own: a dialogue
     * group, so it's still dialogue.
     */
    readonly through?: Group<"dialogue"> | undefined
    /** Whether `say` waits until the line is said: it does unless this is `false`. */
    readonly wait?: boolean | undefined
    /** 1 is the voice's own pace; above is faster. */
    readonly speed?: number | undefined
    /** What captions show while it's said, such as a translation: its text unless set, none with `false`. */
    readonly caption?: string | false | undefined
    /**
     * Where the line ends, a mark in film time: a downbeat, a hit, where another line starts.
     *
     * `end: mark` places the line by its end: it starts as long before the mark as its take lasts,
     * and `say` waits until it's said, so what the timeline does next happens on the mark. Its end
     * is its last sound, without the quiet the film keeps after a take, and its voice is as it was
     * said. A take longer than the time from now to the mark fails the line with
     * `Film.InvalidValueError`, saying how much sooner it would have to start.
     *
     * `end: { by: mark }` starts the line now and has it said by the mark. A line that's over
     * sooner plays as it was said; one that would run past it is said faster, its pitch kept, up to
     * 1.25 times its voice's pace, and one that would need more fails the line, giving its length
     * and the room the mark leaves. `corte timeline` shows how much faster each was said.
     *
     * A sound is placed by its end from the moment it ends on, `Sound.play(sound, { sync: "end" })`,
     * since a sound goes on at once and may start before now; a line is said forward and `say`
     * waits for it, so it takes the mark it's heading for.
     */
    readonly end?: Moment.Moment | { readonly by: Moment.Moment } | undefined
  }

  /**
   * A line said in the film: when it's placed to start and end, how to stop it sooner, and a wait for
   * where it ends. `start` and `end` are where it was placed, values a shot can return its view:
   * `stop` doesn't change them, so a view drawn from them doesn't follow a `stop` made later. A line
   * said without waiting that may be stopped, by a cue forked anywhere in the timeline, is waited on
   * with `yield* line.ended`.
   *
   * @category voices
   */
  export interface Said {
    /** Where it's placed to start: now, or, ending on a mark, as long before the mark as its take lasts. */
    readonly start: Moment.Moment
    /** Where it's placed to end: its take's length from `start`, or the mark it ends on. `stop` doesn't move it; `ended` waits for where it ends. */
    readonly end: Moment.Moment
    /**
     * Stops it now, if it's still being said: the line is cut here, and its caption with it, the
     * whole caption shown until the cut. Stopped again, or once it's said, nothing changes; stopped
     * before it starts, nothing is said.
     */
    readonly stop: Effect.Effect<void, never, Timeline>
    /**
     * Waits for it to end, as `Fiber.await` waits for a fiber, and returns where: at `end`, or where
     * `stop` cuts it, from any part of the timeline; its `start` when stopped before it. Once it's
     * ended, it returns at once.
     */
    readonly ended: Effect.Effect<Moment.Moment, never, Timeline>
  }
}

/**
 * Makes a voice's class, as `Context.Service` makes a service's, and `Command.Service` a
 * Command's. A film's timeline says its lines with `say`, and `toLayer` casts it. The key names it
 * in the film, so each voice has its own: two classes with one key fail the layout. The class is a
 * strip of the mix: its lines are summed on it, through its own `filters`, `gain` and `pan`, and go
 * out through the dialogue group it goes `through`, or as dialogue; `Mix.fade(Narrator, { to })`
 * and the other changes act on it.
 *
 * `Narrator.say(text, options)` says a line now and waits until it's said; `wait: false` goes on
 * at once. Its options are `speed`, `caption` (what the captions show instead of its text, none
 * with `false`), `intensity` and `direction` for a voice that acts them, and the mix's `gain`, `pan`, `fadeIn`,
 * `fadeOut`, `filters` and `through` (`Speech.Voice.SayOptions`). It returns `{ start, end, stop,
 * ended }` (`Speech.Voice.Said`): give the view `{ start, end }`, the marks it keys to, and keep
 * `stop` and `ended` in the timeline. Each take is said once, kept in corte's cache, trimmed and
 * captioned with its text. A voice no Layer casts is a type error at `Film.entry` that names it.
 *
 * ```ts
 * import { Film, Speech, Video } from "corte-video"
 * import { Effect } from "effect"
 *
 * class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
 * class Fox extends Speech.Voice<Fox>()("film/Fox", { speaker: "FOX" }) {}
 *
 * const Pampa = Video.view({ name: "Pampa", view: (h) => h.group() })
 *
 * // A shot as long as what's said in it.
 * export const timeline = Film.shot(
 *   Pampa,
 *   Effect.gen(function* () {
 *     yield* Narrator.say("The pampas of Argentina.")
 *     // Goes on at once: the fox answers while the narrator still talks.
 *     const line = yield* Narrator.say("Flat as a table.", { wait: false })
 *     yield* Fox.say("¿Todo bien?", { caption: "You good?" })
 *     yield* Film.until(line.end)
 *   }),
 * )
 *
 * // Who plays each voice, spread into the film's `Film.provide([Tempo.layer({ bpm }), ...cast])`.
 * export const cast = [
 *   Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.92 })),
 *   Fox.toLayer(Speech.model("supertonic-3", { voice: "M2", language: "es" })),
 * ] as const
 * ```
 *
 * A voice whose lines are acted says so with `acts`: `["intensity"]` lets a line say how much, from
 * 0, flat, to 2, a shout; `["direction"]` lets it say how, in words, as a director gives an actor a
 * line reading, `{ direction: "whispering, terrified" }`. Either casts the voice only with what acts
 * it, so casting one that can't doesn't compile. Of the models `corte install speech` downloads,
 * Chatterbox acts an intensity (`Speech.model("chatterbox")`) and Qwen3-TTS a direction
 * (`Speech.model("qwen3-tts")`); ElevenLabs' v3 and v4 act both; an engine of your own lists what
 * it acts in its own `acts`.
 *
 * ```ts
 * import { Speech } from "corte-video"
 * import { Effect } from "effect"
 *
 * class Villain extends Speech.Voice<Villain>()("film/Villain", { acts: ["intensity"] }) {}
 *
 * export const threat = Villain.say("Every one of you will die.", { intensity: 2 })
 *
 * declare const shout: (text: string, intensity: number) => Uint8Array
 *
 * export const cast = Villain.toLayer({
 *   acts: ["intensity"],
 *   speak: (lines) => Effect.sync(() => lines.map(({ text, intensity }) => shout(text, intensity ?? 1))),
 * })
 * ```
 *
 * The film takes the silence around each take off, so a line starts when it's said. A voice of
 * takes that were recorded or made by hand keeps them whole with `trim: false`, the breath before
 * a word and the pause after it included, and its lines last as long as the whole takes:
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Speech } from "corte-video"
 *
 * class Witness extends Speech.Voice<Witness>()("film/Witness") {}
 *
 * declare const recorded: (text: string) => Effect.Effect<Uint8Array, Speech.SpeechError>
 *
 * export const cast = Witness.toLayer({
 *   language: "es",
 *   trim: false,
 *   speak: (lines) => Effect.forEach(lines, ({ text }) => recorded(text)),
 * })
 * ```
 *
 * @category voices
 */
export const Voice =
  <Self>() =>
  <const Key extends string, const Acts extends Voice.Acting = never>(
    key: Key,
    options: {
      /** Who says its lines, as captions name them. */
      readonly speaker?: string | undefined
      /** The dialogue group its lines go through, unless a line says another. */
      readonly through?: Group<"dialogue"> | undefined
      /**
       * What its lines ask of whoever plays it: `["intensity"]` lets a line say how much it acts,
       * `["direction"]` how, in words, and either casts it only with what acts it. None unless set.
       */
      readonly acts?: ReadonlyArray<Acts> | undefined
    } & StripOptions = {},
  ): Voice<Self, Key, Acts> => {
    const Base = Context.Service<Self, Voice.Implementation<Voice.Acting, unknown>>()(key)
    const declared: ReadonlyArray<Voice.Acting> = options.acts ?? []
    const say: Voice<Self, Key, Acts>["say"] = Effect.fnUntraced(function* (
      written: string | ReadonlyArray<string | Word>,
      line: Voice.SayOptions & Voice.Acted = {},
    ) {
      const implementation = yield* Base
      const recorder = yield* Timeline
      const asked: ReadonlyArray<Part> = typeof written === "string" ? [written] : written
      // What captions show: the words as written.
      const text = writtenOf(asked)
      yield* stripTarget(voice)
      yield* registerCast(recorder, key, implementation)
      // Its strip goes through the line's group, or its own: a dialogue group, so its lines stay dialogue.
      const through = line.through ?? voice.through
      if (through !== undefined && through.role !== "dialogue") {
        return yield* refuse(
          "group",
          `"${key}" says "${text}" through the group "${through.name}", which goes out as ${String(through.role)}: a voice's lines are dialogue, so give them a group of role "dialogue"`,
        )
      }
      if (through !== undefined) yield* stripTarget(through)
      const speed = line.speed
      if (text.trim().length === 0) return yield* refuse("line", `"${key}" says an empty line: a line has words`)
      if (speed !== undefined && !(Number.isFinite(speed) && speed > 0)) {
        return yield* refuse("line", `"${key}" says "${text}" at a speed of ${speed}: a speed is a number above 0`)
      }
      const intensity = line.intensity
      if (intensity !== undefined && !(Number.isFinite(intensity) && intensity >= 0 && intensity <= 2)) {
        return yield* refuse(
          "line",
          `"${key}" says "${text}" at an intensity of ${intensity}: an intensity goes from 0, flat, through 1, the voice's own, to 2`,
        )
      }
      // Its words as its voice says them: a word of its own first, then its cast's lexicon, then the film's.
      const language = implementation.language
      const films = yield* Lexicon
      for (const part of asked) {
        if (typeof part === "string") continue
        const problem = checkWords(
          {
            [part.written]:
              part.alias === undefined
                ? { ipa: part.ipa ?? "" }
                : { alias: part.alias, ...(part.ipa === undefined ? {} : { ipa: part.ipa }) },
          },
          `"${key}" says "${text}" and its Speech.word`,
        )
        if (problem !== undefined) return yield* refuse("line", problem)
      }
      const casts = implementation.lexicon ?? {}
      const castProblem = checkWords(casts, `"${key}"'s cast lexicon`)
      if (castProblem !== undefined) return yield* refuse("line", castProblem)
      const film = language === undefined ? {} : (films[language] ?? {})
      if (language === undefined) {
        const lost = Object.entries(films).find(([, words]) => pronounce(asked, words).some(isWord))
        if (lost !== undefined) {
          return yield* refuse(
            "line",
            `"${key}" says "${text}", which has a word of the film's "${lost[0]}" lexicon, but its cast has no language to say it in: give the cast a language`,
          )
        }
      }
      const parts = pronounce(pronounce(asked, casts), film)
      const pronounced = parts.filter(isWord)
      const unread = pronounced.find(
        (part) => part.alias === undefined && !(implementation.reads ?? []).includes("ipa"),
      )
      if (unread !== undefined) {
        return yield* refuse(
          "line",
          `"${key}" says "${unread.written}" in "${text}" by its IPA only, but its cast reads text: give it an alias too, { alias: "…", ipa: "${unread.ipa ?? ""}" }`,
        )
      }
      const spoken = saidOf(parts)
      const direction = line.direction
      if (direction !== undefined && direction.trim().length === 0) {
        return yield* refuse(
          "line",
          `"${key}" says "${text}" with an empty direction: a direction says how it's said, "whispering", or leave it out`,
        )
      }
      // A line acts only what its voice declares, which the types cast only with what acts it: one
      // whose options got past the types, built aside, is refused here.
      if (intensity !== undefined && !declared.includes("intensity")) {
        return yield* refuse(
          "line",
          `"${key}" says "${text}" at an intensity of ${intensity}, but its voice doesn't act one: declare acts: ["intensity"] on its class, or leave intensity out`,
        )
      }
      if (direction !== undefined && !declared.includes("direction")) {
        return yield* refuse(
          "line",
          `"${key}" says "${text}" directed "${direction}", but its voice doesn't take a direction: declare acts: ["direction"] on its class, or leave direction out`,
        )
      }
      // A take is the voice, the line, its pace and how it's acted: a voice is cast once, so that's who says it.
      const take = JSON.stringify([
        key,
        text,
        speed ?? null,
        ...(intensity === undefined && direction === undefined ? [] : [intensity ?? null]),
        ...(direction === undefined ? [] : [direction]),
        // Only with a pronounced word, so a take said before pronunciations keeps its key.
        ...(pronounced.length === 0
          ? []
          : [
              {
                said: parts.map((part) =>
                  typeof part === "string" ? part : [part.written, part.alias ?? null, part.ipa ?? null],
                ),
              },
            ]),
      ])
      const here = yield* now
      // A line with a mark plays a take made from its voice's: the part of it that's heard, to end
      // on the mark, or that part said faster, to be done by it. Kept by the take it's made from
      // and, by a mark, the room it leaves, so a prepared film plays it without the other.
      const mark = line.end === undefined ? undefined : "by" in line.end ? line.end.by : line.end
      const exact = line.end !== undefined && !("by" in line.end)
      if (mark !== undefined && !Moment.isGreaterThan(mark, here)) {
        return yield* refuse(
          "line",
          `"${key}" says "${text}" to end at ${Moment.toSeconds(mark)} s, which isn't after now, ${Moment.toSeconds(here)} s: a line ends after it's said`,
        )
      }
      const room = mark === undefined ? undefined : Moment.distance(here, mark)
      const shapedKey =
        room === undefined
          ? undefined
          : JSON.stringify([take, exact ? { end: "heard" } : { by: Duration.toMillis(room) }])
      const natural = recorder.film.takes.get(take)
      const shaped = shapedKey === undefined ? undefined : recorder.film.takes.get(shapedKey)
      let known = shaped ?? natural
      let played = shaped === undefined ? take : (shapedKey ?? take)
      let pace: number | undefined
      if (natural !== undefined && room !== undefined && shapedKey !== undefined) {
        const heard = heardOf(natural)
        if (heard === undefined) return yield* refuse("line", `"${key}" says "${text}" in a take corte can't read`)
        const said = Duration.seconds(heard.samples / heard.sampleRate)
        const keep = (samples: number, from = heard.samples) => {
          const made = shaped ?? shape(heard, from, samples)
          recorder.film.takes.set(shapedKey, made)
          known = made
          played = shapedKey
        }
        if (exact) {
          keep(heard.samples)
        } else if (Duration.isGreaterThan(natural.length, room)) {
          const fits = Math.max(1, Math.round((Duration.toMillis(room) / 1000) * heard.sampleRate))
          if (Duration.isGreaterThan(said, room)) {
            const faster = Duration.toMillis(said) / Duration.toMillis(room)
            if (faster > fastest) {
              return yield* refuse(
                "line",
                `"${key}" says "${text}" in ${seconds(said)} s, and its mark leaves ${seconds(room)} s: ${faster.toFixed(2)} times faster than its voice, past the ${fastest} times a line is said faster to be done by its mark; cut words, or move the mark`,
              )
            }
            pace = faster
            keep(fits)
          } else {
            // Only the quiet after it runs past the mark: it's left out from there.
            keep(fits, fits)
          }
        } else {
          known = natural
          played = take
        }
      }
      // A line this run has no take for yet lasts a guess, or the room to its mark; the layout asks
      // for its take, and runs again.
      const guessed = guess(text, speed)
      const length = known?.length ?? (room === undefined ? guessed : Duration.min(guessed, room))
      if (exact && known !== undefined && room !== undefined && Duration.isGreaterThan(length, room)) {
        return yield* refuse(
          "line",
          `"${key}" says "${text}" in ${seconds(length)} s, and its mark is ${seconds(room)} s from now: it would start ${seconds(Duration.subtract(length, room))} s before now; say it sooner, cut words or move the mark, or have it said faster with end: { by: mark }`,
        )
      }
      // On its mark, it starts as long before it as it lasts; otherwise now.
      const end = exact && mark !== undefined ? mark : Moment.add(here, length)
      const start = exact && mark !== undefined ? Moment.subtract(mark, length) : here
      // Its envelopes may name its start and its end, which follows its take: without one yet, its
      // end is where its points let it be nearest the guess, and they're checked again with the take.
      const opens = new Map([["start", Duration.zero]])
      const ends =
        known === undefined ? placeable([line.gain, line.pan, ...levelsOf(line.filters)], "end", opens, length) : length
      const placement = yield* placementOf(
        `"${key}" says "${text}"`,
        `"${text}"`,
        line,
        new Map([...opens, ["end", ends]]),
      )
      if (known === undefined) {
        recorder.film.requests.set(take, {
          voice: key,
          implementation,
          line: {
            text: spoken,
            ...(pronounced.length === 0 ? {} : { parts }),
            ...(speed === undefined ? {} : { speed }),
            ...(intensity === undefined ? {} : { intensity }),
            ...(direction === undefined ? {} : { direction }),
          },
        })
      }
      const caption = line.caption === false ? undefined : (line.caption ?? text)
      const record: OpenLine = {
        voice: key,
        ...(options.speaker === undefined ? {} : { speaker: options.speaker }),
        text,
        ...(spoken === text ? {} : { said: spoken }),
        ...(pronounced.length === 0
          ? {}
          : {
              pronounced: pronounced.map(({ written: word, alias, ipa }) => ({
                word,
                ...(alias === undefined ? {} : { alias }),
                ...(ipa === undefined ? {} : { ipa }),
              })),
            }),
        ...(caption === undefined || caption.length === 0 ? {} : { caption }),
        ...(implementation.language === undefined ? {} : { language: implementation.language }),
        start,
        end,
        take: played,
        ...(pace === undefined ? {} : { fitted: Number(pace.toFixed(4)) }),
        ...placement,
        ...(through === undefined ? {} : { group: through.name }),
      }
      recorder.lines.push(record)
      const { stop: cut, ended } = yield* startPlayback(record, start, end)
      const said: Voice.Said = { start, end, stop: cut, ended }
      if (line.wait === false) return said
      // Waited on by the shot it's said in: if the line runs past the shot's length, that's what ran over.
      const inShot = recorder.shots.filter(({ outcome }) => outcome === "running").at(-1)
      if (inShot !== undefined) recorder.waited.set(record, inShot)
      yield* ended.pipe(Effect.onInterrupt(() => cut))
      return said
    })
    const toLayer = <E = never, R = never>(
      build:
        | Voice.Implementation<Voice.Acting, unknown>
        | Effect.Effect<Voice.Implementation<Voice.Acting, unknown>, E, R>,
    ): Layer.Layer<Self, E, Exclude<R, Scope.Scope>> => Replay.cast(Base, build)
    const voice = Object.assign(Base, {
      [StripTypeId]: "voice" as const,
      speaker: options.speaker,
      acts: options.acts ?? [],
      gain: options.gain ?? 1,
      pan: options.pan ?? 0,
      filters: options.filters ?? [],
      through: options.through,
      say,
      toLayer,
    })
    return voice
  }

const seconds = (duration: Duration.Duration) => Number((Duration.toMillis(duration) / 1000).toFixed(3))

// How many times faster than its voice a line is said to be done by its mark, at most.
const fastest = 1.25

// What a take's quiet is under, as the film trims one: -40 dBFS.
const quiet = 0.01

interface Heard {
  readonly sampleRate: number
  readonly channels: ReadonlyArray<Float32Array>
  /** Its samples up to its last sound: all of them when it's quiet throughout. */
  readonly samples: number
}

const heardTakes = new WeakMap<Take, Heard>()

/** A take's samples and how many of them last until its last sound, on whichever channel. */
const heardOf = (take: Take): Heard | undefined => {
  const known = heardTakes.get(take)
  if (known !== undefined) return known
  const read = Wav.read(take.wav)
  if (read === undefined) return undefined
  const whole = read.channels.reduce((longest, samples) => Math.max(longest, samples.length), 0)
  let last = whole - 1
  while (last >= 0 && read.channels.every((samples) => Math.abs(samples[last] ?? 0) <= quiet)) last--
  const heard = { ...read, samples: last < 0 ? whole : last + 1 }
  heardTakes.set(take, heard)
  return heard
}

/**
 * The first `from` samples of a take as `samples` of them, said faster without changing its pitch
 * when they're fewer, as WSOLA squeezes one, and faded over its last 5 ms, where it's cut.
 */
const shape = ({ channels, sampleRate }: Heard, from: number, samples: number): Take => {
  const cut = channels.map((channel) => channel.slice(0, from))
  const made = samples === from ? cut : stretch(cut, samples, sampleRate)
  const fade = Math.min(samples, Math.round(0.005 * sampleRate))
  for (const channel of made) {
    for (let index = 0; index < fade; index++) {
      const at = samples - fade + index
      channel[at] = (channel[at] ?? 0) * (0.5 + 0.5 * Math.cos((Math.PI * (index + 1)) / fade))
    }
  }
  return { wav: Wav.pcm16(made, sampleRate), length: Duration.seconds(samples / sampleRate) }
}

/** How long a line lasts before its take is said: about two and a half words a second. */
const guess = (text: string, speed: number | undefined) => {
  const words = text.split(/\s+/).filter((word) => word.length > 0).length
  const pace = speed !== undefined && Number.isFinite(speed) && speed > 0 ? speed : 1
  return Duration.seconds((0.4 + words / 2.5) / pace)
}
