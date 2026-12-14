import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Span from "@corte/runtime/Span"
import * as Moment from "../moment.ts"
import { type Now, since } from "./clock.ts"

// A simulation advances a state at a fixed step from the moment of the film it starts at and keeps
// what each step wrote, so a frame reads the steps either side of its moment and nothing else: drawn
// alone, in any order, on any thread, it comes out the same.

/**
 * What a simulation steps: `write` puts the state's numbers into `into`, as many as the simulation's
 * `values`, and `advance` moves the state on by one step of `seconds`. `write` runs once at the
 * start and once after every `advance`. The state is the stepper's own: nothing else reads or
 * changes it, and the simulation keeps only what `write` wrote.
 *
 * @category simulation
 */
export interface Stepper {
  readonly write: (into: Float32Array) => void
  readonly advance: (seconds: number) => void
}

/**
 * What `simulate` takes: how many steps a second, for how long, how many numbers each step writes,
 * and what starts a stepper, given the moment of the film it starts at. The stepper's resources
 * live in the simulation's own `Scope`, closed once its last step is written.
 *
 * @category simulation
 */
export interface SimulationOptions<E = never, R = never> {
  /** Steps a second, a whole number from 1 to 10,000. A multiple of the film's frame rate puts a step on every frame. */
  readonly rate: number
  /** How long it runs from its start. Read past it, it holds its last step. */
  readonly length: Moment.Span
  /** How many numbers each step writes. */
  readonly values: number
  readonly start: (at: Moment.Moment) => Effect.Effect<Stepper, E, R>
}

/**
 * A simulation's steps, made once and read at any moment. It starts at `start`, the moment of the
 * film the timeline ran it at, and its last step is at `end`. `records` holds `steps + 1` records of
 * `values` numbers, the start's first; it is shared by every reader, so read it and never write it.
 *
 * @category simulation
 */
export interface Simulation {
  readonly start: Moment.Moment
  readonly end: Moment.Moment
  readonly rate: number
  readonly steps: number
  readonly values: number
  readonly records: Float32Array
}

/**
 * A step wrote a number that isn't finite: the state blew up. `value` is its place in the record,
 * and `at` the moment of the film of that step.
 *
 * @category errors
 */
export class SimulationError extends Schema.TaggedError<SimulationError>("corte/Animation/SimulationError")(
  "SimulationError",
  { step: Schema.Int, at: Moment.Moment, value: Schema.Int },
) {
  override get message(): string {
    return `The simulation's step ${this.step}, at ${Moment.toSeconds(this.at)} s, wrote a number that isn't finite at value ${this.value}: shorten the step with a higher rate, or calm what pushes the state`
  }
}

// About 1 GiB of records: past it, a film needs a shorter simulation, a lower rate or fewer values.
const maxRecords = 2 ** 28

const mistake = (message: string): never => {
  throw new Cause.IllegalArgumentError(`Animation.simulate: ${message}`)
}

/**
 * Steps a state at a fixed rate for `length`, and keeps what each step wrote: a flock, a rope, a
 * chain of springs, anything that has to remember how it got where it is. Run it in the timeline:
 * it starts at the moment of the film it runs at, as a sound played there does, so wait first for
 * one that starts later. Read it in any view with `Animation.sample` at the view's moment, whichever
 * shot it is in: a frame reads the steps either side and nothing else, so it comes out the same
 * drawn alone, out of order, on another thread or twice. It steps again each time the timeline
 * runs. Whatever is random in it takes a seed, as `Animation.random` does.
 *
 * Fails with `SimulationError` on the first step that writes a number that isn't finite.
 *
 * ```ts
 * import { Animation, Film, Video } from "corte-video"
 * import { Effect } from "effect"
 *
 * // A weight on a spring, let go a unit below where it rests.
 * const spring = Animation.simulate({
 *   rate: 240,
 *   length: "4 seconds",
 *   values: 1,
 *   start: () => Effect.sync(() => {
 *     let [offset, speed] = [1, 0]
 *     return {
 *       write: (into) => into.set([offset]),
 *       advance: (seconds) => {
 *         speed += (-40 * offset - 1.2 * speed) * seconds
 *         offset += speed * seconds
 *       },
 *     }
 *   }),
 * })
 *
 * const Weight = (bounce: Animation.Simulation) =>
 *   Video.view({
 *     name: "Weight",
 *     reads: { time: Video.Time },
 *     view: (h) => {
 *       const [offset = 0] = Animation.sample(bounce, h.reads.time)
 *       return h.group
 *         .style({ fill: "#F4EFE6" })
 *         .children(h.rect.geometry({ at: { x: 900, y: 480 + 200 * offset }, width: 120, height: 120 }).style({ fill: "#202020" }))
 *     },
 *   })
 *
 * export default Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       const bounce = yield* spring
 *       yield* Film.shot(Weight(bounce), { length: "4 seconds" })
 *     }),
 * })
 * ```
 *
 * @category simulation
 */
export const simulate = <E, R>(
  options: SimulationOptions<E, R>,
): Effect.Effect<Simulation, E | SimulationError, Exclude<R, Scope.Scope>> =>
  Effect.scoped(
    Effect.flatMap(
      Effect.zip(
        Effect.sync(() => plan(options)),
        filmNow,
      ),
      ([{ steps, step }, start]) => run(options, start, steps, step),
    ),
  )

// The film's clock, which counts film time while a timeline runs. Outside one, it's the wall clock:
// a moment no film has.
const filmNow = Effect.map(Clock.currentTimeNanos, (nanos) =>
  Option.getOrElse(Moment.fromFlicks(Number((nanos * 7056n + (nanos < 0n ? -5000n : 5000n)) / 10_000n)), () =>
    mistake("run it in a film's timeline, where it starts at the moment it runs"),
  ),
)

const after = (start: Moment.Moment, seconds: number) =>
  Moment.fromFlicksUnsafe(start.flicks + Math.round(seconds * Moment.flicksPerSecond))

// A mistake in the options is a mistake in the code: it dies, saying what to write.
const plan = ({ rate, values, length }: SimulationOptions<unknown, unknown>) => {
  if (!(Number.isSafeInteger(rate) && rate >= 1 && rate <= 10_000)) {
    mistake(`give a rate of whole steps a second from 1 to 10000, not ${rate}`)
  }
  if (!(Number.isSafeInteger(values) && values >= 1)) mistake(`give a whole number of values above 0, not ${values}`)
  const seconds = Span.read(length, "Animation.simulate length") / Moment.flicksPerSecond
  if (!(seconds > 0)) mistake("give it a length above 0")
  // The last step reaches the length or just past it, so every moment of it is between two steps.
  const steps = Math.ceil(seconds * rate - 1e-9)
  if ((steps + 1) * values > maxRecords) {
    mistake(
      `${steps + 1} records of ${values} values is more than ${maxRecords} numbers: shorten it, lower the rate or write fewer values`,
    )
  }
  return { steps, step: 1 / rate }
}

const run = <E, R>(
  { rate, values, start: stepping }: SimulationOptions<E, R>,
  start: Moment.Moment,
  steps: number,
  step: number,
) =>
  Effect.flatMap(stepping(start), (stepper) =>
    Effect.suspend(() => {
      const records = new Float32Array((steps + 1) * values)
      for (let index = 0; index <= steps; index++) {
        if (index > 0) stepper.advance(step)
        const into = records.subarray(index * values, (index + 1) * values)
        stepper.write(into)
        const wrong = into.findIndex((value) => !Number.isFinite(value))
        if (wrong >= 0) {
          return Effect.fail(new SimulationError({ step: index, at: after(start, index / rate), value: wrong }))
        }
      }
      return Effect.succeed<Simulation>({ start, end: after(start, steps / rate), rate, steps, values, records })
    }),
  )

/**
 * Where a moment falls among a simulation's steps: the step at or before it and how far it is
 * toward the next, from 0 up to 1. Its start shows on the frame it falls in, as a shot's does, and
 * before it is the start; past its last step, the last.
 */
export const position = (simulation: Pick<Simulation, "start" | "rate" | "steps">, now: Now) => {
  const along = Math.min(Math.max(since(now, simulation.start) * simulation.rate, 0), simulation.steps)
  // At the endpoint read the last state directly. A custom interpolator may hold
  // the earlier state all the way up to the next step.
  const step = Math.floor(along)
  return { step, toward: along - step }
}

/**
 * A simulation's numbers at the view's moment, `values` of them: each a straight line between the
 * steps either side, so a moment between frames, as a shutter or slow motion asks for, reads between
 * steps too. Its start shows on the frame it falls in; before it, it reads the start, and past its
 * end, its last step. Write what can't be read on a straight line so it can, an angle that keeps
 * turning past 360 rather than one that wraps round, or read `records` at the steps either side.
 * Pass `into` to fill an array of your own.
 *
 * @category simulation
 */
export const sample = (simulation: Simulation, now: Now, into?: Float32Array): Float32Array => {
  const { values, records } = simulation
  const out = into ?? new Float32Array(values)
  if (out.length < values) mistake(`give Animation.sample an array of at least ${values} values`)
  const { step, toward } = position(simulation, now)
  const from = step * values
  const to = Math.min(step + 1, simulation.steps) * values
  for (let value = 0; value < values; value++) {
    const a = records[from + value] ?? 0
    const b = records[to + value] ?? 0
    out[value] = a + (b - a) * toward
  }
  return out
}
