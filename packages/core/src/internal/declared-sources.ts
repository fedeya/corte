import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Pixels from "../pixels.ts"

// A composition's declared sources and filters, prepared one by one by name, with the services the
// composition was given: how a render's thread prepares the one it's asked to draw, as the render's
// own thread did when the composition's assets loaded.

/** A declared source or filter, ready to draw. */
export type Prepared =
  | { readonly kind: "source"; readonly drawer: Pixels.Drawer }
  | { readonly kind: "filter"; readonly drawer: Pixels.FilterDrawer }

/** Prepares the source or filter declared under `name`: none when the composition declares no such one. */
export type Preparer<E> = (name: string) => Effect.Effect<Prepared | undefined, E | Pixels.SourceError>

/** A preparer of `declared`, with the services around it now, the preparation's `Scope` among them. */
export function preparer<S extends Pixels.Any>(
  declared: ReadonlyArray<S>,
): Effect.Effect<Preparer<Pixels.Error<S>>, never, Pixels.Services<S> | Pixels.Platform | Scope.Scope>
// What the sources need and fail with, read from their union above, which TypeScript can't infer
// from a type parameter itself.
export function preparer<R, E>(
  declared: ReadonlyArray<Pixels.Source<never, R, E> | Pixels.Filter<never, R, E>>,
): Effect.Effect<Preparer<E>, never, R | Pixels.Platform | Scope.Scope> {
  return Effect.map(Effect.context<R | Pixels.Platform | Scope.Scope>(), (context) => (name) => {
    const made = declared.find((one) => one.name === name)
    if (made === undefined) return Effect.undefined
    const prepared: Effect.Effect<Prepared, E | Pixels.SourceError, R | Pixels.Platform | Scope.Scope> =
      Pixels.isFilter(made)
        ? Effect.map(made.prepare, (drawer) => ({ kind: "filter", drawer }))
        : Effect.map(made.prepare, (drawer) => ({ kind: "source", drawer }))
    return Effect.provideContext(prepared, context)
  })
}
