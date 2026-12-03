# Vocabularies and hosts

How to put Effect UI on a new target so its builders behave like `Html`'s and `OpenTui`'s. Source:
`src/ui/View.ts` (ElementBuilder, ContainerBuilder, withFields, withContent, withNoTextContent,
Shorthand, shorthand, Vocabulary, Elements, WithTags, WithRequirements), `src/ui/Renderer.ts`
(Host), `src/ui/html/Html.ts`, and the first-party OpenTUI vocabulary
(`Effect-TS/effect/packages/ui/opentui/src/OpenTui.ts`, not installed here: read it at the
pinned version), plus `ai-docs/src/90_ui/12_hosts/`.

## The pieces

```ts
interface Tags<Msg> {
  readonly box: View.Shorthand<LayoutElement<Msg>>   // takes children: callable, h.box(...)
  readonly input: VoidElement<Msg>                   // takes none
  readonly text: View.Shorthand<TextElement<Msg>>
}

export interface Elements extends View.Elements {
  readonly Tags: Tags<this["Msg"]>   // bound to each component's message type
  readonly Host: HostService         // what a host's Layer provides; `never` for none
}

const vocabulary: View.Vocabulary<Elements> = {
  name: "opentui",
  tags: { box: View.shorthand(new LayoutElement("box")), input: new VoidElement("input"), /* … */ },
  textParents: ["text", "span", "b", "i", "u", "a"],   // the only tags that may hold text
}

export const component = Component.withElements(vocabulary)
export type H<Msg = never> = View.WithTags<Msg, unknown, Elements>
```

- `Tags` is read with `Msg` bound, so handlers are typed by the component's messages.
- `textParents` makes `h.el` reject text elsewhere at run time; leave it out and text goes
  anywhere, as in HTML.
- `View.shorthand(builder)` makes a container callable (`h.box(a, b)` is `h.box.children(a, b)`).
  Make one per tag, once: `h` shares it across renders. A leaf is not a shorthand.
- Export `H<Msg>` for view functions, as `Html.H` and `OpenTui.H` are.
- With many tags, type what differs per tag (host node, event payloads, style options) in maps
  keyed by tag, and build `Tags` as mapped types over tag lists, as OpenTUI does:
  `{ readonly [K in LayoutTag]: View.Shorthand<LayoutElement<Msg, never, EventsOf<K>, TagNodeMap[K], K, TagStyleMap[K]>> }`.
- The vocabulary's `name` is what a host lists in its elements; the vocabulary value also goes to
  `Component.define({ elements })`.

## Builder classes

Builder kinds follow what the target allows, as OpenTUI's do:

| Class | Extends | Children |
|---|---|---|
| A leaf (`input`, `select`) | `View.ElementBuilder` | none: no `children` method at all |
| A layout container (`box`, `scrollbox`) | the leaf class | drawings only: `View.withNoTextContent` |
| A text container (`text`, `span`, `b`) | the leaf class | text and inline modifiers: `View.withContent` |

Every method returns `this` through a copy, never mutating:

- `this.prop(name, value)` for a host property, `this.attr(name, value)` for an attribute.
- `View.withFields(builder, { props })` when several fields change at once.
- A merging setter, as OpenTUI's `style`, copies `elementProps`, sets each given key and deletes
  the ones given `undefined`, then returns `View.withFields(builder, { elementProps: next })`.
  Repeated calls merge; an explicit `undefined` unsets. Read what's set from `builder.elementProps`;
  `props(...)` is the method that sets several properties.

```ts
class LayoutElement<out Msg, out R = never, /* … */> extends VoidElement<Msg, R /* … */> {
  // Phantom: keeps this class through View.WithRequirements, so .children() returns a LayoutElement.
  declare readonly "~With"?: LayoutElement<Msg, R | this["~Add"] /* … */>

  children<This, const C extends ReadonlyArray<NoTextInput<Msg, unknown>>>(
    this: This,
    ...inputs: C
  ): View.WithRequirements<This, View.Requirements<C[number]>>
  children(...inputs: ReadonlyArray<View.Input<Msg, unknown>>): unknown {
    return View.withNoTextContent(this, inputs, vocabulary)
  }
}
```

- **Declare `~With` on every builder class.** `children`, `onMount` and `forward` return
  `View.WithRequirements<B, R>`, which reads `~With`; without it, a subclass turns into whichever
  ancestor last declared `~With` (`ElementBuilder` or `ContainerBuilder`) after `.children(...)`
  and loses its own methods.
- **Carry `R` (requirements) as a class parameter**, so children that need services keep the union
  in the element's type.
- **Reject text in layout containers at compile time and at run time.** Type their children with a
  no-text input (`View.Element | View.Child | View.Outlet | View.ElementBuilder`, holes and arrays
  of them) and build with `View.withNoTextContent(this, inputs, vocabulary)`, which also marks slot
  outlets so text passed through a slot is rejected.
- **Typed setters per host property**, named for the property: `.value(v)`, `.placeholder(p)`,
  `.title(t)`, `.focused(b)`. When a setter applies to some tags only, narrow it with a `this:`
  parameter on the node type rather than a separate class per tag. Don't reuse a name
  `View.ElementBuilder` already has for its own fields and methods (`content`, `tag`,
  `elementKey`, `elementAttrs`, `elementProps`, `handlers`, `key`, `ref`, `attr`, `attrs`, `prop`,
  `props`, `on`, `onMount`, `forward`, `children`).
- Payload-typed events: a handler gets a plain payload decoded for the target, never the host's
  event object.
- Keep the builder's fields to the base ones (`elementProps`, `elementAttrs`, …). Effect UI copies a
  builder on every chain call with a fast path for classes that hold only the base fields; an extra
  own field takes the slow, generic copy.

## A host

A host renders a vocabulary's nodes: `Renderer.mount(component, props, container)` with a Layer
from `Renderer.layer(host)`, and server-side `Renderer.prerender(component, props, options)`.
Both take props as a `Component.PropsInput`, plain props or an Effect that produces them; a
caller holding props of a generic type passes `Effect.succeed(props)`, since a generic can't be
shown not to be an Effect. Run Commands and Subscriptions through the runtime; don't call host
APIs from views.

A `Renderer.Host<Node>` provides node operations (`createElement(tag, props, parent?)`,
`createText`, `setText`, `setAttr`, `setProp`, `insertBefore`, `remove`, `parentOf`, `nextOf`,
`setEvents`) and states its capabilities: `elements`, `controlled` and `runsMounts` (`false`,
`true`, or a function that runs each mount's body in its place, as a host that can't hand out real
nodes would). The optional ones (`commit`, `normalizeAttrs`, `visible`, `fits`, `head`,
`hydration`, `events`, `removeChildren`, `unmounting`, `viewTransition`, `hot`) default to the
plain behaviour; their
TSDoc on `Host` says when each is worth giving. Bound children move their nodes between parents,
so a host whose nodes can't move everywhere gives `fits`.

One component on several hosts is a `Def.logic(...)` finished per host (see components); the
logic module imports no host, and its messages name what the user asked for, not the gesture. First-party
hosts to compare: `effect/ui/html` (browser, server, hydration) and `@effect/ui-opentui`
(terminal, with FFI-free tests through `TestHost.layer()`).

## Checks for a vocabulary

1. Does every chain method return the builder, so methods that set different things go in any
   order?
2. Does `.children(...)` keep the subclass (`~With`), and reject text where the target has text
   primitives?
3. Are host properties typed setters, and is anything that merges documented as merging?
4. Can a view function return any of these builders for its caller to keep chaining?
