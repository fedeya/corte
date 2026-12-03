# Naming

Source: `ai-docs/src/90_ui/01_basics/20_naming.ts`, which follows Foldkit's
(https://foldkit.dev/best-practices/messages), with five differences listed at the end, and the
naming the other `90_ui` examples use (owners, closures, events that request).

## Messages are facts

A message says what happened, never what to do; `update` decides what the fact means for the
current Model. `Set*`, `Update*` as commands, and bare imperatives such as `Save` or `GoHome` are
out.

| Thing | Name | Example |
|---|---|---|
| Message from a view handler | Verb first, past tense: the cause, then the control | `ClickedDiscard`, `UpdatedBody`, `PressedKey`, `ToggledActions` |
| Message from a Command or mount result | `Succeeded`, `Failed` or `Completed`, then the definition | `SucceededSaveNote`, `FailedSaveNote`, `CompletedMeasure` |
| Message from a Subscription or stream mount | The fact the source reported | `Ticked`, `ChangedRoute`, `MovedPointer` |
| Message from a child's event | The event's verb, then the parent's name for the child | `ToggledNotify`, `SavedNote`, `PickedLink` |
| Message from a child's failure | `Failed`, then the parent's name for the child | `FailedEditor` |
| Message with more than one cause | The fact the causes share | `RequestedSave` (form, Ctrl+S, autosave) |
| Two events a payload could tell apart | One message each | `FocusedSearchInput`, `BlurredSearchInput` |
| Event that reports | What is already so, past tense, no cause | `Settled`, `Highlighted`, `Submitted` |
| Event that requests | `Requested` plus the change, or the user's act | `RequestedOpen`, `RequestedClose`, `Toggled`, `Picked` |
| Command | Imperative, for what its body does | `SaveNote`, `WaitBeforeDismissal` |
| Mount | Imperative, for what it does to the element | `DrawChart`, `Measure`, `TrackPointer` |
| Parts argument of a headless component | The component's name in camel case, in full | `listbox`, `tooltipProvider` |

- A Command result is `Succeeded`/`Failed` when the Command can fail, `Completed` otherwise.
- Name a Command for what its body does, not for what `update` does with its result: a timer
  before a toast is dismissed is `WaitBeforeDismissal`, not `DismissAfter`.
- One message is one fact. A payload the view writes as a literal is choosing between two facts,
  which is the tag's job: focus and blur are two messages, not `ChangedFocus({ focused })`. Keep
  one message when one event reports a value (`UpdatedBody({ body })`) or says which of many
  (`UpdatedField({ name, value })`, `PressedKey({ key })`).

## Events report or request

If the parent ignored the event and what its name says would still be true (the component's own
Model, the DOM, a finished gesture), it reports: a past-tense fact. If it carries or implies a new
value for a prop, it requests: `Requested` plus the change. It may take the user's act instead
(`Toggled({ checked })`, `Picked({ value })`) only when every emit follows the user acting on the
component and the payload carries the value asked for. Keep `Opened`, `Closed`, `Dismissed` for a
component that owns that state.

A parent's message for a child's event always names the child, because it sits in a union with
the parent's other messages: a `Select`'s `RequestedOpen` becomes `RequestedOpenSelect`, its
`Picked` becomes `PickedSelectChoice`.

## No no-op messages

Never write `Noop`, or a tag added only so a result has something to send. A Command with nothing
to report ends in `Component.noop`: a `Command.Service` omits `success`; any other Command pipes
through `Command.asNoop`. A mount that reports nothing returns `Component.noop` too. The log still
records them, with `silent: true`. A message that names something that happened is not a no-op
even when `update` returns the Model unchanged.

## Definitions, owners, closures

- A definition's binding and its name string match: `const DrawChart = Mount.make("DrawChart", ...)`.
  A `Command.Service` keeps a feature prefix, `"notes/SaveNote"`; the rule applies to the last
  segment.
- A component that exists to be an owner takes the `Provider` suffix (`TooltipProvider`); a
  reader names it `provider` in `reads`. A control that also shares state keeps its own name, and
  the reader names the entry for its role: `group`, `fieldset`, `parent`. A reader of several
  owners names each after its owner (`tooltip`, `theme`).
- A headless component's closure argument is its name in camel case, in full:
  `view: (listbox) => listbox.trigger(h.button)`. One letter reads like the names the library fixes
  (`h` builders, `p` parts, `$` update, `s` scene). A reserved word becomes `parts`; a clash adds
  `Parts`; two nested get a role, `outerDialog` and `innerDialog`.
- View functions are CapitalCase, like components: `Card`, `Field`.
- A definition split into pieces is `<Name>Def`, not exported. The component without Layers is
  `<Name>NoDeps`; with them, the plain `<Name>`.
- A prop read only in `init` is `initial*`.

## Where Effect UI differs from Foldkit

- A child declares what it tells its parent in `events` (Foldkit's OutMessages).
- There is no `Got*`: a parent maps a child's events in `onEmit`, named for the event's verb and
  the parent's name for the child.
- A message in an owner's `receives` has no prefix: a fact, or `Requested` plus the change.
- A Command or mount with nothing to report needs no `Completed*`: `Component.noop` is enough.
- A parent can't send a child a message. Foldkit's `informOf*` InMessages become props.
