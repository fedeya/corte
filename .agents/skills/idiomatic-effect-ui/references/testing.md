# Testing

Source: `ai-docs/src/90_ui/10_testing/` (Story, explore, Scene, Command, Play, headless, Case, the
whole app, the timeline) and `src/ui/testing` (Story, Scene, Play, Case, TestHost, Locator).

## Pick the narrowest level

| Level | Drives | Runtime | Use for |
|---|---|---|---|
| `Story` | `update`: sends messages, reads the Model | none | Logic: what a message does, which Commands run, what's emitted |
| `Scene` / `HtmlScene` | the view: clicks, types, reads what's shown | none | What a user sees and does |
| `Play` / `HtmlPlay` | the tree on `TestHost`, real Layers, children, Router | yes | How pieces work together; write few |
| `Case` | names one state for a Play and the browser workbench | | Fixtures shared by tests and review |
| `ssr` | renders on the server, then hydrates | yes | Server rendering and hydration |

Each kind gets its own file next to the component: `NoteEditor.story.test.ts`,
`NoteEditor.scene.test.ts`, `App.play.test.ts`. A Story or a Scene fails closer to the cause than a
Play.

## The rule all of them share

Every effect a step causes is accounted for before the test moves on. A message step (`send`,
`receive`, a click) throws while a Command it could race is still running, a query has no result,
or an event, send or ignored click hasn't been acknowledged. `make`'s end check, when the scope
closes, fails on anything left. Commands in `switch` or `queue` mode and streams overlap the next
message by design; `keepPending` lets another overlap on purpose. Use `start` (no end check) to
assert that a step throws.

## Story

```ts
it.effect("saves the draft and tells its parent", () => Effect.gen(function* () {
  const s = yield* Story.make(NoteEditor, { note })
  s.send(NoteEditorMessage.UpdatedBody({ body: "Oat milk" }))
  assert.deepStrictEqual(s.subscriptions, ["autosave:1"])          // asserted by key
  s.send(NoteEditorMessage.RequestedSave()).expectExact(SaveNote)   // pending as data
  s.resolve(SaveNote, NoteEditorMessage.SucceededSaveNote({ note: edited }))
  s.emitted(NoteEditorEvents.Saved({ note: edited }))               // acknowledged by naming it
}))
```

- Commands stay pending as data until a step resolves them: `resolve` with the message a matched
  Command returns, or the mapped value of a `Command.map`/`match`; `fail` with its typed error.
- `loaded("note", value)` writes a query's result; `given(model, { note })` starts from fetched
  data without sending `onChange`.
- `s.subscription(key, message)` delivers a Subscription's message.
- `Story.explore(Component, props, { messages, commands, invariant | transition, depth })` tries
  every settlement order up to `depth` and throws a shortest failing path as Story steps. A
  `transition` check against a small spec function catches what an invariant can't.
- `Story.parts(Headless, { model, props })` gets a headless component's parts with no runtime.
- `Story.fromLog` replays a `MessageLog`, query results and shared reads included.

## Scene

```ts
const s = yield* HtmlScene.make(NoteEditor, { note })
s.type(body, "Oat milk")
  .expect(body).toHaveValue("Oat milk")
  .click(HtmlLocator.role("button", { name: "Save" }))
  .expectExact(SaveNote)
```

- Locate as a user does: `HtmlLocator.role("button", { name })`, `HtmlLocator.label(...)`,
  `Locator.text(...)`; `Locator.tag` and `Locator.testId` when nothing a user sees names it.
- A parent's scene shows the content it passes to a child's slots, not the child's own view:
  emit for the child with `s.childEmit(Child, key, event)`, fail it with `s.childFailure`.
- Mounts: `expectMount(DrawChart({ points }))` asserts the rendered args and acknowledges the
  mount; `mounted(DrawChart, result)` sends what its body would produce.
- Shared state: `s.shared(Owner, value)` gives readers a value; `s.sent(Owner, message)`
  acknowledges a send.
- Document events: `s.fireDocument("keydown", { key: "Escape" })`; animation frames `s.frame(16)`;
  a custom element's event `s.fireElement(Binding, locator, event, detail)`, checked against the
  binding's Schemas.

## Play

A Play mounts on `TestHost` and drives the tree with the Scene's steps while effects run against
the Layers the test provides: a child's real view, a Command's real implementation, a Subscription
on `TestClock`, the Router. Global sources are test Layers: `TestGlobalEvents.layer` with
`TestGlobalEvents.fire(...)`, `TestAnimationFrames.layer` with `TestAnimationFrames.fire(16)`.
`TestHost.settle` waits for what's in flight, a lazy load included. `HtmlPlay.fromCase` starts a
Play from a `Case`; `TestHost.formatTimeline` prints a Play's message log, which `Story.fromLog`
replays.

## Testing a Command

Test a Command's implementation against a fake of the service it captures (`Notes`), through its
Layer, and check that a failure becomes the failure message. Provide fakes as Layers; don't mock
the runtime.
