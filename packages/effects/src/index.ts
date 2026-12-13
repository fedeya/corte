/**
 * Layer filters. Apply `Filters.Grain.with({ amount: 0.08 })` beside a film's own `Pixels.filter`.
 *
 * @category authoring
 */
export * as Filters from "./filters.ts"
/**
 * Transitions between shots of a film: `Transition.make` defines one as a pure `Video` view from
 * `{ outgoing, incoming, progress }`, and the six classics — `Transition.fade`, `Transition.wipe`,
 * `Transition.slide`, `Transition.iris`, `Transition.slice`, `Transition.zoom` — are built on top
 * of it, so any of them can be copied out and changed.
 *
 * @category authoring
 */
export * as Transition from "./transition.ts"
