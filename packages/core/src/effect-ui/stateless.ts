import type * as Content from "./content.ts"
import type * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import * as Schema from "effect/Schema"
import * as DrawnBy from "../internal/drawn-by.ts"
import type { Drawn } from "./elements.ts"
import type { ViewReads } from "./vocabulary.ts"
type Empty = Record<never, never>
export const viewProp = "corte/view"
// Both vocabularies use the same state-free component and the same path attribution.
// Effect UI checks the public options at each call site. Forward the generic owners once.
export const stateless = <
  V extends View.Elements,
  Name extends string,
  Props,
  Sl extends string,
  SR extends ViewReads,
  C extends Drawn<unknown, unknown>,
>(
  define: Component.Define<V>,
  options: {
    readonly name: Name
    readonly props?: Schema.Codec<Props, unknown> | undefined
    readonly slots?: ReadonlyArray<Sl> | undefined
    readonly reads?: SR | undefined
    readonly view: (h: Component.ViewHelper<Props, never, V, Empty, Sl, SR> & Content.Slots<Sl>) => C
  },
): Content.Mounted<Name, Props, View.Requirements<C> | Component.SharedRequirements<SR>, V, Sl> => {
  const { name, props, reads, slots, view: draw } = options
  DrawnBy.register(name)
  // As Effect UI's own `withElements`: `define` can't infer `reads` again from a generic, so the
  // signature above checks it and the call forwards it.
  // oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-type-assertion, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/no-unsafe-return
  return (define as any)({ name, props, reads, slots, model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: {},
    // What it draws carries its name, for an error about a value it drew to name it: a view that
    // keeps no state leaves no other trace in what's drawn.
    view: (h: Component.ViewHelper<Props, never, V, Empty, Sl, SR> & Content.Slots<Sl>) => {
      const drawn = draw(h)
      return View.isElementBuilder(drawn) ? drawn.prop(viewProp, name) : drawn
    },
  })
}
