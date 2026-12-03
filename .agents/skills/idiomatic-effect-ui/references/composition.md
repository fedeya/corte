# Composition and state ownership

Source: `ai-docs/src/90_ui/02_composition/` (children, slots, bound children, code splitting,
project structure), `03_headless/`, `05_state/` (who owns the state, shared state, nested owners,
Atoms) and `src/ui/Component.ts`.

## Children

Declare a child by calling it with the parent's `h`:

```ts
NoteEditor(h, {
  key: note.id,
  props: { note },
  onEmit: { Saved: () => NotePageMessage.SavedNote() },
  onFailure: () => NotePageMessage.FailedEditor(),
  fallback: () => h.p("The editor is unavailable."),
})
```

- A key names a child among its parent's children of one component; its path is `Name[key]`.
  Leave it out for the only child of that component. Two children of one component, and every row
  of a list, need their own key: a list of one unkeyed row works until the second row arrives.
- Two calls at one path are one instance: in `cond ? Listbox(h, a) : Listbox(h, b)` the Model
  carries over. Key each branch when it shouldn't.
- `onEmit` is optional, and is either a record with a handler per event tag or one function
  `(event) => Msg | undefined`. Prefer the record: it's exhaustive, so a new event doesn't compile
  until the parent handles it. Any handler can return `undefined` to ignore an event.
- Every child is a failure boundary: a failed child shows `fallback` and stays down until its key
  changes.
- To restart a child (a wizard), stop rendering it or change its key; it mounts fresh.

## Who owns the state

Give each value one authoritative source:

- If the caller sets the value or can refuse a change: a **controlled prop**. The component reads
  it from props and emits what the user asked for; its Model holds only interaction state the
  caller would never store (a typeahead buffer).
- If nobody outside decides it: the **Model**.
- A prop read only in `init` is a **seed**, named `initial*`. Later changes don't reach the Model.
- Observing a value doesn't move ownership: part values, shared reads, reports and event payloads
  let others observe it.

| Direction | A current value | A request or something that happened |
|---|---|---|
| Parent to child | props | props |
| Child to parent | a headless child's part values | `events` |
| Owner to descendants | `shares` | `reads.onChange` |
| Descendant to owner | `report` and `collects` | `receives` and `$.send(Owner)` |

A send happens once and isn't withdrawn when the sender unmounts; a report goes away with its
reader. If a fact should stop being true when the sender unmounts, use the current-value column.

A parent has only props. "Open the import wizard" renders the wizard
(`model.importing && Wizard(h, …)`), which emits `Finished` or `Cancelled`. "The dialog must stay
open" is an `open` prop.

Compiles and shouldn't be written (`05_state/10_who-owns-the-state.ts`):

- **Mirroring a controlled prop**: a live `open` prop and a Model copy the component's own buttons
  set. Two sources for one value.
- **Routing around the owner**: handing an owner's parts to a child as props, a second route to a
  value a reader already gets through `h.reads`.
- A counter prop that a child watches to repeat a request: it replays on remount.

Disabled suppresses interaction and value-changing requests; read-only suppresses only the
value-changing ones (focus, navigation, opening a popup still work). Choose a popup by who decides
it closes: an `open` prop means `.popover("manual", open)` with Escape and outside presses reported
as dismissal requests; `.popover("auto", open)` with a `toggle` handler only when the component
owns `open`; a controlled modal is a dialog with `.modal(open)`.

## Slots

A component with a `view` takes markup from its parent in named slots: `slots: ["summary", "body"]`
in the definition, `h.slots.body` in `view`, once per render. The content is the parent's: its
handlers send the parent's messages, and its services come from where the parent declared the
child. Use slots when the child owns the frame and its state and the parent owns what goes inside.
A component can't have both `slots` and `parts`.

## Headless components

A component finished with `parts` instead of `view` owns behaviour (Model, `update`, Commands,
keyboard, ids, ARIA) but no markup. The consumer calls it with `h` and a `view` closure that applies
each part to a builder of its own:

```ts
Listbox(h, {
  props: { options, selected },
  onEmit: { Picked: ({ id }) => PickerMessage.PickedLink({ id }) },
  view: (listbox) => h.div(listbox.trigger(h.button).children("Open"), /* … */),
})
```

- Pass rows as Schema data in props; keep richer row content in the closure, looked up by id.
- The closure runs whenever the consumer renders: wrap a headless child in a small normal
  component when the consumer renders often.
- A control the parent lays out but that starts the child's work is a part
  (`tagPicker.remove(h.button, tag)`), and its event goes through the child's `update`.
- Build on another headless component with `p.child(Listbox, { props, onEmit, parts })`; the
  component owns the child.
- A headless component can't be mounted, routed to, provided as a feature, or loaded lazily.

## Shared state

An owner is a headless component with `shares`; every component in its closure, at any depth,
can read the value:

```ts
shares: { value: ({ model }) => ({ open: model.open }), receives: ["FocusedTooltip", "BlurredTooltip"] }
```

- A reader lists `reads: { provider: TooltipProvider }` and reads `h.reads.provider` in `view`,
  `$.reads.provider` in `update`. It doesn't copy the value into its Model.
- `$.send(Owner, message)` reaches the nearest owner above, for tags in `receives`.
- The long entry form adds `optional: true`, `report` (for an owner with `collects`) and `onChange`
  (a message when the value changes).
- A read or send adds `Component.Shared<"Name">` to the requirements, unless the owner's entry is
  `optional`, and the owner's closure removes it, so a missing required owner is a type error
  where the tree is mounted. Use distinct owner names.
- `reads: { parent: { owner: "self", optional: true } }` reads the nearest instance of the same
  component, as a submenu does.
- Every reader re-renders when the value changes: keep readers few and the value small, and put
  normal components directly under an owner.

### Atoms as owners

When the state already lives in effect Atoms, or code outside the tree reads and writes it too (a
global shortcut, a sync worker), share the Atom instead of writing an owner component:
`UiAtom.share(atom, { name, schema })`, or `UiAtom.family(family, { name, schema })` for one Atom
per id. Readers list it in `reads` like an owner (`starred: { owner: Starred, select: (_model,
props) => props.noteId }`) and write it with the silent Commands `Starred.set(...)` and `refresh`.
A reader requires `AtomRegistry` instead of `Component.Shared<...>`. Give the Atom `Atom.keepAlive`
or an idle TTL, or it resets when its last reader unmounts. State only the tree uses still belongs
in a Model.

## Bound children

A child that the view stops declaring unmounts: its Model goes and its Commands are interrupted.
That's the default; keep it when the child has nothing to keep while it's absent. When the user
should find it as they left it (a tab with a half-filled form, a wizard step, a panel a toggle
hides), bind it in `children` on the definition and place it from the view:

```ts
Html.component({
  name: "NoteTabs",
  props, model, message,
  children: ($) => ({
    scratchpad: Component.child(NoteEditor, { key: "scratchpad", props: { note: scratchpad } }),
    editors: Component.childMany(NoteEditor, {
      keys: Object.keys($.model.open),
      props: (id) => ({ note: $.model.open[id]! }),
      onEmit: { Saved: (_event, id) => NoteTabsMessage.SavedNote({ id }) },
    }),
    activity: $.model.showActivity && $.model.active !== null &&
      Component.child(NoteActivity, { key: $.model.active, props: { noteId: $.model.active } }),
  }),
}).make({
  init, update, // as usual
  view: (h, model) =>
    model.active === null
      ? h.children.scratchpad()
      : h.children.editors(model.active, { fallback: () => h.p("This note couldn't be opened.") }),
})
```

- A bound child starts with its parent, before any view places it, and lives while the parent
  does and its entry resolves to the same component and key. `children` reads the current Model,
  props and queries; `props` and `onEmit` are re-read after every update, so a hidden child still
  gets fresh props and reports to its parent.
- `undefined`, `null` or `false` unbinds an entry and ends the child; a key that leaves a
  `childMany`'s `keys` ends that one; a changed key starts it over.
- An unplaced child keeps its Model, query results, Subscriptions and running Commands; its view
  stops and its nodes go, so focus, scroll and uncontrolled input text are lost. To keep the nodes
  too, place it inside an element hidden with `hidden`.
- Every bound child runs whether it's shown or not: don't bind a long list's rows to save a
  render. Placing one child twice in a render fails the parent.
- A bound child reads shared state and Layers from its parent, not from where it's placed. Its
  requirements join the parent's even while unplaced.

## Features and lazy pages

- A child by service: `Feature.Service` declares a component's contract, `X.render(h, { key,
  fallback })` places it, and `X.toLayer(Implementation)` provides one. Use a feature to swap an
  implementation.
- A page most visits don't show: `Component.lazy("SearchPage", () => import(...).then((m) =>
  m.SearchPage))`, called as the component would be, with a `fallback`. Any static import of the
  page's module pulls it back into the entry chunk. Don't put `effect/ui` in one vendor chunk.

## Laying out an app

```text
src/
  App.ts                      root component, imports pages
  routes.ts                   AppRoute, outside pages/ and apart from App.ts
  domain/Note.ts              Schemas, errors, Query.Tags; imports nothing else of the app
  queries/GetNote.ts          one query per file; flat, then feature folders
  components/                 app components shared by features or pages
  kit/                        headless primitives no feature owns
  notes/services/Notes.ts     a feature's service and its Layers
  notes/components/NoteEditor.ts   a component and its Commands
  pages/notes/NotePage.ts     one file per route, folders mirroring the URL
```

Import `domain`, `queries` and `components` through `package.json` subpath imports
(`#domain/*`); everything else is relative with its `.ts` extension. Pages import features, shared
components and queries; nothing imports pages.
