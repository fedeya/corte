# Parity with upstream shapes

"Is it idiomatic?" is too abstract to answer well, and an API that works never fails a test for
being unidiomatic. So compare shapes instead. For every API that is new, changed, or extended by a
change, name its closest twin in Effect UI or Effect, write both signatures side by side, and look
at each difference. A difference with a reason the code or the docs state is a design decision; one
without a reason is a finding, however small.

Extending an existing API counts: adding an option to a function is the moment to check the rest
of its signature against its twin, not only the new option. Code that copies the repository's own
conventions inherits whatever they got wrong.

## How to compare

1. Find the twin. Look in the first-party vocabularies (`Html`, `OpenTui`), the `ai-docs` examples,
   and `Effect`'s modules. Pick what plays the same role: a definition with a name, a component
   factory, a service, a builder method.
2. Write the two shapes down, from the installed sources, not from memory:

   ```text
   a wrapper  Lib.view({ name, props, view: (h, props) => … })   model: Schema.Struct({})
   upstream   Html.component({ name, props, model, message }).make({ view: (h, model) => …, init })
              a component without state: model: Schema.Null, init: () => null; props are h.props
   ```

   Here the wrapper's second argument means the props where Effect UI's means the Model, and its
   empty Model is a struct where Effect UI's is `Schema.Null`: two deviations, unless it says why.

3. For each difference (argument order, what an argument means, names, defaults, what's required,
   what's returned), find the stated reason. If none is stated, report it as a deviation, with the
   upstream shape as the fix.

## Twins to compare against

Each row is from the installed sources (`effect/AGENTS.md`, `effect/ai-docs/src/90_ui` and its
`fixtures/`, `effect/src/ui`, the rest of `effect/ai-docs`). Paths below are under
`ai-docs/src/90_ui/` unless they start with `src/`.

| Role | Upstream shape | Where |
|---|---|---|
| A component | `Html.component({ name, props, model, message, events })`, then `.make({ init: ($) => …, update, view: (h, model) => … })`; props are `$.props` and `h.props` | `fixtures/notes/components/NoteEditor.ts` |
| A component without state | `model: Schema.Null`, `init: () => null` | `05_state/40_shared-state.ts` (`Tooltip`, `FormatToolbar`) |
| A component without messages | `message: Schema.Never` | `01_basics/20_naming.ts` |
| A stateless wrapper | A view function, not a component: `const Card = <M>(h: Html.H<M>) => h.section.class("card")`, CapitalCase, returning its builder | `01_basics/60_view-functions.ts` |
| A component factory for a vocabulary | `Component.withElements(vocabulary)`, as `Html.component` is | `src/ui/Component.ts` |
| Logic for several hosts | `Component.define({ name, model, message }).logic({ init, update })`, finished with `Html.component(Logic).make({ view })` | `12_hosts/10_sharing-logic.ts` |
| A named definition | Binding and name string match: `const DrawChart = Mount.make("DrawChart", …)`; a feature prefix is allowed, `"notes/SaveNote"` | `01_basics/20_naming.ts` |
| A data source | `class GetNote extends Query.Service<GetNote>()("notes/GetNote", { args, success, error, staleTime, tags })` with `static readonly layer = this.toLayer(…)` | `fixtures/queries/GetNote.ts` |
| A side effect | `class SaveNote extends Command.Service<SaveNote>()("notes/SaveNote", { args, success: ConsumerMessage, mode, invalidates })`, `toLayer` | `fixtures/notes/components/NoteEditor.ts` |
| Work on a host node | `Mount.make(name, { args }, (node, args, changes) => effect)`, issued with `.onMount(Def(args).pipe(Mount.map(toMessage)))` | `07_browser/10_mounts.ts` |
| A swappable child | `class NoteActivity extends Feature.Service<NoteActivity>()("NoteActivity", { props })`, placed with `.render(h, { key, fallback })` | `fixtures/notes/components/NoteActivity.ts` |
| State many descendants read | An owner with `shares`, readers with `reads: { provider: Owner }`, `h.reads.provider`; or an Atom through `UiAtom.share` | `05_state/40_shared-state.ts`, `60_sharing-atoms.ts` |
| A child that outlives the view | `children: ($) => ({ editor: Component.child(Editor, { key, props }) })` on the definition, placed with `h.children.editor()` | `02_composition/50_bound-children.ts` |
| A builder method | Returns `this`; repeated calls of a merging setter merge, `undefined` unsets | `src/ui/View.ts`, OpenTUI's `style` |
| A typed host property | A setter named for the property, `.value(v)`, `.placeholder(p)` | OpenTUI, `Html.customElement` |
| A service | `class X extends Context.Service<X, Interface>()("pkg/X")` with Layers, required in `R`, provided at the edge | `effect/AGENTS.md`, Writing Effect services |
| A service with a default | `Context.Reference<A>("pkg/X", { defaultValue: () => … })`, for configuration, flags and anything with a real default | `effect/ai-docs/src/01_effect/03_services/10_reference.ts` |
| A reusable effectful function | `Effect.fn("name")(function* (…) { … })` or `Effect.fnUntraced`, never a function that only returns an `Effect.gen` | `effect/AGENTS.md` |
| An expected failure | A `Schema.TaggedError` in the error channel | `effect/AGENTS.md` |

## Reporting

List deviations apart from bugs, in a table, every one, small ones included:

| API | Upstream twin | Difference | Stated reason | Fix |
|---|---|---|---|---|

Ranked together with bugs, an API that works always comes last and is cut.
