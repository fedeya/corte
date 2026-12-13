import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import type * as Result from "effect/Result"

export const unreadable = (cause: unknown) => (Predicate.isError(cause) ? cause.message : String(cause))

// A parser reports malformed data as a Result. Turn unexpected decoder throws
// (for example, a truncated DataView) into the same format-specific error.
export const parse = <A, E>(error: (issue: string) => E, run: () => Result.Result<A, E>) =>
  Effect.try({ try: run, catch: (cause) => error(`It couldn't be read: ${unreadable(cause)}`) }).pipe(
    Effect.flatMap(Effect.fromResult),
  )
