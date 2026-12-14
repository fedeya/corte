import * as Component from "effect/ui/Component"
import * as Schema from "effect/Schema"
import * as View from "effect/ui/View"

// Element keys alone do not scope component paths. A named template owns
// its own child path, so two variants can use the same component unkeyed.
class Template extends View.ElementBuilder<never> {}
const Variant = Component.define({
  name: "InstanceVariant",
  model: Schema.Null,
  message: Schema.Never,
  props: Schema.Struct({}),
}).make({ init: () => null, update: {}, parts: () => ({}) })
const Scope = Component.define({
  name: "InstanceTemplate",
  model: Schema.Null,
  message: Schema.Never,
  props: Schema.Struct({ key: Schema.String, held: Schema.instanceOf(Template) }),
}).make({ init: () => null, update: {}, view: (h) => Variant(h, { key: h.props.key, view: () => h.props.held }) })

const isTemplates = Schema.is(Schema.Array(Schema.Struct({ name: Schema.String, held: Schema.instanceOf(Template) })))
// The owner key may be set before or after the drawings.
export const finish = <B extends View.ElementBuilder<never, never>>(node: B) => {
  const entries = node.elementProps["variants"]
  if (!isTemplates(entries)) return node
  const key = node.elementProps["batchKey"]
  return View.withContent(
    node,
    entries.map(({ name, held }) => Scope.view(null, { key: JSON.stringify([key, name]), held })),
  )
}

interface Methods<B, Child> {
  // Rows, one a copy; or what a vocabulary takes instead, as Space's columns.
  placements(rows: unknown): B & Methods<B, Child>
  children(...children: ReadonlyArray<Child>): B & Methods<B, Child>
  variants(templates: Readonly<Record<string, Child>>): B & Methods<B, Child>
}

// A shared element mounts each template once. Only the enclosing vocabulary
// knows how to unwrap a child and how to position the whole batch.
export const builder = <Child, B extends View.ElementBuilder<never, unknown>>(
  base: B,
  unwrap: (child: Child) => View.Input<unknown, unknown> | View.Input<never, unknown>,
  // How the batch takes templates given as children: a vocabulary may tell them apart by place.
  take: <T extends View.ElementBuilder<never, unknown>>(
    parent: T,
    inputs: ReadonlyArray<View.Input<unknown, unknown> | View.Input<never, unknown>>,
  ) => T = View.withContent,
  // What the batch keeps of its named variants, which aren't its children: a vocabulary may need
  // what they hold.
  keep: <T extends View.ElementBuilder<never, unknown>>(
    parent: T,
    variants: ReadonlyArray<View.Input<unknown, unknown> | View.Input<never, unknown>>,
  ) => T = (parent) => parent,
) => {
  type Batch = B & Methods<B, Child>
  const set = <T extends View.ElementBuilder<never, unknown>>(self: T, key: string, value: unknown): T =>
    self.prop(key, value)
  const methods: Methods<B, Child> & ThisType<Batch> = {
    placements(rows) {
      return set(this, "placements", rows)
    },
    children(...children) {
      return take(set(this, "templates", "children"), children.map(unwrap))
    },
    variants(templates) {
      const made = Object.entries(templates).map(([name, child]) => [name, unwrap(child)] as const)
      const entries = made.map(([name, held]) => ({
        name,
        held: View.withContent(new Template("instance-variant").key(name).prop("name", name), [held]),
      }))
      return keep(
        set(set(this, "templates", "variants"), "variants", entries),
        made.map(([, held]) => held),
      )
    },
  }
  return Object.assign(base, methods)
}
