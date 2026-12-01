# The Effect underneath

Effect UI code is ordinary Effect code where it touches services, Commands, mounts, Subscriptions
and tests. Source: `node_modules/effect/AGENTS.md` and the patterns Effect UI's examples use. For
depth, read the [Effect skill](../../effect/SKILL.md).

## Writing effects

- Inline code is `Effect.gen(function* () { … })`. A reusable function that returns an Effect is
  `Effect.fn("name")(function* (…) { … }, ...combinators)` when a tracing span helps (the name
  matches the binding), or `Effect.fnUntraced` in library code and hot paths. Don't write functions
  that only wrap and return an `Effect.gen`.
- Attach behaviour with combinators: `.pipe(...)` on an Effect, extra arguments to `Effect.fn`
  (never `.pipe` on `Effect.fn`).
- Raise an error with `return yield* new MyError({...})`, so TypeScript knows the function stops.
- In a Command body, turn the typed failure into the consumer's message with `Effect.match`; in a
  mount, return `Component.noop` with `Effect.as` when there's nothing to report.

## Data is Schema

- All validation and domain modelling is `Schema`; don't hand-write predicates or parsers. Decode
  unknown input at its boundary and derive types from the Schemas (`typeof X.Type`).
- Errors are `Schema.TaggedError` classes; handle them by tag (`Effect.catchTag`,
  `Effect.catchTags`).
- Messages and events are `UiSchema.TaggedEnum`s. A Model is usually a `Schema.Struct`, but any
  Schema works: `Schema.Null`, `Schema.String`, a union, a `Schema.Class`. Secrets are
  `Schema.Redacted`.
- A `domain/` folder holds Schemas, their types and errors, pure functions over them and
  `Query.Tag`s, and imports nothing else of the app.

## Services and Layers

- A service is a `Context.Service` class with its interface as a type parameter, and Layers that
  build it (`Layer.effect`, `Layer.succeed`). Prefer services to encapsulate behaviour.
- Effect UI's definitions follow the same shape: `Command.Service`, `Query.Service`,
  `Query.StreamService` and `Query.InfiniteService` declare only Schemas and options, and `toLayer`
  attaches the implementation, capturing its services once per build. A `Feature.Service`'s
  `toLayer` takes the component that implements it instead.
- Provide where the lifetime is owned: a component provides its domain Layers with
  `Component.provide`; an entry module provides platform Layers and launches with
  `Layer.launch(...)`, or `NodeRuntime.runMain` / `BunRuntime.runMain` for a process.
- Resources are scoped: `Effect.acquireRelease` inside a mount or a Layer, closed with its Scope.

## Time, streams and tests

- Time comes from the clock: `Effect.sleep`, `Schedule`, `DateTime` instead of `Date` and
  `Date.now`. Subscriptions are built on the clock or a service so `TestClock` can drive them.
- A Subscription is a `Stream`; a stream mount uses `Stream.callback` with a queue, inside the
  mount's Scope.
- Tests use `@effect/vitest`'s `it.effect`, which provides the Scope that Story and Scene end
  checks run in. Provide fake services as Layers.
