import type * as Component from "effect/ui/Component"
import * as Cause from "effect/Cause"
import type * as Moment from "./moment.ts"
import * as Exit from "effect/Exit"
import * as Function from "effect/Function"
import * as Pipeable from "effect/Pipeable"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"
import * as Easing from "./easing.ts"
import { type Drawn, type H, transitionView } from "./effect-ui/elements.ts"
import type { Provided } from "./effect-ui/shared.ts"
import type { ViewReads } from "./effect-ui/vocabulary.ts"
import { type TransitionDrawer, transitionDrawerOf } from "./internal/film-render.ts"
import type { ReadsOnly } from "./internal/reads.ts"
import { type Bound, boundOf, hasBound, setBound } from "./internal/transition-bound.ts"

/**
 * The key that marks a transition value, for `isTransition`.
 *
 * @category symbols
 */
export const TypeId = "~corte/Transition" as const

type Given = Provided | Component.Shared<"CutProvider">

const strictMake = { disableChecks: true, parseOptions: { onExcessProperty: "error" } } as const

/**
 * One frame of a transition: the outgoing shot's picture, the incoming shot's picture, and how far
 * across the transition this frame is.
 *
 * `outgoing` and `incoming` are full-frame drawings (sized to `Video.Size`). Wrap them in
 * `h.group` or `h.layer` to clip, transform, mask, fade or filter them, place them inside
 * a named input of `h.pixels.source`, or place them more than once (for split or echo
 * effects). They are passed on `frame` rather than single-use slots so a transition can place each
 * shot zero, one or many times.
 *
 * @category models
 */
export interface Frame {
  /** The outgoing shot's picture, sized to the frame, with its shot overlays. */
  readonly outgoing: Drawn<never>
  /** The incoming shot's picture, sized to the frame, with its shot overlays. */
  readonly incoming: Drawn<never>
  /**
   * Progress across the transition after easing, sampled on the film's frame grid. Overshooting
   * curves can move below 0 or past 1, so clamp values passed to properties such as `clip` width.
   */
  readonly progress: number
}

/**
 * A transition ready to pass to `Film.shot(..., { transition })`: its name, how long it lasts
 * centred on the cut (`over`, kept as `Moment.PictureSpan` until `Film.shot` validates it so factories
 * never throw), and its easing. A frame count straddles the cut, with an odd
 * frame on the incoming side. Pipeable, so
 * `Transition.iris("0.6 seconds").pipe(Transition.easing(Easing.easeOut))` overrides its easing without
 * repeating its props.
 *
 * @category models
 */
export interface Transition extends Pipeable.Pipeable {
  readonly [TypeId]: typeof TypeId
  readonly name: string
  readonly over: Moment.PictureSpan
  readonly easing?: Easing.Easing | undefined
}

const isEasing = Schema.is(Easing.Easing)

class TransitionImpl extends Pipeable.Class implements Transition {
  readonly [TypeId]: typeof TypeId = TypeId
  readonly name: string
  readonly over: Moment.PictureSpan
  readonly easing?: Easing.Easing | undefined

  constructor(bound: Bound) {
    super()
    this.name = bound.name
    this.over = bound.over
    if (isEasing(bound.easing)) this.easing = bound.easing
    setBound(this, bound)
  }
}

const makeValue = (bound: Bound): Transition => new TransitionImpl(bound)

/**
 * Whether `u` is a transition value made by a `Transition.make` factory (or one of the built-in
 * transitions such as `Transition.fade("0.5 seconds")`).
 *
 * @category guards
 */
export const isTransition = (u: unknown): u is Transition => hasBound(u)

/**
 * Overrides the `easing` of `transition` for a cut: data-first or piped,
 * `Transition.iris("0.6 seconds").pipe(Transition.easing(Easing.easeOut))`.
 *
 * @category combinators
 */
export const easing: {
  (easing: Easing.Easing): (self: Transition) => Transition
  (self: Transition, easing: Easing.Easing): Transition
} = Function.dual(2, (self: Transition, easing: Easing.Easing): Transition => {
  const bound = boundOf(self)
  if (bound === undefined) return self
  return makeValue({ ...bound, easing })
})

type OptionalProps<Props> = undefined extends Props ? true : Record<never, never> extends Props ? true : false

/**
 * A transition factory returned by `Transition.make`: call it with a duration (and its `props`
 * when it takes any) to produce a `Transition` for `Film.shot(..., { transition })`.
 *
 * @category models
 */
export type Factory<Props> =
  OptionalProps<Props> extends true
    ? (over: Moment.PictureSpan, props?: Props) => Transition
    : (over: Moment.PictureSpan, props: Props) => Transition

// A view takes props only when its Schema has fields.
const hasFields = (schema: Schema.Top) => {
  const ast = schema.ast
  return !SchemaAST.isObjects(ast) || ast.propertySignatures.length > 0 || ast.indexSignatures.length > 0
}

/**
 * Defines a transition between two shots as a pure Effect UI view, taking its `name` first (as
 * `Pixels.source` and `Mount.make` do) and a `Video.view`-shaped definition. Returns a callable
 * factory `(over, props?) => Transition` for `Film.shot(..., { transition })`.
 *
 * Its `view` receives `frame` (`{ outgoing, incoming, progress }`) and its decoded `props` (when
 * `props` is given) and returns any `Video` tree: clipped or transformed groups, masked layers,
 * filters, graphics drawn across the seam, or a SkSL shader via `h.pixels.source`.
 * `progress` sits on `frame` alongside the two pictures because it is specific to each transition
 * frame, while film-wide state (`Video.Time`, `Video.Fonts`, `Video.Size` and `Cut.Cut`) is read
 * through `reads` as in any view.
 *
 * `progress` is linear by default so multi-phase choreography and springs don't double-ease; pass
 * `easing` here as a default or override it per cut with `Transition.easing`. Props with
 * constructor defaults (`Schema.withConstructorDefault`) may be omitted, as in `Pixels.source`.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Easing, Film, Scene, Transition, Video } from "corte-video"
 *
 * const BandWipe = Transition.make("BandWipe", {
 *   props: Schema.Struct({ color: Scene.Color }),
 *   reads: { size: Video.Size },
 *   easing: Easing.easeInOut,
 *   view: (h, { outgoing, incoming, progress }, { color }) => {
 *     const { width, height } = h.reads.size
 *     const x = Math.max(0, Math.min(1, progress)) * width
 *     return h.group.geometry({ width: "fill", height: "fill" }).children(
 *       outgoing,
 *       h.group.style({ clip: { x: 0, y: 0, width: x, height } }).children(incoming),
 *       h.rect.geometry({ at: { x, y: 0 }, anchor: { x: "center", y: "start" }, width: 40, height }).style({ fill: color }),
 *     )
 *   },
 * })
 *
 * const A = Video.view({ name: "A", view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#111" }) })
 * const B = Video.view({ name: "B", view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#EEE" }) })
 *
 * export const timeline = Effect.gen(function* () {
 *   yield* Film.shot(A, Effect.sleep("2 seconds"))
 *   yield* Film.shot(B, Effect.sleep("2 seconds"), { transition: BandWipe("0.6 seconds", { color: "#E63946" }) })
 * })
 * ```
 *
 * @category constructors
 */
export function make<const Name extends string, const SR extends ViewReads = Record<never, never>, R = never>(
  name: Name extends "" ? "a transition's name must not be empty" : Name,
  options: {
    readonly props?: undefined
    /** The shared values it reads: `Video.Time`, `Video.Fonts`, `Video.Size` and `Cut.Cut`. */
    readonly reads?: SR | undefined
    /** Default easing applied to `progress` when not overridden with `Transition.easing` (`Easing.linear` by default). */
    readonly easing?: Easing.Easing | undefined
    readonly view: (h: H & Component.SharedHelpers<SR>, frame: Frame) => Drawn<never, R>
  } & ReadsOnly<
    Exclude<R | Component.SharedRequirements<SR>, Given>,
    "a transition's view reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut",
    "a transition's view needs no service and no atom: give it what it needs as props"
  >,
): (over: Moment.PictureSpan) => Transition
export function make<
  const Name extends string,
  S extends Schema.Codec<unknown, unknown>,
  const SR extends ViewReads = Record<never, never>,
  R = never,
>(
  name: Name extends "" ? "a transition's name must not be empty" : Name,
  options: {
    /** The props passed as the second argument when calling the transition. Constructor defaults may be omitted. */
    readonly props: S
    /** The shared values it reads: `Video.Time`, `Video.Fonts`, `Video.Size` and `Cut.Cut`. */
    readonly reads?: SR | undefined
    /** Default easing applied to `progress` when not overridden with `Transition.easing` (`Easing.linear` by default). */
    readonly easing?: Easing.Easing | undefined
    readonly view: (h: H & Component.SharedHelpers<SR>, frame: Frame, props: S["Type"]) => Drawn<never, R>
  } & ReadsOnly<
    Exclude<R | Component.SharedRequirements<SR>, Given>,
    "a transition's view reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut",
    "a transition's view needs no service and no atom: give it what it needs as props"
  >,
): Factory<S["~type.make.in"]>
// The overloads check what the view reads and its props' type; past them, it reads only what every
// transition has above it, and its props travel through its Schema.
export function make<Props, const SR extends ViewReads = Record<never, never>>(
  name: string,
  options:
    | {
        readonly props?: undefined
        readonly reads?: SR | undefined
        readonly easing?: Easing.Easing | undefined
        readonly view: (h: H & Component.SharedHelpers<SR>, frame: Frame) => Drawn<never, unknown>
      }
    | {
        readonly props: Schema.Codec<Props, unknown>
        readonly reads?: SR | undefined
        readonly easing?: Easing.Easing | undefined
        readonly view: (h: H & Component.SharedHelpers<SR>, frame: Frame, props: Props) => Drawn<never, unknown>
      },
): (over: Moment.PictureSpan, ...args: ReadonlyArray<unknown>) => Transition {
  const defaultEasing = options.easing
  let drawer: TransitionDrawer
  if (options.props !== undefined) {
    const { props: schema, view: draw } = options
    drawer = transitionDrawerOf(
      transitionView({
        name,
        props: schema,
        ...(options.reads === undefined ? {} : { reads: options.reads }),
        view: (h, frame, props) => draw(h, frame, props),
      }),
      schema,
    )
  } else {
    const { view: draw } = options
    drawer = transitionDrawerOf(
      transitionView({
        name,
        props: Schema.Struct({}),
        ...(options.reads === undefined ? {} : { reads: options.reads }),
        view: (h, frame) => draw(h, frame),
      }),
      Schema.Struct({}),
    )
  }
  const propsSchema = options.props
  const hasProps = propsSchema !== undefined
  const needsProps = propsSchema !== undefined && hasFields(propsSchema)
  const acceptsUndefined = propsSchema !== undefined && Schema.is(propsSchema)(undefined)
  const definition = {}
  const encodeProps = (value: unknown, explicit: boolean): Result.Result<unknown, string> => {
    if (!needsProps || propsSchema === undefined) return Result.succeed({})
    const input =
      value === undefined && !acceptsUndefined && (SchemaAST.isObjects(propsSchema.ast) || !explicit) ? {} : value
    let made: unknown
    try {
      made = propsSchema.make(input, strictMake)
    } catch {
      made = input
    }
    const encoded = Schema.encodeUnknownExit(Schema.toCodecJson(propsSchema))(made, { onExcessProperty: "error" })
    return Exit.isSuccess(encoded)
      ? Result.succeed(encoded.value)
      : Result.fail(
          `The props given the transition "${name}" don't encode with its Schema: ${Cause.pretty(encoded.cause)}`,
        )
  }
  return (over: Moment.PictureSpan, ...args: ReadonlyArray<unknown>): Transition => {
    const props = hasProps ? args[0] : undefined
    const explicit = hasProps && args.length >= 1
    return makeValue({
      name,
      over,
      ...(defaultEasing === undefined ? {} : { easing: defaultEasing }),
      definition,
      encodeProps,
      props,
      explicit,
      drawer,
    })
  }
}
