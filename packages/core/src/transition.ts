import type * as Component from "effect/ui/Component"
import * as Cause from "effect/Cause"
import type * as Duration from "effect/Duration"
import * as Exit from "effect/Exit"
import * as Function from "effect/Function"
import * as Pipeable from "effect/Pipeable"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"
import * as Animation from "./animation.ts"
import { type Drawn, type H, transitionView } from "./effect-ui/elements.ts"
import type { Provided } from "./effect-ui/shared.ts"
import * as Vocabulary from "./effect-ui/vocabulary.ts"
import type { ViewReads } from "./effect-ui/vocabulary.ts"
import { type TransitionDrawer, transitionDrawerOf } from "./internal/film-render.ts"
import type { ReadsOnly } from "./internal/reads.ts"
import { type Bound, boundOf, hasBound, setBound } from "./internal/transition-bound.ts"
import * as Scene from "./scene.ts"

// A transition between two shots of a film: one primitive (`Transition.make`) that draws any
// Effect UI tree from `{ outgoing, incoming, progress }` (clips, transforms, masks, filters,
// overlays across the cut, or WGSL shaders via `h.pixels` + `h.texture`), and the six classic
// transitions built on top of it so any of them can be copied out and changed.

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
 * `h.texture` for WGSL shaders in `h.pixels`, or place them more than once (for split or echo
 * effects). They are passed on `frame` rather than single-use slots so a transition can place each
 * shot zero, one or many times.
 *
 * @category models
 */
export interface Frame {
  /** The outgoing shot's picture, sized to the frame, with its shot overlays (and its captions when `captions.over` is `"shot"`). */
  readonly outgoing: Drawn<never>
  /** The incoming shot's picture, sized to the frame, with its shot overlays (and its captions when `captions.over` is `"shot"`). */
  readonly incoming: Drawn<never>
  /**
   * Progress across the transition after easing: 0 to 1 for monotonic easings; overshooting
   * easings (`backIn`, `backOut`, `elasticOut`) can move below 0 or past 1, so clamp values passed
   * to non-negative properties such as `clip` width or `color.brightness`.
   */
  readonly progress: number
}

/**
 * A transition ready to pass to `Film.shot(..., { transition })`: its name, how long it lasts
 * centred on the cut (`over`, kept as `Duration.Input` until `Film.shot` validates it so factories
 * never throw), and its easing. Pipeable, so
 * `Transition.iris("0.6 seconds").pipe(Transition.easing("easeOut"))` overrides its easing without
 * repeating its props.
 *
 * @category models
 */
export interface Transition extends Pipeable.Pipeable {
  readonly [TypeId]: typeof TypeId
  readonly name: string
  readonly over: Duration.Input
  readonly easing?: Animation.EasingName | undefined
}

const isEasingName = Schema.is(Animation.EasingNames)

class TransitionImpl extends Pipeable.Class implements Transition {
  readonly [TypeId]: typeof TypeId = TypeId
  readonly name: string
  readonly over: Duration.Input
  readonly easing?: Animation.EasingName | undefined

  constructor(bound: Bound) {
    super()
    this.name = bound.name
    this.over = bound.over
    if (isEasingName(bound.easing)) this.easing = bound.easing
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
 * `Transition.iris("0.6 seconds").pipe(Transition.easing("easeOut"))`.
 *
 * @category combinators
 */
export const easing: {
  (easing: Animation.EasingName): (self: Transition) => Transition
  (self: Transition, easing: Animation.EasingName): Transition
} = Function.dual(2, (self: Transition, name: Animation.EasingName): Transition => {
  const bound = boundOf(self)
  if (bound === undefined) return self
  return makeValue({ ...bound, easing: name })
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
    ? (over: Duration.Input, props?: Props) => Transition
    : (over: Duration.Input, props: Props) => Transition

// A view takes props only when its Schema has fields.
const hasFields = (schema: Schema.Top) => {
  const ast = schema.ast
  return !SchemaAST.isObjects(ast) || ast.propertySignatures.length > 0 || ast.indexSignatures.length > 0
}

/**
 * Defines a transition between two shots as a pure Effect UI view, taking its `name` first (as
 * `Pixels.shader` and `Mount.make` do) and a `Video.view`-shaped definition. Returns a callable
 * factory `(over, props?) => Transition` for `Film.shot(..., { transition })`.
 *
 * Its `view` receives `frame` (`{ outgoing, incoming, progress }`) and its decoded `props` (when
 * `props` is given) and returns any `Video` tree: clipped or transformed groups, masked layers,
 * filters, graphics drawn across the seam, or a WGSL shader via `h.pixels` and `h.texture`.
 * `progress` sits on `frame` alongside the two pictures because it is specific to each transition
 * frame, while film-wide state (`Video.Time`, `Video.Fonts`, `Video.Size` and `Cut.Cut`) is read
 * through `reads` as in any view.
 *
 * `progress` is linear by default so multi-phase choreography and springs don't double-ease; pass
 * `easing` here as a default or override it per cut with `Transition.easing`. Props with
 * constructor defaults (`Schema.withConstructorDefault`) may be omitted, as in `Pixels.shader`.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Film, Scene, Transition, Video } from "corte-video"
 *
 * const BandWipe = Transition.make("BandWipe", {
 *   props: Schema.Struct({ color: Scene.Color }),
 *   reads: { size: Video.Size },
 *   easing: "easeInOut",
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
    /** Default easing applied to `progress` when not overridden with `Transition.easing` (`"linear"` by default). */
    readonly easing?: Animation.EasingName | undefined
    readonly view: (h: H & Component.SharedHelpers<SR>, frame: Frame) => Drawn<never, R>
  } & ReadsOnly<
    Exclude<R | Component.SharedRequirements<SR>, Given>,
    "a transition's view reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut",
    "a transition's view needs no service and no atom: give it what it needs as props"
  >,
): (over: Duration.Input) => Transition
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
    /** Default easing applied to `progress` when not overridden with `Transition.easing` (`"linear"` by default). */
    readonly easing?: Animation.EasingName | undefined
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
        readonly easing?: Animation.EasingName | undefined
        readonly view: (h: H & Component.SharedHelpers<SR>, frame: Frame) => Drawn<never, unknown>
      }
    | {
        readonly props: Schema.Codec<Props, unknown>
        readonly reads?: SR | undefined
        readonly easing?: Animation.EasingName | undefined
        readonly view: (h: H & Component.SharedHelpers<SR>, frame: Frame, props: Props) => Drawn<never, unknown>
      },
): (over: Duration.Input, ...args: ReadonlyArray<unknown>) => Transition {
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
  return (over: Duration.Input, ...args: ReadonlyArray<unknown>): Transition => {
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

// ---------------------------------------------------------------------------
// Catalog: the six classic transitions, each built with `Transition.make` so any of them can be
// copied out and changed, as `Foley`, `Futz` and `Look` are.
// ---------------------------------------------------------------------------

/**
 * Which side of the frame a wipe or slide enters from.
 *
 * @category models
 */
export const Edge = Schema.Literals(["left", "right", "top", "bottom"])
export type Edge = typeof Edge.Type

const Positive = Schema.Finite.check(Schema.isGreaterThan(0))

const resolveCoord = (value: Scene.Coordinate, span: number): number =>
  typeof value === "number" ? value : (Number(value.slice(0, -1)) / 100) * span

/**
 * Crossfades the incoming shot over the outgoing one, eased in and out by default.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Transition, Video } from "corte-video"
 *
 * const A = Video.view({ name: "A", view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#111" }) })
 * const B = Video.view({ name: "B", view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#EEE" }) })
 *
 * export const timeline = Effect.gen(function* () {
 *   yield* Film.shot(A, Effect.sleep("2 seconds"))
 *   yield* Film.shot(B, Effect.sleep("2 seconds"), { transition: Transition.fade("0.5 seconds") })
 * })
 * ```
 *
 * @category catalog
 */
export const fade = make("fade", {
  easing: "easeInOut",
  view: (h, { outgoing, incoming, progress }) =>
    h.group
      .geometry({ width: "fill", height: "fill" })
      .children(outgoing, h.group.style({ opacity: Math.min(1, Math.max(0, progress)) }).children(incoming)),
})

/**
 * Reveals the incoming shot from an edge (`from`: `"left"` by default, or `"right"`, `"top"`,
 * `"bottom"`), eased in and out by default.
 *
 * @category catalog
 */
export const wipe = make("wipe", {
  props: Schema.Struct({ from: Schema.optionalKey(Edge) }),
  reads: { size: Vocabulary.Size },
  easing: "easeInOut",
  view: (h, { outgoing, incoming, progress }, { from = "left" }) => {
    const { width, height } = h.reads.size
    const t = Math.min(1, Math.max(0, progress))
    const clip =
      from === "left"
        ? { x: 0, y: 0, width: width * t, height }
        : from === "right"
          ? { x: width * (1 - t), y: 0, width: width * t, height }
          : from === "top"
            ? { x: 0, y: 0, width, height: height * t }
            : { x: 0, y: height * (1 - t), width, height: height * t }
    return h.group
      .geometry({ width: "fill", height: "fill" })
      .children(outgoing, h.group.style({ clip }).children(incoming))
  },
})

/**
 * Slides the incoming shot in from an edge (`from`: `"right"` by default, pushing the outgoing
 * shot out to the left), eased in and out by default.
 *
 * @category catalog
 */
export const slide = make("slide", {
  props: Schema.Struct({ from: Schema.optionalKey(Edge) }),
  reads: { size: Vocabulary.Size },
  easing: "easeInOut",
  view: (h, { outgoing, incoming, progress }, { from = "right" }) => {
    const { width, height } = h.reads.size
    const t = Math.min(1, Math.max(0, progress))
    const outOffset =
      from === "right"
        ? { x: -width * t, y: 0 }
        : from === "left"
          ? { x: width * t, y: 0 }
          : from === "bottom"
            ? { x: 0, y: -height * t }
            : { x: 0, y: height * t }
    const inOffset =
      from === "right"
        ? { x: width * (1 - t), y: 0 }
        : from === "left"
          ? { x: -width * (1 - t), y: 0 }
          : from === "bottom"
            ? { x: 0, y: height * (1 - t) }
            : { x: 0, y: -height * (1 - t) }
    return h.group
      .geometry({ width: "fill", height: "fill" })
      .children(
        h.group.style({ translate: outOffset }).children(outgoing),
        h.group.style({ translate: inOffset }).children(incoming),
      )
  },
})

/**
 * Opens the incoming shot through a growing circle centred at `at` (frame pixels or percentages;
 * the centre of the frame by default), sized to reach the farthest corner at 1, eased in and out
 * by default.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Transition, Video } from "corte-video"
 *
 * const A = Video.view({ name: "A", view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#FFD048" }) })
 * const B = Video.view({ name: "B", view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#141222" }) })
 *
 * export const timeline = Effect.gen(function* () {
 *   yield* Film.shot(A, Effect.sleep("2 seconds"))
 *   yield* Film.shot(B, Effect.sleep("2 seconds"), {
 *     transition: Transition.iris("0.6 seconds", { at: { x: "30%", y: "60%" } }),
 *   })
 * })
 * ```
 *
 * @category catalog
 */
export const iris = make("iris", {
  props: Schema.Struct({ at: Schema.optionalKey(Scene.Position) }),
  reads: { size: Vocabulary.Size },
  easing: "easeInOut",
  view: (h, { outgoing, incoming, progress }, { at }) => {
    const { width, height } = h.reads.size
    const cx = at === undefined ? width / 2 : resolveCoord(at.x, width)
    const cy = at === undefined ? height / 2 : resolveCoord(at.y, height)
    const reach = Math.max(
      Math.hypot(cx, cy),
      Math.hypot(width - cx, cy),
      Math.hypot(cx, height - cy),
      Math.hypot(width - cx, height - cy),
    )
    const radius = Math.max(0.01, reach * Math.max(0, progress))
    const d =
      `M ${cx - radius} ${cy} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 ` +
      `a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`
    return h.group
      .geometry({ width: "fill", height: "fill" })
      .children(outgoing, h.group.style({ clip: { d } }).children(incoming))
  },
})

/**
 * Cuts the outgoing shot in two along a line (`angle` in degrees; bottom-left to top-right
 * diagonal by default) and parts the halves to reveal the incoming shot, eased in and out by
 * default.
 *
 * @category catalog
 */
export const slice = make("slice", {
  props: Schema.Struct({ angle: Schema.optionalKey(Schema.Finite) }),
  reads: { size: Vocabulary.Size },
  easing: "easeInOut",
  view: (h, { outgoing, incoming, progress }, { angle }) => {
    const { width, height } = h.reads.size
    const t = Math.max(0, progress)
    if (angle === undefined) {
      const diagonal = Math.hypot(width, height)
      const away = t * ((width * height) / diagonal) * 1.1
      const across = { x: (-height / diagonal) * away, y: (-width / diagonal) * away }
      const [left, bottom, right, top] = [-width * 0.1, height * 1.1, width * 1.1, -height * 0.1]
      const half = (d: string, sign: 1 | -1) =>
        h.group
          .style({ translate: { x: across.x * sign, y: across.y * sign } })
          .children(h.group.style({ clip: { d } }).children(outgoing))
      return h.group
        .geometry({ width: "fill", height: "fill" })
        .children(
          incoming,
          half(`M ${left} ${bottom} L ${right} ${top} L ${left} ${top} Z`, 1),
          half(`M ${left} ${bottom} L ${right} ${top} L ${right} ${bottom} Z`, -1),
        )
    }
    const rad = (angle * Math.PI) / 180
    const ux = Math.cos(rad)
    const uy = Math.sin(rad)
    const nx = -uy
    const ny = ux
    const cx = width / 2
    const cy = height / 2
    const span = Math.hypot(width, height) * 2
    const reach = (Math.abs(nx) * (width / 2) + Math.abs(ny) * (height / 2)) * 1.1
    const away = t * reach
    const p1x = cx - ux * span
    const p1y = cy - uy * span
    const p2x = cx + ux * span
    const p2y = cy + uy * span
    const half = (sign: 1 | -1) => {
      const d = `M ${p1x} ${p1y} L ${p2x} ${p2y} L ${p2x + nx * span * sign} ${p2y + ny * span * sign} L ${p1x + nx * span * sign} ${p1y + ny * span * sign} Z`
      return h.group
        .style({ translate: { x: nx * away * sign, y: ny * away * sign } })
        .children(h.group.style({ clip: { d } }).children(outgoing))
    }
    return h.group.geometry({ width: "fill", height: "fill" }).children(incoming, half(1), half(-1))
  },
})

/**
 * Fades the incoming shot in while settling from `scale` (`1.12` by default) to `1`, eased in and
 * out by default.
 *
 * @category catalog
 */
export const zoom = make("zoom", {
  props: Schema.Struct({ scale: Schema.optionalKey(Positive) }),
  easing: "easeInOut",
  view: (h, { outgoing, incoming, progress }, { scale: start = 1.12 }) => {
    const scale = Math.max(0.01, start + (1 - start) * progress)
    return h.group
      .geometry({ width: "fill", height: "fill" })
      .children(
        outgoing,
        h.group
          .style({ opacity: Math.min(1, Math.max(0, progress)), transform: { scale, origin: "center" } })
          .children(incoming),
      )
  },
})
