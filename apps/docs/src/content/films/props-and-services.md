---
title: Props and services
summary: Render one film in several formats from JSON input, and give its timeline the services it needs.
order: 7
---

Props make one film render in several formats or with different text, chosen on the command line. Services give the timeline what it needs from outside, such as a tempo, a voice or data of your own.

## Props

Give `Film.make` a props Schema, and pass JSON to `--input`. Both `video` and `timeline` receive the same decoded props:

```ts
import { Effect, Schema } from "effect"
import { Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  props: Schema.Struct({ text: Schema.String }),
  view: (h) => {
    const { text } = h.props
    return h.label.geometry({ align: "center" }).style({ fontSize: 96, fill: "#FFFFFF" }).children(text)
  },
})

export default Film.entry(
  Film.make({
    props: Schema.Struct({
      title: Schema.String,
      vertical: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    }),
    video: ({ vertical }) => ({
      width: vertical ? 1080 : 1920,
      height: vertical ? 1920 : 1080,
      fps: 30,
    }),
    timeline: ({ title }) => Film.shot(Title, Effect.succeed({ text: title }), { length: "3 seconds" }),
  }),
)
```

```sh
corte render Promo.ts --input '{"title":"Hi"}' --output wide.mp4

echo '{"title":"Hi","vertical":true}' > tall.json
corte render Promo.ts --input tall.json --output tall.mp4
cat tall.json | corte timeline Promo.ts --input - --json
```

The title is required, and an omitted `vertical` defaults to `false`. Unknown keys fail validation. A film without `props` accepts only `{}`. For a fixed format, keep writing `video: { width: 1920, height: 1080, fps: 30 }`.

`--input` reads JSON inline, from a file or from standard input:

- An argument that is itself valid JSON is read inline.
- `--input -` reads one JSON value from standard input until it ends.
- Anything else is a path. Write `./true` for a file named `true`, or `./-` for a file named `-`.

Keep `video` pure. corte checks its width, height and frame rate before services start or the timeline runs. The timeline then sets the duration at that rate, and views read the size from `Video.Size`.

### Props from code

In your own program, `yield* Film.format(film, props)` gives the size and frame rate without loading assets. `Film.format` and `Film.prepare` take decoded props, and you can leave them out when the schema accepts `{}`. To start from JSON, decode it first with `yield* Film.decodeInput(film, input)`. After preparation, `prepared.video` also has `durationInFrames`.

## Services

What the timeline needs, such as a `Tempo`, a voice or a service of your own, shows up in the film's type. `Film.provide` gives it, as `Effect.provide` does:

```ts
import { Context, Effect, Layer } from "effect"
import { Film, Video } from "corte-video"

class Stats extends Context.Service<Stats, { readonly visitors: number }>()("Stats") {}

const Count = Video.view({
  name: "Count",
  view: (h) => h.label.geometry({ align: "center" }).style({ fontSize: 72, fill: "#FFFFFF" }).children("…"),
})

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const { visitors } = yield* Stats
      yield* Film.shot(Count, Effect.void, { length: `${Math.min(10, visitors)} seconds` })
    }),
}).pipe(Film.provide(Layer.succeed(Stats, { visitors: 4 })), Film.entry)
```

`Film.entry` doesn't compile until everything the `corte` command can't provide is provided, and the error names what's missing.

Layers are built once per render, before the assets load. A connection opened in one serves every frame and closes when the render ends. This is where real work belongs, such as fetching data: the timeline itself [runs more than once](/docs/films/timeline#what-a-timeline-may-do).

A shot's view can't read a service. Pass what it needs as props, from the timeline.
