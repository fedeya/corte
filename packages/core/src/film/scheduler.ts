import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Random from "effect/Random"
import * as Scheduler from "effect/Scheduler"
import * as Moment from "../moment.ts"

// Runs an Effect in film time, synchronously: a Clock whose sleeps wake only when this runner says,
// and a Scheduler whose tasks run only when it flushes them. Everything ready runs before time moves;
// time moves to the earliest wake-up, in whole flicks; nothing waits on the real world. A fiber that
// waits on anything else, a file, a request, a timer of the host, never resumes here, so a timeline
// that needs one ends `Waiting`, the same way every time.

/**
 * Waits until what else wakes at this instant of film time has run, as what reads the film's state
 * at an instant, a beat line, must see a change made at it from any part of the timeline. Outside
 * film time, it returns at once.
 */
export const EndOfInstant = Context.Reference<Effect.Effect<void>>("corte/internal/EndOfInstant", {
  defaultValue: () => Effect.void,
})

interface Wake {
  readonly at: number
  readonly order: number
  readonly resume: () => void
  cancelled: boolean
}

export type Outcome<A, E> =
  | { readonly _tag: "Done"; readonly exit: Exit.Exit<A, E> }
  /** Something outside film time was awaited, and nothing in it is left to move time. */
  | { readonly _tag: "Waiting"; readonly at: Moment.Moment }
  /** A sleep with no end: an infinite Duration, or one past what a moment holds. */
  | { readonly _tag: "Forever"; readonly at: Moment.Moment }
  /** Still running at the limit. */
  | { readonly _tag: "TooLong"; readonly at: Moment.Moment }
  /** More work at one instant than the limit: a loop that never lets time move. */
  | { readonly _tag: "Stuck"; readonly at: Moment.Moment }

export interface Options {
  /** Seeds `Random`, so the same timeline lays out the same way. */
  readonly seed: string
  /** How long a film may last. */
  readonly limit: Moment.Moment
  /** How many tasks may run at one instant before the run is stuck. */
  readonly tasksPerInstant: number
  /** Called when a timeline that can't finish is stopped, before it's interrupted: what's running then still is. */
  readonly onStop?: (() => void) | undefined
}

const nanosPerFlick = 1e9 / Moment.flicksPerSecond

/**
 * Runs `make`'s Effect in film time. `make` gets `inFilmTime`, which gives an Effect film time's
 * clock, scheduler and seeded random generator: apply it innermost, around the timeline itself, so
 * they win over any the caller's context provides further out, such as a test's `TestClock`.
 */
export const run = <A, E>(
  make: (inFilmTime: <X, Y, Z>(effect: Effect.Effect<X, Y, Z>) => Effect.Effect<X, Y, Z>) => Effect.Effect<A, E>,
  options: Options,
): Outcome<A, E> => {
  let now = 0
  let order = 0
  // Sorted latest first, so the earliest pops from the end; ties wake in the order they slept.
  const wakes: Array<Wake> = []
  const tasks: Array<() => void> = []
  const dispatcher: Scheduler.SchedulerDispatcher = {
    scheduleTask: (task) => {
      tasks.push(task)
    },
    flush: () => {
      for (let task = tasks.shift(); task !== undefined; task = tasks.shift()) task()
    },
  }
  const scheduler: Scheduler.Scheduler = {
    executionMode: "sync",
    shouldYield: (fiber) => fiber.currentOpCount >= 2048,
    makeDispatcher: () => dispatcher,
  }
  const nanos = () => BigInt(Math.round(now * nanosPerFlick))
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => (now * nanosPerFlick) / 1e6,
    currentTimeMillis: Effect.sync(() => (now * nanosPerFlick) / 1e6),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: (duration) => {
      // A span past what a moment holds never ends, as an infinite one doesn't.
      const flicks = Duration.isFinite(duration)
        ? Option.match(Moment.make(duration), { onNone: () => Infinity, onSome: (span) => span.flicks })
        : Infinity
      return flicks > 0 ? Effect.suspend(() => wakeAt(now + flicks)) : Effect.void
    },
  }
  // Waits for film time to reach `at`: of the wakes at one instant, after the ones that slept first.
  const wakeAt = (at: number) =>
    Effect.callback<void>((resume) => {
      const wake: Wake = { at, order: order++, resume: () => resume(Effect.void), cancelled: false }
      let low = 0
      let high = wakes.length
      while (low < high) {
        const middle = (low + high) >>> 1
        const other = wakes[middle]
        if (other !== undefined && (other.at > wake.at || (other.at === wake.at && other.order > wake.order))) {
          low = middle + 1
        } else high = middle
      }
      wakes.splice(low, 0, wake)
      return Effect.sync(() => {
        wake.cancelled = true
      })
    })
  const at = () => Moment.fromFlicksUnsafe(now)
  // Runs what's ready now, up to the limit; false when the limit was passed. The count is the
  // instant's, across its wakes, so a loop that wakes at the instant it's at again is stuck too.
  let ran = 0
  let counting = now
  const flush = () => {
    if (counting !== now) {
      counting = now
      ran = 0
    }
    for (let task = tasks.shift(); task !== undefined; task = tasks.shift()) {
      task()
      if (++ran > options.tasksPerInstant) return false
    }
    return true
  }
  // Stops a timeline that can't finish, so its finalizers run, the film's and its shots', before
  // the run reports why: interrupted, it releases what it holds without waiting on film time.
  const stop = (outcome: Outcome<A, E>): Outcome<A, E> => {
    for (const wake of wakes) wake.cancelled = true
    options.onStop?.()
    fiber.interruptUnsafe()
    // The finalizers get the instant's whole budget again.
    ran = 0
    flush()
    return outcome
  }
  const fiber = Effect.runFork(
    make((effect) =>
      effect.pipe(
        Effect.provideService(Clock.Clock, clock),
        Effect.provideService(
          EndOfInstant,
          Effect.suspend(() => wakeAt(now)),
        ),
        Effect.provideService(Scheduler.Scheduler, scheduler),
        Random.withSeed(options.seed),
      ),
    ),
    { scheduler },
  )
  for (;;) {
    if (!flush()) return stop({ _tag: "Stuck", at: at() })
    const exit = fiber.pollUnsafe()
    if (exit !== undefined) return { _tag: "Done", exit }
    let next = wakes.pop()
    while (next?.cancelled === true) next = wakes.pop()
    if (next === undefined) return stop({ _tag: "Waiting", at: at() })
    if (!Number.isFinite(next.at)) return stop({ _tag: "Forever", at: at() })
    if (next.at > options.limit.flicks) return stop({ _tag: "TooLong", at: at() })
    now = next.at
    next.resume()
  }
}
