---
name: idiomatic-effect-ui
description: How Effect UI code is meant to be written, taken from Effect UI's and Effect's own guides and sources. Use when writing, reviewing or refactoring anything built on effect/ui — components, views, view functions, Commands, Subscriptions, queries, mounts, headless components, shared state, tests — and when designing a vocabulary or a host for a new target, so its builders behave like Effect UI's own.
---

# Idiomatic Effect UI

Write Effect UI the way Effect UI writes itself. Every rule here comes from Effect UI's guides
and `ai-docs` examples, its sources (`View`, `Component`, `Command`, …), its first-party OpenTUI
vocabulary, and the rest of Effect's `AGENTS.md`. None of it is taken from this
repository's code: when the code here disagrees, the code is what changes.

## Sources, in order

Effect UI ships inside `effect` as `effect/ui` since 4.2.0; the separate `@effect/ui` package and
the `Effect-TS/ui` repository are gone.

1. `node_modules/effect/AGENTS.md`, section "Building user interfaces with `effect/ui`": the
   guide. It links one `LLMS.md` per topic; read the basics, then the one for the task.
2. `node_modules/effect/ai-docs/src/90_ui/*/*.ts` and `fixtures/`: one runnable example per
   topic.
3. `node_modules/effect/src/ui`: the TSDoc of the installed version, for any API not above.
4. The rest of `node_modules/effect/AGENTS.md` and the [Effect skill](../effect/SKILL.md) for
   Effect itself.
5. Upstream `Effect-TS/effect` at the pinned version (see `package.json`), for what isn't
   installed, such as `packages/ui/opentui`. Not a blog post or an older copy: they go stale.

The references are checked against `effect` 4.2.0; their `Source:` lines name files under
`node_modules/effect/ai-docs/src/90_ui/` and `node_modules/effect/src/ui/`. If a later `effect`
disagrees with them, the installed sources win, and the reference is what changes.

Apps import Effect UI's modules from its entry points, as its examples do:
`import { Command, Component, UiSchema } from "effect/ui"`, `{ Html, BrowserHost } from
"effect/ui/html"`, `{ Story } from "effect/ui/testing"`. A library may import each module from its
own path (`effect/ui/View`), as this repository's `AGENTS.md` asks of `packages/*/src`.

Effect UI needs `strict` and `exactOptionalPropertyTypes`; without the latter, component types
infer too widely.

## The model in one paragraph

A component is Schemas (props, Model, messages, events) plus pure `init`, `update` and `view`.
Side effects are Commands and Subscriptions the runtime runs; data comes from queries the runtime
watches; services come from Layers a component provides for itself. A view is a tree of builders,
which are immutable values: every chain method returns a copy, so a builder can be passed around,
returned and chained further. A parent talks to a child through props, a child answers through
events, and state that many descendants need lives in an owner they read.

## Rules that matter most

- **Everything crossing the runtime is a Schema**: props, Model, messages, events, Command args,
  mount args. That is what lets the runtime log, encode, hydrate and restore it. A Model never
  holds a function or a copy of fetched data. A `Schema.Class` Model is allowed; it's replaced
  with `$.set`, not `evolve`.
- **Messages are facts, past tense, never instructions**: `ClickedSave`, `UpdatedBody`,
  `SucceededSaveNote`, not `Save` or `SetBody`. No `Noop` message: end silent work in
  `Component.noop`. See [naming](references/naming.md).
- **`update` is a record by tag** (exhaustive: a new message doesn't compile until handled), or
  one function that matches. Change the Model with `$.evolve`, chain `.run(command)` and
  `.emit(event)` on the step. See [components](references/components.md).
- **I/O is a `Command.Service`** whose body returns the consuming component's message, typed
  failure included (`Effect.match`). Components require the Command, never the service behind
  it. "While …" is a Subscription; "when …" is a Command. See [effects](references/effects.md).
- **One source per value**: a value the caller decides is a controlled prop; a value nobody
  outside decides lives in the Model; a prop read only in `init` is a seed named `initial*`.
  Never mirror a live prop in the Model. See [composition](references/composition.md).
- **Builders are values**: every chain method returns a copy, so a view function returns the
  builder for the caller to keep chaining; `.children(...)` ends it. Methods that set different
  things go in any order; two that set the same thing are last-call-wins. Holes (`false`, `null`,
  `undefined`) render nothing. See [views](references/views.md).
- **A component provides its own domain Layers** with `Component.provide`; the plain name is the
  provided one, `<Name>NoDeps` the bare one. Entry modules provide platform Layers only.
- **Test at the narrowest level that fails**: a `Story` for `update`, a `Scene` for the view, a
  `Play` only for how real pieces work together. Every effect a step causes must be accounted for.
  See [testing](references/testing.md).
- **A new vocabulary behaves like `Html` and `OpenTui`**: builder classes over
  `View.ElementBuilder`, methods that return `this`, containers that reject text when the target
  has text primitives, a `~With` phantom per class. See [vocabularies](references/vocabularies.md).
- **The Effect underneath is ordinary idiomatic Effect**: `Effect.gen`, `Effect.fn("name")`,
  Schema-first domain types and `Schema.TaggedError`, services as `Context.Service` with Layers.
  See [effect](references/effect.md).

## References

| Read | When |
|---|---|
| [references/components.md](references/components.md) | Defining a component: Schemas, `init`, `update` slices, `$` steps, `make`, Layers |
| [references/naming.md](references/naming.md) | Naming messages, events, Commands, mounts, owners, Schemas, closures |
| [references/effects.md](references/effects.md) | Commands, Subscriptions, queries, mounts, document and window events |
| [references/composition.md](references/composition.md) | Children, keys, events, who owns state, slots, headless parts, shared state, Atoms, bound children, features, lazy pages, app layout |
| [references/views.md](references/views.md) | Builders, handlers, view functions, `forward`, `h.lazy`, refs, custom elements |
| [references/vocabularies.md](references/vocabularies.md) | Writing a vocabulary or a host: builder classes, `children`, `~With`, shorthands, typed setters, logic shared across hosts |
| [references/testing.md](references/testing.md) | Story, Scene, Play, Case, explore, server rendering |
| [references/effect.md](references/effect.md) | The Effect idioms Effect UI code relies on |
| [references/parity.md](references/parity.md) | Designing or reviewing an API: compare it with its twin in Effect UI or Effect, side by side |

## Reviewing Effect UI code

Start with [parity](references/parity.md): for each API the change adds, changes or extends, write
it beside its twin in Effect UI or Effect, and list every difference that has no stated reason.
That catches what the questions below are too abstract to, and what copying the repository's own
conventions carries along. Then go through the change with these questions; each maps to a
reference above.

1. Is every value that crosses the runtime a Schema, and is the Model free of fetched data and
   functions?
2. Does every message name a fact, and every event report or request as its name says?
3. Does each value have one owner, and does a parent reach a child only through props?
4. Is every side effect a Command, Subscription, query or mount, with services behind Layers the
   component provides itself?
5. Do builders stay values: returned from view functions for the caller to chain on, never
   rebuilt by hand?
6. Is there a Story or Scene for the behaviour, and does it account for every Command, event and
   query result?
7. Does every API match its upstream twin's shape (argument order and meaning, names, what's
   required, what's returned), or say why not? List the deviations apart from bugs, small ones
   included.
