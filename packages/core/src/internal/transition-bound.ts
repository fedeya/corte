import type * as Duration from "effect/Duration"
import * as Predicate from "effect/Predicate"
import type * as Result from "effect/Result"
import type { Transition } from "../transition.ts"
import type { TransitionDrawer } from "./film-render.ts"

/** Internal payload held off a public `Transition` value so specs can't be forged. */
export interface Bound {
  readonly name: string
  readonly over: Duration.Input
  readonly easing?: unknown
  readonly definition: object
  readonly encodeProps: (props: unknown, explicit: boolean) => Result.Result<unknown, string>
  readonly props: unknown
  readonly explicit: boolean
  readonly drawer: TransitionDrawer
}

const bounds = new WeakMap<object, Bound>()

export const setBound = (value: Transition, bound: Bound): void => {
  bounds.set(value, bound)
}

export const hasBound = (value: unknown): boolean => Predicate.isObject(value) && bounds.has(value)

export const boundOf = (value: unknown): Bound | undefined =>
  Predicate.isObject(value) ? bounds.get(value) : undefined
