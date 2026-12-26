import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import { type Nest, NestTypeId } from "./nest.ts"
import * as FilmTime from "./scheduler.ts"
import * as Rate from "../time/rate.ts"
import {
  InShot,
  now as filmNow,
  describeTempo,
  isTempo,
  makeNestRecorder,
  makeRecorder,
  type Recorder,
  registerNest,
  refuse,
  type Request,
  type Take,
  Timeline,
} from "./timeline.ts"
import { type Layout, InvalidValueError } from "./timing.ts"
import * as Wav from "@corte/runtime/Wav"
import * as Replay from "../speech/replay.ts"
import * as Moment from "../moment.ts"
import * as Scene from "../scene.ts"
import { Tempo } from "../tempo.ts"
import {
  WaitsOutsideError,
  WaitsForeverError,
  TooLongError,
  StuckError,
  InterruptedError,
  UnsaidError,
  TakesKeepChangingError,
  LayoutError,
  fail,
} from "./errors.ts"
import { settle, neverEnds } from "./settle.ts"

/** The longest a film lays out. */
const longest = Moment.makeUnsafe("6 hours")

/** How much may happen at one instant before the timeline is taken for stuck. */
const tasksPerInstant = 100_000

// As with file discovery, distinguish a film that needs another measurement
// from a changing script that never uses what it just requested.
const maxStalledRuns = 8
const maxTakeRuns = 100_000

/**
 * Lays a film out: runs its timeline in film time, synchronously, and returns when every shot and
 * sound starts and ends. It runs on corte's own clock, scheduler and random generator, whatever the
 * caller's are: a layout depends only on the film, seeded, the same every time. What the timeline
 * needs besides is provided around it, built before film time starts.
 *
 * What a timeline may do, and what it can't count on:
 *
 * - `Effect.sleep` moves film time, not the wall's, and `Clock` reads film time. `Random` is seeded,
 *   the same on every layout.
 * - A wait on the real world, a file, a request or a promise, never ends in film time: the layout
 *   fails with `WaitsOutsideError`, naming the shot it waited in.
 * - `Film.prepare` reads files for `Assets.info`, `Footage.play`, `Sound.play` and `Sound.loop` between runs.
 *   With `Film.layout` alone, provide the loaded files through `Assets.Assets` before layout.
 * - The timeline runs again with each new batch of recordings. An explicit `Voice.take`
 *   waits for the recording before the timeline can branch on it. Eight runs without
 *   using more of the requested takes fail with `TakesKeepChangingError`.
 *   What it places, shots, sounds and lines, is kept from the last run only; anything else it does,
 *   a counter, a log, a write, happens once a run.
 * - So what the timeline needs from outside is prepared before it, in a Layer around it (with
 *   `Film.provide` in a film), built once, and read in the timeline as a service.
 *
 * Give `{ fps: 24 }` for a timeline that counts picture frames. `Film.make` supplies
 * the rate itself. To revise the rate of a frame-counted edit, run its timeline again.
 *
 * @category laying out
 */
export const layout = <E, R>(
  timeline: Effect.Effect<void, E, R>,
  options?: { readonly fps: number },
): Effect.Effect<Layout, LayoutError | Exclude<E, InvalidValueError>, Exclude<Exclude<R, Scope.Scope>, Timeline>> =>
  Effect.gen(function* () {
    let fps: Moment.FrameRate | undefined
    if (options !== undefined) {
      const rate = Schema.decodeOption(Moment.FrameRate)(options.fps)
      if (Option.isNone(rate)) {
        return yield* fail(new InvalidValueError({ what: "shot", detail: Rate.problem(options.fps) }))
      }
      fps = rate.value
    }
    const { layout } = yield* run(timeline, fps)
    return layout
  })

// Lays a film out, and keeps what draws each of its shots, for `Film.make`. A line lasts as
// long as its take, which its voice says between runs: a run that meets lines without takes guesses
// how long they last, and the layout asks for them and runs the timeline again, until one meets none.
export const run = Effect.fnUntraced(function* <E, R, Failure = never>(
  timeline: Effect.Effect<void, E, R>,
  fps: Moment.FrameRate | undefined,
  read?: (provisional: boolean) => Effect.Effect<boolean, Failure>,
) {
  const context = yield* Effect.context<Exclude<Exclude<R, Scope.Scope>, Timeline>>()
  const session = yield* Replay.Session
  const takes = new Map<string, Take>(session?._tag === "Replay" ? session.takes : undefined)
  let progress = 0
  let stalled = 0
  for (let round = 1; ;) {
    const recorder = makeRecorder(yield* Scope.make(), takes, fps)
    const outcome = runCut(timeline, context, recorder)
    // A file may be chosen by the duration of a line. Discard requests
    // made with guessed durations and discover them again with the takes.
    const { requests } = recorder.film
    if (read !== undefined && (yield* read(requests.size > 0))) continue
    // A run that met every take is the layout; so is one that can't be a film whatever its takes, so
    // a voice isn't asked for takes for nothing. What a run refused after a line it met without its
    // take may be the guess's, timed from it: say the takes and run again.
    if (requests.size === 0 || final(recorder, outcome)) return yield* finish(recorder, outcome, context)
    const used = recorder.film.usedTakes.size
    stalled = used > progress ? 0 : stalled + 1
    progress = Math.max(progress, used)
    if (stalled >= maxStalledRuns || round === maxTakeRuns) {
      return yield* fail(
        new TakesKeepChangingError({ runs: round, lines: [...requests.values()].map(({ line }) => line.text) }),
      )
    }
    yield* sayRequested(requests, takes)
    round++
  }
})

// Whether what a run found wrong is wrong whatever its takes: a clash or a value found across the film,
// or one refused before any line met without its take started, so not timed from a guess.
const final = <E>(recorder: Recorder, outcome: FilmTime.Outcome<void, E>) => {
  if (recorder.clash !== undefined || recorder.invalid !== undefined) return true
  if (outcome._tag !== "Done" || Exit.isSuccess(outcome.exit)) return false
  const refused = Cause.findErrorOption(outcome.exit.cause)
  if (Option.isNone(refused) || !(refused.value instanceof InvalidValueError)) return false
  const at = refused.value.at
  // A nest timed from a guess may have moved anything after it: a placement's bounds, the film's cuts.
  if (recorder.guessedInNests) return false
  return at !== undefined && (recorder.firstGuess === undefined || Moment.isGreaterThan(recorder.firstGuess, at))
}

// A cut runs from its own zero, outside any shot that called it. Its finalizers see how
// it ended, and its own clock, scheduler and seed take precedence over the caller's.
const runCut = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  context: Context.Context<Exclude<Exclude<R, Scope.Scope>, Timeline>>,
  recorder: Recorder,
) =>
  FilmTime.run(
    (inFilmTime) =>
      program.pipe(
        Effect.onExit((exit) => Scope.close(recorder.scope, exit)),
        Effect.provideService(Scope.Scope, recorder.scope),
        Effect.provideService(Timeline, recorder),
        Effect.provideService(InShot, undefined),
        inFilmTime,
        Effect.provideContext(context),
      ),
    {
      seed: recorder.nest === undefined ? "corte/Film" : `corte/Film/${recorder.nest}`,
      limit: longest,
      tasksPerInstant,
      onStop: () => {
        recorder.runningAtStop = recorder.shots.filter(({ outcome }) => outcome === "running")
      },
    },
  )

// Keep 30 ms before and 150 ms after speech above -40 dBFS, whichever channel it is on.
const speechTrim = { beforeSeconds: 0.03, afterSeconds: 0.15 }

// Asks each voice for the takes a run met without, all of a voice's at once, and keeps them.
const sayRequested = Effect.fnUntraced(function* (requests: ReadonlyMap<string, Request>, takes: Map<string, Take>) {
  // By voice, each cast once: an implementation two voices share says each one's lines apart.
  const groups = new Map<string, Array<[string, Request]>>()
  for (const entry of requests) {
    const asked = groups.get(entry[1].voice)
    if (asked === undefined) groups.set(entry[1].voice, [entry])
    else asked.push(entry)
  }
  for (const asked of groups.values()) {
    const [first] = asked
    if (first === undefined) continue
    const { voice, implementation } = first[1]
    const unsaid = (lines: ReadonlyArray<string>, cause: unknown) =>
      new LayoutError({ reason: new UnsaidError({ voice, lines, cause }) })
    const wavs = yield* implementation.speak(asked.map(([, { line }]) => line)).pipe(
      Effect.mapError((cause) =>
        unsaid(
          asked.map(([, { line }]) => line.text),
          cause,
        ),
      ),
    )
    for (const [index, [key, { line }]] of asked.entries()) {
      // Without the silence around it, unless its voice keeps its takes whole: a line starts when
      // it's said, and its caption lasts as long as the take the film keeps.
      const said = wavs[index]
      const take =
        said === undefined ? undefined : Wav.measure(said, implementation.trim === false ? undefined : speechTrim)
      if (take === undefined || take.samples === 0) {
        const message =
          said === undefined
            ? "its voice said nothing for it"
            : take === undefined
              ? "its voice's take isn't a WAV corte reads: 16-bit PCM or 32-bit float samples, at a sample rate above 0, as Speech.wav writes"
              : "its voice's take has no samples"
        return yield* unsaid([line.text], new Error(message))
      }
      takes.set(key, take)
    }
  }
})

// How a timeline that ran to its end ended: an operation given a value no film can keep, which the
// timeline didn't catch, fails the layout with it as the reason.
function surface<A, E>(exit: Exit.Exit<A, E>): Effect.Effect<A, LayoutError | Exclude<E, InvalidValueError>>
function surface<A>(exit: Exit.Exit<A, unknown>): Effect.Effect<A, unknown> {
  return Effect.catchIf(
    exit,
    (error): error is InvalidValueError => error instanceof InvalidValueError,
    (error) => fail(error),
  )
}

// The shot a timeline that stopped waiting was in: the latest started of those still running when
// film time stopped it, before stopping interrupted them; not one that returned, failed or was cut
// short before, even at that moment.
const waitedIn = (recorder: Recorder): string | undefined => recorder.runningAtStop.at(-1)?.key

// Resolve how the timeline ran, leaving its program's exit for the caller to handle.
const timelineExit = <A, E>(
  recorder: Recorder,
  outcome: FilmTime.Outcome<A, E>,
): Effect.Effect<Exit.Exit<A, E>, LayoutError["reason"]> =>
  Match.valueTags(outcome, {
    Done: ({ exit }) =>
      Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
        ? Effect.fail(new InterruptedError())
        : Effect.succeed(exit),
    Waiting: ({ at }) => {
      const shot = waitedIn(recorder)
      return Effect.fail(new WaitsOutsideError({ at, ...(shot === undefined ? {} : { shot }) }))
    },
    Forever: ({ at }) => Effect.fail(neverEnds(recorder, at) ?? new WaitsForeverError({ at })),
    TooLong: ({ at }) => Effect.fail(neverEnds(recorder, at) ?? new TooLongError({ at })),
    Stuck: ({ at }) => Effect.fail(new StuckError({ at })),
  })

// A run that met every line's take: how it ended, checked, and what it recorded, settled.
const finish = Effect.fnUntraced(function* <E, R>(
  recorder: Recorder,
  outcome: FilmTime.Outcome<void, E>,
  context: Context.Context<Exclude<Exclude<R, Scope.Scope>, Timeline>>,
) {
  const exit = yield* timelineExit(recorder, outcome).pipe(Effect.mapError((reason) => new LayoutError({ reason })))
  yield* surface(exit)
  // A film provided a tempo has it from the start, whether or not its timeline asked for it.
  const tempo = Context.getOption(context, Tempo)
  if (recorder.tempo.length === 0 && Option.isSome(tempo)) {
    const { bpm, beatsPerBar } = tempo.value
    if (isTempo(tempo.value)) recorder.tempo.push({ at: Moment.zero, bpm, beatsPerBar })
    else if (recorder.invalid === undefined) {
      recorder.invalid = new InvalidValueError({
        what: "tempo",
        detail: `A tempo of ${describeTempo(tempo.value)} isn't one a film can keep`,
      })
    }
  }
  const timing = yield* settle(recorder)
  const { film } = recorder
  // Workers replay the edit, including decisions based on takes that were never played.
  const takes = new Map<string, Uint8Array>()
  for (const key of film.usedTakes) {
    const take = film.takes.get(key)
    if (take !== undefined) takes.set(key, take.wav)
  }
  const laidOut: Layout = {
    timing,
    views: film.views,
    keys: film.keys,
    sounds: film.soundsByName,
    takes,
    nests: new Map([...film.nests].map(([name, { size, timing: nested }]) => [name, { size, timing: nested }])),
  }
  return {
    layout: laidOut,
    drawers: recorder.drawers,
    overlayDrawers: recorder.overlayDrawers,
    transitionDrawers: recorder.transitionDrawers,
    footage: film.footage,
    nests: film.nests,
  }
})

/**
 * What a nest is drawn at: its size, both sides at once, as `Video.Size` is.
 *
 * @category models
 */
export interface NestOptions {
  /** Its own width and height, in whole pixels: its shots' views read it in `Video.Size`. */
  readonly size: Scene.Viewport
}

const isNestName = Schema.is(Scene.AssetId)

/**
 * Lays `program` out as a cut of its own, and returns it as footage the film plays with
 * `Footage.play` and draws with `h.video.clip`, as often as it likes: a split screen, a grid, a
 * replay, a picture in a picture, a screen in a 3D scene.
 *
 * It takes no film time: the film's timeline goes on at the moment it called `Film.nest`. The
 * program runs from its own zero, on the film's rules: `Effect.sleep` moves its time, `Film.now`
 * reads it, each `Film.shot` it starts is a shot of the nest, and `Film.overlay` started outside a
 * shot draws over it. It starts with the tempo in effect where it's called, and its `Random` is
 * seeded by its name. It's laid out whole there, so it can't wait on the film's timeline. When it
 * can't be laid out, it fails as a film does, with a `LayoutError`, whose `nest` is its name.
 *
 * - **Its name** is required. In the timeline, code passes the nest by value; outside it there's no
 *   value to pass, so the name finds it: `Film.nestOf(prepared, name)`, `--nest name`, what tools
 *   print and what errors name.
 *   It's a valid asset id, `^[\w-]+$`, and no video, sound or other nest of the film has it.
 * - **Its size** is required, as a film's is: its shots' views read it in `Video.Size`.
 * - **Its sound** is mixed once, alone, in its own time, as a film's is: its groups, voices, fades
 *   and master's inserts are its own. Each placement plays that mix, a stem for each role, as a clip
 *   of footage plays a video's sound: from its in point, at its rate, through its own gain, pan,
 *   fades and filters, each stem out as its role, under the film's changes to that role.
 *   Its captions are the film's where a placement plays its lines.
 * - **Its value**: what the program returns, in the nest's own time. A moment of it, a shot's start
 *   it marked, is turned into the film's by the placement that plays it: `placed.at(nest.value.mark)`.
 * - **Its keys**: shot keys are the nest's own, so one program can be nested twice.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Film, Footage, Video } from "corte-video"
 *
 * const Card = Video.view({
 *   name: "Card",
 *   view: (h) => h.group.style({ fill: "#222" }),
 * })
 *
 * // One edit in two halves of the frame, the right one at half speed and silent.
 * const Split = Video.view({
 *   name: "Split",
 *   props: Schema.Struct({ left: Footage.Clip, right: Footage.Clip }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { left, right } = h.props
 *     return h.group
 *       .row()
 *       .children(
 *         h.video.clip(left, h.reads.time).geometry({ width: "fill", height: "fill" }),
 *         h.video.clip(right, h.reads.time).geometry({ width: "fill", height: "fill" }),
 *       )
 *   },
 * })
 *
 * export const timeline = Effect.gen(function* () {
 *   const edit = yield* Film.nest("edit", Film.shot(Card, Effect.sleep("4 seconds")), {
 *     size: { width: 960, height: 1080 },
 *   })
 *   yield* Film.shot(
 *     Split,
 *     Effect.gen(function* () {
 *       const left = yield* Footage.play(edit)
 *       const right = yield* Footage.play(edit, { length: "4 seconds", rate: 0.5, gain: 0 })
 *       yield* Film.until(left.end)
 *       return { left, right }
 *     }),
 *   )
 * })
 * ```
 *
 * @category constructors
 */
export const nest = <A, E, R>(
  name: string,
  program: Effect.Effect<A, E, R>,
  options: NestOptions,
): Effect.Effect<Nest<A>, E | InvalidValueError | LayoutError, Exclude<Exclude<R, Scope.Scope>, Timeline> | Timeline> =>
  Effect.gen(function* () {
    if (!isNestName(name)) {
      return yield* refuse(
        "nest",
        `A nest is named "${name}": a name is letters, digits, "_" and "-", as an asset id is, such as "recap"`,
      )
    }
    const parent = yield* Timeline
    const size = { width: options.size.width, height: options.size.height }
    if (!isSide(size.width) || !isSide(size.height)) {
      return yield* refuse(
        "nest",
        `The nest "${name}" is ${size.width} by ${size.height}: a size is whole pixels above 0 on both sides`,
      )
    }
    const at = yield* filmNow
    // The tempo in effect here is the nest's from its zero: the film's, or the one it was provided,
    // which the film records only once it's laid out.
    const provided = yield* Effect.context<Exclude<Exclude<R, Scope.Scope>, Timeline>>()
    const given = Option.filter(Context.getOption(provided, Tempo), isTempo)
    const current =
      parent.tempo.filter((change) => Moment.isLessThanOrEqualTo(change.at, at)).at(-1) ?? Option.getOrUndefined(given)
    const tempo = current === undefined ? [] : [{ at: Moment.zero, bpm: current.bpm, beatsPerBar: current.beatsPerBar }]
    const context =
      current !== undefined && Option.isSome(Context.getOption(provided, Tempo))
        ? Context.add(provided, Tempo, { bpm: current.bpm, beatsPerBar: current.beatsPerBar })
        : provided
    const recorder = makeNestRecorder(parent, name, yield* Scope.make(), tempo)
    const outcome = runCut(program, context, recorder)
    // A nest timed from a guess makes the cut that laid it out guessed too, whatever it ends in.
    if (recorder.guessedInNests || recorder.firstGuess !== undefined) {
      parent.guessedInNests = true
    }
    const exit = yield* timelineExit(recorder, outcome).pipe(
      Effect.mapError((reason) => new LayoutError({ nest: name, reason })),
    )
    // What the program failed with is the film's to handle, as a shot's is.
    const value = yield* exit
    const timing = yield* settle(recorder).pipe(
      Effect.mapError(({ reason }) => new LayoutError({ nest: name, reason })),
    )
    registerNest(parent, {
      name,
      at,
      size,
      timing,
      drawers: recorder.drawers,
      overlayDrawers: recorder.overlayDrawers,
      transitionDrawers: recorder.transitionDrawers,
    })
    const made: Nest<A> = { [NestTypeId]: NestTypeId, name, size, length: Moment.toDuration(timing.end), value }
    return made
  }).pipe(Effect.withSpan("Film.nest"))

const isSide = (side: number) => Number.isSafeInteger(side) && side > 0
