import * as Step from "./step.ts"
import * as StepGraph from "./step-graph.ts"
import * as Cause from "effect/Cause"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Animation from "@corte/core/Animation"
import * as Moment from "@corte/core/Moment"
import type { Uniform } from "@corte/core/Pixels"
import * as Video from "@corte/core/Video"
import { type Definition, type SimulationRead, maxPoints, stepAt } from "@corte/core/internal/space-engine"
import { type Bounds, Computed, type Run, type Size, snapshot } from "./computed.ts"
import {
  type BeforeCameras,
  type BoundedKeys,
  type Written,
  type Box,
  boundsIssue,
  countOf,
  identifier,
  type Known,
  type Layout,
  packed,
  type Sizes,
} from "./compute.ts"
import {
  type Empty,
  type Exact,
  extraIssue,
  type Fixed,
  inputIssue,
  noParams,
  type NoParams,
  type OutsideUpdate,
  type OutsideCompute,
  type Params,
  paramsIssue,
  paramsOf,
  type ValuesWith,
  type GivenValue,
  type GivenValues,
  type WithRun,
} from "./shader.ts"
import { type Grid, type Grids, isComputedIn, isGrid, isGrids, isList, type List } from "./data.ts"
import { type DistanceBinding, distanceParams, distanceValues, readDistance } from "./distance-input.ts"
import { type Code, link } from "./wgsl.ts"
import { slotsOfType, uniforms } from "./engine/computes.ts"

// A simulation steps a state on the GPU at a fixed rate from the moment the timeline runs it. Its
// state at step n follows from its program, its parameters, its count and its attributes alone, so
// a frame reads it at its own moment, in any order, on any thread: the renderer steps forward from
// the nearest state it kept. The timing is an `Animation.simulate` of the parameters, step by step.

type Declared<Z extends Sizes> = {
  readonly [K in keyof Z]: { readonly size: Z[K]; readonly bounds?: Box<Z[K]> }
}
/** Each attribute's column, which a run holds for its whole length. */
type Held<A extends Layout> = { readonly [K in keyof A]: Float32Array | ReadonlyArray<number> }
/** Each parameter: a value, or a function of the moment of each step that gives it. */
type Following<P> = { readonly [K in keyof P]: P[K] | ((now: Video.Now) => P[K]) }
/** A run's options. Its count follows from its attributes when it has any. */
type RunOptions<A extends Layout> = (keyof A extends never
  ? { readonly count: number }
  : { readonly count?: number }) & {
  /** Steps a second, a whole number from 1 to 10,000: a multiple of the frame rate puts a step on every frame. */
  readonly rate: number
  /** How long it runs from its start. Read past it, it holds its last step. */
  readonly length: Moment.Span
}
const RunOf = Symbol.for("corte/Space/Simulation/run")

/** What a run is: its program, the table of its parameters, its count and its attributes. */
interface Made {
  readonly program: Definition
  /** The parameters at a step, as the program reads them. */
  readonly paramsAt: (step: number) => Readonly<Record<string, Uniform>>
  readonly fieldsAt: (step: number) => Pick<SimulationRead, "distanceFields">
  readonly table: Float32Array
  readonly count: number
  readonly attributes: Readonly<Record<string, Float32Array>>
  readonly bounds: Readonly<Record<string, Bounds>>
  readonly data: Readonly<Record<string, Grid | Grids | List>>
}

// The value `.simulate` makes. Films see it as the `Simulation` interface: only `.simulate` makes one.
class Recording<Z extends Sizes, B extends keyof Z> implements Simulation<Z, B> {
  declare readonly "~bounded": Readonly<Record<B, true>>
  declare readonly "~state": Z
  readonly name: string
  readonly start: Moment.Moment
  readonly end: Moment.Moment
  readonly rate: number
  readonly steps: number
  readonly count: number
  readonly [RunOf]: Made

  constructor(run: Made, timing: Pick<Animation.Simulation, "start" | "end" | "rate" | "steps">) {
    this.name = run.program.name
    this.start = timing.start
    this.end = timing.end
    this.rate = timing.rate
    this.steps = timing.steps
    this.count = run.count
    this[RunOf] = run
  }
}

/**
 * A simulation the timeline ran: `count` elements whose state the GPU steps `rate` times a second,
 * from `start`, the moment of the film the timeline ran it at, to `end`, its last step. Read it in
 * a Space view with `Space.sample`. Nothing is stepped when the timeline runs it: the renderer
 * steps what a frame reads, and the same run gives the same state at the same moment whatever was
 * drawn before.
 *
 * @category models
 */
export interface Simulation<Z extends Sizes = Sizes, B extends keyof Z = never> {
  /** State fields with declared bounds, available to Space.density. */
  readonly "~bounded": Readonly<Record<B, true>>
  /** The fields of its state and their sizes, as its program declares them. */
  readonly "~state": Z
  readonly name: string
  readonly start: Moment.Moment
  readonly end: Moment.Moment
  readonly rate: number
  readonly steps: number
  readonly count: number
}

const isRun = Schema.is(Schema.instanceOf(Recording))

// A mistake in a run's options is a mistake in the code: it dies, saying what to write, as
// `Animation.simulate`'s do.
const mistake = (name: string, message: string): never => {
  throw new Cause.IllegalArgumentError(`${name}.simulate: ${message}`)
}

/**
 * A program the GPU runs to carry each of a population's elements from one step to the next:
 * rain that falls and respawns, sparks that bounce, a flock that steers by its neighbours, a rope
 * of beads. Declare its `state`, each field's size and, for one that places or sizes points, its
 * `bounds`. Give it an initial state and a rule for taking one step.
 *
 * - `init` writes `output`, which starts at zero, for each element: state 0.
 * - A WGSL `update` writes `output`, which starts at `state`, the element's last state: the next step.
 *   `stateAt(i)` reads another element's last state. An index past the last fails the frames
 *   from the step that read it, naming the step.
 *   Each element writes only its own state and reads only the last one, so whatever it reads,
 *   no two elements race.
 * - A function as `update` builds a graph of `Space.compute` calls once. It receives
 *   `state`, `attributes`, `params`, `count`, `deltaTime`, `time` and `step` as symbolic inputs
 *   for `.with`. Each call reads complete columns from its dependencies. Use `elements(n)`
 *   for a fixed intermediate population with no other symbolic input.
 * - Return exactly the state fields. Each can be a matching column or a `Space.wgsl` expression.
 *   Interpolate columns of the simulation's population to read the current element. All expressions
 *   read the previous state and run together when writing the next state. `step` and `count` are
 *   `u32`. Both `time` (elapsed seconds) and `deltaTime` (seconds per step, `1 / rate`) are `f32`.
 *   The WGSL compiler checks the expression's result type.
 *   Only the returned state survives a step.
 * - `between`, optional, writes `output` for a moment between two steps from `before`, `after`
 *   and `input.toward`, from 0 up to 1. Without it, each field is blended in a straight line, as
 *   `Animation.sample` does. Write one to keep a jump, such as a drop that respawns at the top:
 *   `output = select(after, before, ...)`. A moment on a step reads the step itself.
 *
 * Each block reads `input.index` (from 0), `input.count`, `input.step` (the step being written,
 * 0 in `init`), `input.time` (its seconds since the start), `input.deltaTime` (seconds per step),
 * `params` at that step and its element's `attributes`. `random(index, seed)` gives a number
 * from 0 up to 1 for two `u32`s.
 *
 * Write each block with `Space.wgsl`. A block reads whole grids and lists of numbers by
 * interpolating a `Space.input`'s reads, as `Space.shader`'s do: an obstacle's distance field
 * (`${obstacle.sample}(p)`), a path (`${path.load}(i)`), a table of colors. Shared code comes in
 * through `Space.declare`. A read past a list's end fails the frames from the step that read it.
 * A simulation runs before any camera draws, so it reads no pictures or camera passes.
 *
 * Up to eight state fields of 1 to 4 floats, and three attributes. Run it in the timeline with
 * `.simulate(values)`: `values` holds its parameters, attributes and inputs by name, and the run's
 * `count` (which its attributes give when it has any), `rate` and `length`, in one object. The run
 * reads its inputs for its whole length. It starts at the moment the
 * timeline runs it, as `Animation.simulate` and `Physics.simulate` do. A parameter may be a
 * function of the moment of each step that gives it, sampled once a step, as Physics' moving
 * bodies are: an umbrella the rain parts around, a wind that rises with the music. `now.age`
 * counts from the run's start and `now.fps` is the step rate: write what has to match the
 * picture on `now.at`, or on marks, so a run that starts before its shot still agrees with it.
 * Read it with `Space.sample` in any Space view. A mistake in the options or the parameters dies
 * in the timeline with what to write; a state that blows up fails the frame that reads it,
 * naming the field and the step.
 *
 * ```ts
 * import { Film, Space, Video } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * // Drops fall from a sheet of sky, speed up and start again at the top when they reach the ground.
 * const Rain = Space.simulation("Rain", {
 *   params: Schema.Struct({ seed: Schema.Finite, wind: Schema.Finite }),
 *   state: {
 *     position: { size: 3, bounds: { low: [-6, 0, -6], high: [6, 8, 6] } },
 *     velocity: { size: 3 },
 *   },
 *   init: Space.wgsl`
 *     let s = u32(params.seed);
 *     output.position = vec3f(random(input.index, s) * 12.0 - 6.0, random(input.index, s + 1u) * 8.0, random(input.index, s + 2u) * 12.0 - 6.0);
 *     output.velocity = vec3f(0.0, -4.0, 0.0);`,
 *   update: Space.wgsl`
 *     output.velocity = state.velocity + vec3f(params.wind, -9.8, 0.0) * input.deltaTime;
 *     output.position = state.position + output.velocity * input.deltaTime;
 *     if (output.position.y < 0.0) {
 *       output.position = vec3f(state.position.x, 8.0, state.position.z);
 *       output.velocity = vec3f(0.0, -4.0, 0.0);
 *     }
 *     output.position = clamp(output.position, vec3f(-6.0, 0.0, -6.0), vec3f(6.0, 8.0, 6.0));`,
 *   // A drop that started again is drawn where it is, not on a line from the ground to the sky.
 *   between: Space.wgsl`
 *     let respawned = after.position.y > before.position.y;
 *     output.position = select(mix(before.position, after.position, input.toward), after.position, respawned);
 *     output.velocity = after.velocity;`,
 * })
 *
 * const Storm = (rain: Space.Simulation<{ position: 3; velocity: 3 }>) =>
 *   Space.view({
 *     name: "Storm",
 *     reads: { time: Video.Time },
 *     view: (h) => {
 *       const drops = Space.sample(rain, h.reads.time)
 *       return h.world
 *         .camera({ position: [0, 3, 12], target: [0, 3, 0], projection: { kind: "perspective", fov: 40 } })
 *         .children(h.points.geometry({ positions: drops.position, diameter: 0.03 }))
 *     },
 *   })
 *
 * export default Film.make({
 *   video: { width: 1280, height: 720, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       const rain = yield* Rain.simulate({ seed: 4, wind: 0.6, count: 50_000, rate: 120, length: "6 seconds" })
 *       const View = Storm(rain)
 *       const Shot = Video.view({ name: "Shot", view: (h) => h.space(View(h, {})) })
 *       // The shot lasts as long as the rain does: lengthen the rain and the shot follows.
 *       yield* Film.shot(Shot, Film.until(rain.end))
 *     }),
 * })
 * ```
 *
 * @also gpu particles
 * @category constructors
 */
export const simulation = <
  S extends Params = NoParams,
  const Z extends Sizes = Sizes,
  const A extends Layout = Empty,
  IR = never,
  UR = never,
  BR = never,
  const Next extends Step.Next<Z> = Step.Columns<Z, never>,
  const D extends object = object,
>(
  name: string,
  options: {
    readonly params?: S & { readonly Type: { readonly [K in keyof S["fields"]]-?: Uniform } }
    readonly attributes?: A & Fixed<A> & { readonly count?: never }
    readonly state: Declared<Z> & Known<Z> & D
    readonly init: Code<IR> & BeforeCameras<IR> & OutsideUpdate<IR>
    readonly update:
      | (Code<UR> & BeforeCameras<UR> & OutsideCompute<UR>)
      | ((step: Step.Step<NoInfer<Z>, NoInfer<A>, S["Type"]>) => Next & Step.ExactKeys<Z, Next>)
    readonly between?: Code<BR> & BeforeCameras<BR> & OutsideUpdate<BR>
  },
) => {
  const schema = options.params ?? noParams
  const params = paramsOf(schema)
  const attributes = Object.entries(options.attributes ?? {}).map(([key, { size }]) => ({
    name: key,
    step: "instance" as const,
    size,
  }))
  const declared: Readonly<Record<string, { readonly size: Size; readonly bounds?: Bounds }>> = options.state
  const state = Object.entries(declared).map(([key, { size }]) => ({ name: key, size }))
  const composition =
    typeof options.update === "function"
      ? StepGraph.prepare(Step.build<Z, A, S["Type"]>(name, state, attributes, params, options.update))
      : undefined
  const linked = link(name, {
    init: options.init,
    update: typeof options.update === "function" ? undefined : options.update,
    between: options.between,
    ...composition?.blocks,
  })
  const graph = composition?.graph?.(linked.blocks)
  const between = linked.blocks["between"]
  const extras = [
    ...linked.inputs.flatMap((input) => (input.kind === "distance" ? distanceParams(input.name) : [])),
    ...(composition?.params ?? []),
  ]
  const misplaced =
    extras.length &&
    link(name, { init: options.init, between: options.between }).inputs.some((input) => input.kind === "distance")
  const program: Definition = {
    name,
    params: [...params, ...extras],
    ...linked.program,
    ...(attributes.length ? { attributes } : {}),
    simulation: {
      state,
      init: linked.blocks["init"] ?? "",
      update: linked.blocks["update"] ?? "",
      ...(graph && { graph }),
      ...(between === undefined ? {} : { between }),
    },
  }
  const encode = Schema.encodeUnknownResult(schema)
  const invalid = [
    ...params.map(([key]) => key),
    ...attributes.map(({ name: key }) => key),
    ...state.map((s) => s.name),
  ].find((key) => !identifier.test(key))
  const named = [
    ...params.map(([key]) => key),
    ...attributes.map(({ name: key }) => key),
    ...linked.inputs.map(({ name: key }) => key),
  ]
  const known = [...named, "count", "rate", "length"]
  const twice = named.find((key, i) => named.indexOf(key) !== i || extras.some(([slot]) => key === slot))
  const shape = !name.trim()
    ? "give the simulation a name"
    : linked.issue !== undefined
      ? linked.issue
      : misplaced
        ? "read a signed distance field in update, where the two poses of a step are known"
        : twice !== undefined
          ? `${twice} names two things: give each parameter, attribute and input its own name`
          : invalid !== undefined
            ? `give "${invalid}" a WGSL identifier starting with a letter`
            : state.length === 0 || state.length > 8
              ? "declare one to eight state fields, each with its size"
              : attributes.length > 3
                ? "use up to three attributes: compute what else an element needs in init"
                : [...attributes, ...state].some(({ size }) => ![1, 2, 3, 4].includes(size))
                  ? "give each attribute and state field a size from 1 to 4"
                  : named.some((key) => ["count", "rate", "length"].includes(key))
                    ? `"count", "rate" and "length" are a run's own options: give the parameter, attribute or input another name`
                    : undefined
  const bounds: Record<string, Bounds> = {}
  for (const [key, { size, bounds: box }] of Object.entries(declared)) {
    if (box === undefined || shape !== undefined) continue
    const wrong = boundsIssue(key, size, box, "state")
    if (wrong === undefined) {
      bounds[key] = { low: Array.from(box.low, Math.fround), high: Array.from(box.high, Math.fround) }
    }
  }
  const boundsWrong = Object.entries(declared)
    .map(([key, { size, bounds: box }]) => (box === undefined ? undefined : boundsIssue(key, size, box, "state")))
    .find((wrong) => wrong !== undefined)
  // A row of the table: a vec4 a parameter, colors in linear light, as the GPU reads them.
  const row = (
    values: GivenValues,
    extra: Readonly<Record<string, Uniform>>,
    step: number,
    count: number,
    rate: number,
  ): ReadonlyArray<number> => {
    const made = schema.make(values, { disableChecks: true })
    const wrong = paramsIssue(params, made, encode)
    if (wrong !== undefined) return mistake(name, wrong)
    // No update runs at step zero. A compute may require a strictly positive
    // step or time. Leave its slots zeroed on the init row of a moving table.
    const init = step === 0 && composition !== undefined
    return uniforms(
      init ? program.params.slice(0, program.params.length - composition.params.length) : program.params,
      { ...made, ...extra, ...(init ? {} : composition?.values(made, step, count, rate)) },
      (message) => new Cause.IllegalArgumentError(`${name}.simulate: ${message}`),
    )
  }
  return {
    name,
    /**
     * Runs the simulation from the moment the timeline runs it, for `length`, `rate` steps a
     * second, over `count` elements or the elements its attributes hold. `values` holds its
     * parameters, attributes and inputs by name. A parameter may be a function of each step's
     * moment (`now.age` seconds since the start, `now.at` the moment of the film) that gives it.
     * Read the run with `Space.sample`.
     */
    simulate<
      const V extends WithRun<
        ValuesWith<Following<S["~type.make.in"]>, IR | UR | BR | Step.Needs<Next>, Held<A>>,
        RunOptions<A>
      >,
    >(
      values: V &
        Exact<
          WithRun<ValuesWith<Following<S["~type.make.in"]>, IR | UR | BR | Step.Needs<Next>, Held<A>>, RunOptions<A>>,
          V
        >,
    ): Effect.Effect<Simulation<Z, Extract<BoundedKeys<D>, keyof Z>>> {
      return Effect.suspend(() => {
        if (shape !== undefined) return mistake(name, shape)
        if (boundsWrong !== undefined) return mistake(name, boundsWrong)
        const given: Readonly<Record<string, GivenValue | Moving | Duration.Duration>> = values
        const extra = extraIssue(name, given, known)
        if (extra !== undefined) return mistake(name, extra)
        const givenCount = given["count"]
        const rate = given["rate"]
        const length = lengthOf(given["length"])
        if (typeof rate !== "number") {
          return mistake(name, "give rate, the steps a second, a whole number from 1 to 10,000")
        }
        if (Option.isNone(length)) {
          return mistake(name, 'give length, how long it runs, in words such as "6 seconds" or as a Duration')
        }
        const counted = typeof givenCount === "number" ? givenCount : undefined
        const count = counted ?? countOf(attributes, given)
        if (!Number.isInteger(count) || count < 0 || count > maxPoints) {
          return mistake(
            name,
            counted === undefined && attributes.length > 0
              ? `attributes.${attributes[0]?.name} doesn't say how many elements there are: give it ${attributes[0]?.size} numbers an element, or give count`
              : `count is ${count}: give a whole number of elements from 0 to ${maxPoints}`,
          )
        }
        const held: Record<string, Float32Array> = {}
        for (const { name: key, size } of attributes) {
          const column = given[key]
          if (!packed(column)) return mistake(name, `give ${key} an array of numbers, ${size} an element`)
          if (column.length !== count * size) {
            return mistake(name, `${key} holds ${column.length} numbers for ${count} elements: give ${size} an element`)
          }
          const copy = snapshot(column)
          const at = copy.findIndex((value) => !Number.isFinite(value))
          if (at >= 0) return mistake(name, `${key}[${at}] is ${column[at]}: give finite GPU numbers`)
          held[key] = copy
        }
        const data: Record<string, Grid | Grids | List> = {}
        const distances = new Map<string, DistanceBinding>()
        for (const input of linked.inputs) {
          const value = given[input.name]
          if (input.kind === "distance") {
            const binding = readDistance(value)
            if (Result.isFailure(binding)) {
              return mistake(
                name,
                `give ${input.name} a field from Space.distanceField and an optional rigid placement. ${binding.failure.message}`,
              )
            }
            distances.set(input.name, binding.success)
            data[input.name] = binding.success.field
            continue
          }
          const wrong = inputIssue(input, value, true)
          if (wrong !== undefined) return mistake(name, wrong)
          if (!isGrid(value) && !isGrids(value) && !isList(value)) continue
          // A run keeps what it reads from its start: the numbers are the run's own, not a frame's.
          if (isComputedIn(value)) {
            return mistake(
              name,
              `${input.name} is a Space.compute output, which a frame computes: give a simulation numbers it holds`,
            )
          }
          data[input.name] = value
        }
        // A row of the table: a vec4 a parameter's column, one at least.
        const width =
          Math.max(
            program.params.reduce((all, [, type]) => all + slotsOfType(type), 0),
            1,
          ) * 4
        // Each parameter's value at a step: its own, or what its function of the moment gives.
        const following =
          composition?.moving ||
          params.some(([key]) => typeof given[key] === "function") ||
          Array.from(distances.values()).some(({ placement }) => typeof placement === "function")
        const at = (start: Moment.Moment, step: number): GivenValues => {
          const now = following ? nowAt({ start, rate }, length.value, step) : undefined
          return Object.fromEntries(
            params.flatMap(([key]) => {
              const value = given[key]
              // A length is a run's, never a parameter's.
              if (!(key in given) || Duration.isDuration(value)) return []
              // Without a moment, no parameter follows one.
              if (isMoment(value)) return now === undefined ? [] : [[key, value(now)]]
              return [[key, value]]
            }),
          )
        }
        const writeRow = (start: Moment.Moment, step: number) => {
          const now = following && distances.size ? nowAt({ start, rate }, length.value, step) : undefined
          const extra: Record<string, Uniform> = {}
          for (const [key, binding] of distances) {
            Object.assign(
              extra,
              distanceValues(key, binding, now, (message) => mistake(name, message)),
            )
          }
          return row(at(start, step), extra, following ? step : 1, count, rate)
        }
        const fixed = following ? undefined : writeRow(Moment.zero, 0)
        return Animation.simulate({
          rate,
          length: length.value,
          values: width,
          start: (began) =>
            Effect.sync(() => {
              let index = 0
              return {
                write: (into: Float32Array) => {
                  if (fixed !== undefined) return into.set(fixed)
                  into.set(writeRow(began, index))
                },
                advance: () => {
                  index++
                },
              }
            }),
        }).pipe(
          Effect.map((timing) => {
            // Parameters that don't change are one row, which every step reads.
            const table = fixed === undefined ? timing.records : timing.records.slice(0, width)
            const paramsAt = (step: number) => schema.make(at(timing.start, step), { disableChecks: true })
            // Read the exact pose recorded for the GPU, without calling a motion function again.
            const fields = Array.from(distances, ([name, { field }]) => {
              const { cells, low, high, cellSize, margin } = field
              const bytes = cells[0] * cells[1] * cells[2] * Float32Array.BYTES_PER_ELEMENT
              const [pose] = distanceParams(name)
              const before = program.params.slice(
                0,
                program.params.findIndex(([key]) => key === pose?.[0]),
              )
              const offset = 4 * before.reduce((sum, [, type]) => sum + slotsOfType(type), 0)
              return { info: { name, cells, low, high, cellSize, margin, bytes }, offset }
            })
            const fieldsAt = (step: number) =>
              fields.length === 0
                ? {}
                : {
                    distanceFields: fields.map(({ info, offset }) => {
                      const start = (fixed === undefined ? step * width : 0) + offset
                      return { ...info, pose: Array.from(table.subarray(start, start + 12)) }
                    }),
                  }
            return new Recording<Z, Extract<BoundedKeys<D>, keyof Z>>(
              { program, paramsAt, fieldsAt, table, count, attributes: held, bounds, data },
              timing,
            )
          }),
          // A parameter that isn't finite died with what to write before a step could take it.
          Effect.orDie,
        )
      })
    },
  }
}

// A step's moment as a parameter function reads it: seconds since the run's start, at its rate.
const nowAt = (timing: Pick<Animation.Simulation, "start" | "rate">, length: Moment.Span, step: number) => {
  const age = step / timing.rate
  const moment = Moment.fromFlicksUnsafe(timing.start.flicks + Math.round(age * Moment.flicksPerSecond))
  return Video.makeNow({ age, fps: timing.rate, length, at: moment })
}

const stepSummary = (program: Definition, count: number) => {
  const graph = program.simulation?.graph
  if (!graph) return {}
  return {
    graph: {
      temporaryBytes: (graph.fixed + graph.stride * count) * Float32Array.BYTES_PER_ELEMENT,
      calls: graph.passes.map((pass) => ({
        program: pass.name,
        count: pass.count ?? count,
        dependencies: pass.dependencies,
        ...(pass.neighbors ? { neighbors: pass.neighbors } : {}),
        ...(pass.transfer ? { transfer: pass.transfer } : {}),
      })),
    },
  }
}

const fromWords = Schema.decodeUnknownOption(Schema.DurationFromString)
/** A run's length as given: a `Duration`, or words such as `"6 seconds"`. */
const lengthOf = (value: GivenValue | Moving | Duration.Duration): Option.Option<Duration.Duration> =>
  Duration.isDuration(value) ? Option.some(value) : fromWords(value)

/** A parameter's value as a function of each step's moment. */
type Moving = (now: Video.Now) => Uniform
/** Whether a parameter's value is a function of the moment. */
const isMoment = (value: GivenValue | Moving | Duration.Duration): value is Moving => typeof value === "function"

/**
 * A simulation's state at the view's moment: one `Space.Computed` for each field, to give a point
 * cloud, a `Space.shader` instance attribute or a `Space.compute` program. A moment between two
 * steps reads the program's `between` (each field blended in a straight line without one), and a
 * moment on a step reads the step, as `Animation.sample` does. Its start shows on the frame it
 * falls in; before it, it reads state 0, and past its end, its last step. Every view, shadow and
 * reflection of a shutter sample reads the same state.
 *
 * @category constructors
 */
export const sample = <Z extends Sizes, B extends keyof Z>(
  simulation: Simulation<Z, B>,
  now: Video.Now,
): Written<Z, B> => {
  if (!isRun(simulation)) {
    throw new Cause.IllegalArgumentError("Space.sample reads a simulation a program's .simulate ran in the timeline")
  }
  const made = simulation[RunOf]
  const { step, toward } = stepAt(simulation, now)
  const run: Run = {
    program: made.program,
    params: made.paramsAt(step),
    count: made.count,
    attributes: made.attributes,
    bounds: made.bounds,
    data: made.data,
    issue: undefined,
    simulation: {
      ...made.fieldsAt(step),
      ...stepSummary(made.program, made.count),
      table: made.table,
      rate: simulation.rate,
      steps: simulation.steps,
      step,
      toward,
    },
  }
  const state: Record<string, Computed> = {}
  for (const { name, size } of made.program.simulation?.state ?? []) state[name] = new Computed(run, name, size)
  if (!reads<Z, B>(made.program, state)) throw new TypeError(simulation.name + ": a field lost its size")
  return Object.freeze(state)
}

/** Whether `state` holds a column for every field the program declares, and nothing else. */
const reads = <Z extends Sizes, B extends keyof Z>(
  program: Definition,
  state: Readonly<Record<string, Computed>>,
): state is Written<Z, B> => {
  const fields = program.simulation?.state ?? []
  return fields.length === Object.keys(state).length && fields.every(({ name, size }) => state[name]?.size === size)
}
