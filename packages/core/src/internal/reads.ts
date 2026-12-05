// The one check every entry point that draws a component makes on what it reads: a film's shot, a
// caption, a composition's component, and a component drawn alone. As Effect UI's own guards on
// `make` do, it's a property the component's type lacks, named for what to do, so the error at the
// call says it.

/**
 * `unknown` when a component needs nothing past what it's given, `Unmet` being what's left; else a
 * property named `hint`, whose type is what it needs, which the component lacks.
 */
export type ReadsOnly<Unmet, Hint extends string> = [Unmet] extends [never] ? unknown : { readonly [K in Hint]: Unmet }
