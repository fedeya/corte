# Commands, Subscriptions, queries and mounts

Source: `ai-docs/src/90_ui/01_basics/` (the guide, Command results, tracing a workflow),
`04_data/`, `06_forms/`, `07_browser/10_mounts.ts`, `20_document-events.ts`, `30_canvas.ts`.

Pick by what the work is:

| The work | Use |
|---|---|
| Happens once, when something happens | A Command, run from `update` with `.run` |
| Runs while a condition holds | A Subscription, listed in `subscriptions` and gated on the Model |
| Shows data from somewhere | A query, declared in `queries` |
| Needs an element's host node | A mount, issued with `.onMount` |
| Hears keys or presses no element hears | `HtmlSubscription.onDocument`, `shortcuts`, `keySequences`, `onWindow` |

## Commands

I/O goes in a `Command.Service`. It declares only Schemas and options; `toLayer` attaches the body
and runs once per Layer build to capture its dependencies, so components require the Command,
never the service behind it.

```ts
export class SaveNote extends Command.Service<SaveNote>()("notes/SaveNote", {
  args: { note: Note },
  success: NoteEditorMessage,
  mode: "queue",
  invalidates: () => [NotesTag],
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const notes = yield* Notes
    return ({ note }) => notes.save(note).pipe(Effect.match({
      onSuccess: (note) => NoteEditorMessage.SucceededSaveNote({ note }),
      onFailure: (error) => NoteEditorMessage.FailedSaveNote({ reason: error.reason }),
    }))
  }))
}
```

- A Command whose result one component consumes returns that component's message, typed failure
  included (`Effect.match`). A body that leaves a typed error unmatched is rejected by `$.run`.
- `success` is the consumer's Message Schema. Without it the Command is silent and ends in
  `Component.noop`.
- `args` defaults to none and `error` to `Schema.Never`.
- `mode` says how runs overlap: `"concurrent"`, the default, lets them overlap; `"queue"` runs
  one at a time, in order; `"switch"` replaces the running one. Leaving `mode` out doesn't
  serialise saves. `invalidates` returns the `Query.Tag`s a run makes stale.
- A Command lives in the file of the component that runs it, not in a shared `commands/` folder.
  When two components need the same write, share the service method and give each its own Command.
- `Command.make` is only for service-free bodies.
- A Command that can't know its caller's messages (a library's, such as `Router.replace`, or one
  two components issue) is adapted at the call: `Command.map` or `Command.asNoop` when it can't
  fail, `Command.match` when it can.
- `HtmlCommand.focus(ref, …)` and `HtmlCommand.scrollIntoView(ref, …)` act on an element named by
  `Html.ref` once the render is committed.
- Each run gets its own span. A workflow spread over several runs ("check, ask, then rename")
  keeps one trace: the first result carries its span as a `Command.SpanContext` field, the Model
  keeps it, and the next Command is issued with `.pipe(Command.withParentSpan(span))`.

## Subscriptions

A Subscription is a keyed Stream that runs while it's listed. Use one when you can say "while …".
Its key decides when it restarts, so keying on a counter that changes each edit makes a debounce:

```ts
subscriptions: ({ model }) => [
  model.draft !== model.saved &&
    Subscription.make("autosave", model.edits, () =>
      Stream.fromEffect(Effect.as(Effect.sleep("2 seconds"), NoteEditorMessage.RequestedSave()))),
]
```

- Its source must be the clock or a service, so tests can drive it.
- Save continuously like this instead of in a finalizer when the component leaves.
- To restart work when a prop changes without resetting the Model, key a Subscription on the prop.
- A bound child's Subscriptions keep running while it's unplaced: gate them on the Model.
- Document and window events are Subscriptions too: `HtmlSubscription.onDocument("keydown", handler,
  options)`, `shortcuts(table)`, `keySequences(table)`, `onWindow("focus" | "blur", handler)`,
  `onAnimationFrame((delta) => …)` gated on `model.running` with the delta capped. `capture: true`
  hears a press before any element can stop it.

## Queries

A component declares the data it shows in `queries`; the runtime watches each one and keeps its
last result beside the Model. A result that changes re-renders, with no message.

```ts
queries: {
  note: { query: GetNote, args: ({ props }) => ({ id: props.id }) },
  results: { query: SearchNotes, debounce: "300 millis", args: ({ model }) => ({ q: model.q }) },
  authors: { queryMany: GetUser, args: ({ props }) => props.authorIds.map((id) => ({ id })) },
}
```

- **The Model holds what the user did, never a copy of fetched data.** Read results as
  `h.queries.note` in `view` and `$.queries.note` in `update`, `head` and `subscriptions`, each an
  `AsyncResult`: `AsyncResult.match(h.queries.note, { onInitial, onFailure, onSuccess })`.
- `args` returns `undefined` to disable the query.
- Give an entry `onChange` only when `update` must react to a new result; it returns a message.
- While args change, the last Success stays with `waiting: true`; set `dropPrevious: true` when old
  results would mislead.
- The cache never retries a failed fetch: a fetcher that should retry does it itself.
- Server-pushed data is a `Query.StreamService` whose elements replace the entry's value; read the
  edits from `h.queries`, don't copy them into the Model.
- Queries live in a top-level `queries/` folder, because pages, components and server rendering
  all read them.

## Mounts

Work that needs an element's host node (measuring it, hosting a chart, map or editor) is a mount,
defined once at module level like a Command:

```ts
export const Measure = Mount.make("Measure", {}, (node: HTMLElement) =>
  Effect.sync(() => node.getBoundingClientRect().width))

h.div.onMount(Measure().pipe(Mount.map((width) => SnippetMessage.CompletedMeasure({ width }))))
```

- `Mount.make` ends with one result; `Mount.makeStream` sends one per emission for as long as the
  element lives. Both bodies get `(node, args, changes)`: `changes` starts with the current args
  and gives each render's args when they differ, so a widget follows the Model without being
  rebuilt.
- Annotate `node` with the node the body needs; `onMount` rejects another kind.
- Everything runs in the mount's Scope: acquire a widget with `Effect.acquireRelease`.
- An element takes one mount. Args are Schemas; one with no real Schema, such as a callback, needs
  `Schema.declare`.
- A body with nothing to report ends with `Effect.as(Component.noop)`.
- Mounts never run on the server or in `TestHost`.
- A prop that names a target for a mount to act on is fine (a `scrollTo` with an id) when the
  component says how to repeat a request; a counter prop that the child watches is not, since it
  replays when the child remounts.

## Forms

`Validation.make` takes each field's rules. The Model holds the form's `State` (values as typed,
touched, tried submit, server errors); `update` records `change`, `blur`, `submit` and `reject`.
Errors are never stored: `validate(state)` derives them, in `view` and `update` both, through one
shared function. An async check is a query whose args are `undefined` until `passes(state, field)`.
