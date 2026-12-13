import type * as Component from "effect/ui/Component"

// The one check every entry point that draws a component makes on what it reads: a film's shot, an
// overlay, a film's component, and a component drawn alone. As Effect UI's own guards on
// `make` do, it's a property the component's type lacks, named for what to do, so the error at the
// call says it.

type Unmet<Left, Hint extends string> = [Left] extends [never] ? unknown : { readonly [K in Hint]: Left }

/**
 * `unknown` when a component needs nothing past what it's given, `Left` being what's left; else a
 * property named for what to do, whose type is what it needs: `Shared` for shared state it isn't
 * given, `Other` for a service or an atom's registry, which no entry point that draws a frame
 * provides. Without `Other`, a service passes, as it does where it stays in the Effect's requirements.
 * A type error in a child can leave the whole view's requirements unknown. Check that before
 * splitting them, since excluding shared keys from `unknown` would still leave `unknown`.
 */
export type ReadsOnly<Left, Shared extends string, Other extends string = never> = unknown extends Left
  ? {
      readonly "this view's requirements are unknown. Check the view and its helpers for type errors or annotations that hide child requirements": never
    }
  : Unmet<Extract<Left, Component.Shared.Any>, Shared> & Unmet<Exclude<Left, Component.Shared.Any>, Other>
