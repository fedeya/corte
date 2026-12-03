# Components

Source: `ai-docs/src/90_ui/01_basics/` (the guide, naming, updating the Model, Command results),
`02_composition/20_providing-layers.ts`, `05_state/70_history-restore.ts` and
`fixtures/notes/components/NoteEditor.ts`.

## Schemas first

A component declares Schemas for what crosses the runtime, so it can be logged, encoded,
hydrated and restored:

```ts
export const NoteEditorMessage = UiSchema.TaggedEnum({
  UpdatedBody: { body: Schema.String },
  RequestedSave: {},
  SucceededSaveNote: { note: Note },
  FailedSaveNote: { reason: Schema.String },
})

export const NoteEditorEvents = UiSchema.TaggedEnum({ Saved: { note: Note } })
```

- Messages and events are `UiSchema.TaggedEnum`s. Build one with its case constructor,
  `NoteEditorMessage.RequestedSave()`, and match with `NoteEditorMessage.match(message, {...})`.
- Name the Schemas `<Component>Props`, `<Component>Model`, `<Component>Message`,
  `<Component>Events`, with a type alias of the same name. Import them by name; never import a
  component's module as a namespace.
- A component with no messages takes `message: Schema.Never`; one with no state can take
  `model: Schema.Null`.
- Props are a `Schema.Struct`, optional ones `Schema.optional(...)`. An owner of shared state
  makes every prop optional, so a scene of a reader with no props given still has a value.

## Defining: one piece, or a `Def` and slices

`Html.component({ name, props, model, message, events, queries, ... })` takes what nothing is
inferred from and supplies the HTML vocabulary; `Component.define` is the vocabulary-neutral form,
and `Component.withElements(vocabulary)` makes the `component` function of another vocabulary.
`.make({ init, update, view, subscriptions, head })` finishes it.

A small component chains the two calls. A large one keeps the definition as `<Name>Def`, not
exported, and writes its pieces against it:

```ts
const NoteEditorDef = Html.component({ name: "NoteEditor", props, model, message, events })

const closeActions = NoteEditorDef.update(($) => $.evolve({ actionsOpen: false }))
const save = NoteEditorDef.update("RequestedSave", ($) => /* … */)
const discardDialog = NoteEditorDef.fragment((h, open: boolean) => /* … */)
const noteEditorView = NoteEditorDef.view((h, model) => /* … */)

export const NoteEditorNoDeps = NoteEditorDef.make({ init, update: { RequestedSave: save, /* … */ }, view: noteEditorView })
```

Type slices against the definition, never against the finished component: its requirements are
read off what `update` returns, so typing against it is circular.

`Def.logic({ init, update, subscriptions, head })` takes everything but the view, so one logic can
be finished by several hosts: `Html.component(Logic).make({ view })`, `OpenTui.component(Logic,
{ message: TuiMessage }).make({ update, view })`. A host may handle a shared tag after the logic
does, and must handle every tag it adds. Logic can't have `shares` or `parts`, and a host can't add
props, queries, `reads`, slots or events. A `Story` of the logic tests every rule with no host.

- `Def.update(fn)` without a tag takes every message, for `$.combine` to reuse.
- `Def.update("Tag", ($, message) => …)` is a slice for one tag; leave the message out when the
  slice only reads `$`.
- `Def.fragment((h, ...args) => …)` is a piece of view typed from the definition, called as
  `discardDialog(h, open)`. `h` always comes first, as in `view`, child calls and `h.lazy`.

## `init`, `update`, `view` are pure

They read props from `$.props` and `h.props`. A props change re-renders but never reaches
`update`: nothing is dispatched; the next `update` simply reads the new `$.props`.

`update` is either a record with a handler for every tag (no default key, so a message added to
the Schema doesn't compile until it's handled) or one function, usually
`($, message) => Message.match(message, {...})`. A handler returns either the next Model or a
step:

| Write | When |
|---|---|
| `$.model` | Nothing changes |
| `$.evolve({ field: value, other: (old) => next })` | Change some fields of a struct Model, keep the rest |
| `$.set(model)` | Replace the Model: a union Model, a switch to another member, a class Model |
| `.run(Command)` | After a step: run a Command whose result is one of this component's messages |
| `.emit(Event)` | After a step: report to the parent |
| `$.send(Owner, message)` | Tell an owner of shared state above (see composition) |
| `$.combine(f, g, …)` | Run update functions in order, each from the Model the last returned |

```ts
UpdatedBody: ($, { body }) => $.evolve({ draft: body, edits: (edits) => edits + 1 }),
SucceededSaveNote: ($, { note }) =>
  $.evolve({ saved: note.body }).emit(NoteEditorEvents.Saved({ note })),
RequestedSave: ($) =>
  $.model.draft === $.model.saved
    ? $.model
    : $.combine(closeActions, clearError).run(SaveNote.make({ note: { ...$.props.note, body: $.model.draft } })),
```

`evolve` rules, from the guide:

- A field takes a whole value or an updater of its old value; it can't change type. For a struct
  inside the Model use `UiStruct.evolve` (data-first for a row, data-last for a field):
  `coupon: UiStruct.evolve({ status: "Idle" })`, not `coupon: { status: "Idle" }`.
- An updater sees only its own field; one that depends on another reads `$.model`.
- `evolve` doesn't take a union or a nullable struct: match first, then evolve the member.
- Fields declared away from the call are checked with `satisfies UiStruct.EvolveFields<Model>`;
  TypeScript only checks keys written in the literal.
- It's for plain structs; a `Schema.Class` Model is replaced with `$.set` and a constructor.
- A handler that returns a bare Model can use `UiStruct.evolve($.model, {...})`.

What `update` decides on (ignoring a submit while saving) belongs in the Model. `h.isRunning` is
for the view only.

## `subscriptions` and `head`

`subscriptions: ({ model, props, queries }) => [...]` lists keyed Streams, gated with `&&` on the
Model (see effects). `head: ({ model, props, queries }) => [Head.title(...)]` sets the document
head from state, reading query results instead of copying them.

## History and server state

The Router saves each mounted instance's Model and query results before leaving an entry and
restores them on Back. `restore: (model) => ({ ...model, password: "", submitting: false })`
changes what's saved: drop fields that depend on a running Command or on what only the DOM knew
(hover, focus), and secrets. `restore: false` starts from `init`. A secret that must never be
serialised, server state included, is `Schema.Redacted(...)` in the Model, messages and Command
args; keep such a form a leaf component.

## Layers: a component provides its own

```ts
export const NoteEditor = NoteEditorNoDeps.pipe(
  Component.provide(SaveNote.layer.pipe(Layer.provide(Notes.layerHttp))),
)
```

- The plain name is the component with its domain Layers (its Commands, queries and the services
  they capture) provided. `<Name>NoDeps` is the one without, exported for tests. A component that
  needs none has only the plain name.
- Entry modules provide platform Layers only (Router, HTTP client, logging), never domain ones.
  A test of the whole app swaps the HTTP client, not the services.
- A Layer value is built once per environment and shared; pass `{ local: true }` or a function of
  props for state each instance owns. Nothing is rebuilt when props change: re-key, or pass
  `{ key, layer }`. A Layer that can fail needs `{ onFailure: (failure) => message }`.
- A stateful service (a session, a sync engine) is provided by the component that owns its
  lifetime, usually the root; components below name it in their own provides and get that
  instance.

## Mounting

`BrowserHost.mount(Component, props, element)` returns a Layer; `props` may also be an Effect
that produces them, which is run (so props can't themselves be an Effect); the tree stays mounted while the
Layer is built, and the component's requirements become the Layer's, so it doesn't compile until
they're provided. Launch it with `Layer.launch(Main).pipe(Effect.runFork)`. A module others import
wraps the mount in `Layer.suspend` so `document` is read when the Layer is built.
