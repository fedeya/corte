import * as Easing from "@corte/core/Easing"
import * as Scene from "@corte/core/Scene"
import * as Transition from "@corte/core/Transition"
import * as Video from "@corte/core/Video"
import * as Schema from "effect/Schema"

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
export const fade = Transition.make("fade", {
  easing: Easing.easeInOut,
  view: (h, { outgoing, incoming, progress }) =>
    h.group
      .geometry({ width: "fill", height: "fill" })
      .allowTextOverlap(true)
      .children(outgoing, h.group.style({ opacity: Math.min(1, Math.max(0, progress)) }).children(incoming)),
})

/**
 * Reveals the incoming shot from an edge (`from`: `"left"` by default, or `"right"`, `"top"`,
 * `"bottom"`), eased in and out by default.
 *
 * @category catalog
 */
export const wipe = Transition.make("wipe", {
  props: Schema.Struct({ from: Schema.optionalKey(Edge) }),
  reads: { size: Video.Size },
  easing: Easing.easeInOut,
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
      .allowTextOverlap(true)
      .children(outgoing, h.group.style({ clip }).children(incoming))
  },
})

/**
 * Slides the incoming shot in from an edge (`from`: `"right"` by default, pushing the outgoing
 * shot out to the left), eased in and out by default.
 *
 * @category catalog
 */
export const slide = Transition.make("slide", {
  props: Schema.Struct({ from: Schema.optionalKey(Edge) }),
  reads: { size: Video.Size },
  easing: Easing.easeInOut,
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
export const iris = Transition.make("iris", {
  props: Schema.Struct({ at: Schema.optionalKey(Scene.Position) }),
  reads: { size: Video.Size },
  easing: Easing.easeInOut,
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
      .allowTextOverlap(true)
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
export const slice = Transition.make("slice", {
  props: Schema.Struct({ angle: Schema.optionalKey(Schema.Finite) }),
  reads: { size: Video.Size },
  easing: Easing.easeInOut,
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
        .allowTextOverlap(true)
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
    return h.group
      .geometry({ width: "fill", height: "fill" })
      .allowTextOverlap(true)
      .children(incoming, half(1), half(-1))
  },
})

/**
 * Fades the incoming shot in while settling from `scale` (`1.12` by default) to `1`, eased in and
 * out by default.
 *
 * @category catalog
 */
export const zoom = Transition.make("zoom", {
  props: Schema.Struct({ scale: Schema.optionalKey(Positive) }),
  easing: Easing.easeInOut,
  view: (h, { outgoing, incoming, progress }, { scale: start = 1.12 }) => {
    const scale = Math.max(0.01, start + (1 - start) * progress)
    return h.group
      .geometry({ width: "fill", height: "fill" })
      .allowTextOverlap(true)
      .children(
        outgoing,
        h.group
          .style({ opacity: Math.min(1, Math.max(0, progress)), transform: { scale, origin: "center" } })
          .children(incoming),
      )
  },
})
