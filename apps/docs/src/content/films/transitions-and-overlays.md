---
title: Transitions and overlays
summary: Blend one shot into the next with a built-in or custom transition, and draw a logo or a name over the picture.
order: 4
---

A transition blends a shot into the one before it. An overlay draws a view on top of the picture, such as a logo or a name over an interview.

## Transitions

Give a shot a `transition`, and it comes in over the end of the previous one:

```ts
import { Effect } from "effect"
import { Film, Transition, Video } from "corte-video"

const Day = Video.view({ name: "Day", view: (h) => h.group.style({ fill: "#FFD048" }) })
const Night = Video.view({ name: "Night", view: (h) => h.group.style({ fill: "#141222" }) })

export const timeline = Effect.gen(function* () {
  yield* Film.shot(Day, Effect.sleep("2 seconds"))
  yield* Film.shot(Night, Effect.sleep("2 seconds"), {
    transition: Transition.iris("0.6 seconds", { at: { x: "30%", y: "60%" } }),
  })
})
```

The transition is centred on the cut, so neither shot gets shorter.

| Transition | What it does | Props |
|---|---|---|
| `Transition.fade(over)` | The incoming shot fades in over the outgoing one. | None |
| `Transition.wipe(over, props?)` | The incoming shot is revealed from an edge. | `from`: `"left"`, `"right"`, `"top"` or `"bottom"` |
| `Transition.slide(over, props?)` | Both shots slide together from an edge. | `from`, `"right"` by default |
| `Transition.iris(over, props?)` | The incoming shot opens through a growing circle. | `at`: `{ x, y }` in px or `%` |
| `Transition.slice(over, props?)` | The outgoing shot is cut in two and its halves part. | `angle` in degrees |
| `Transition.zoom(over, props?)` | The incoming shot fades in as it settles from a scale. | `scale`, `1.12` by default |

To change a transition's easing, pipe it through `Transition.easing(Easing.easeOut)`. It takes any [easing curve](/docs/animation/easing).

## Your own transition

Every built-in transition is made with `Transition.make`, and so is yours: custom choreography, something that crosses the seam, a filtered dissolve or a shader. Here a shader burns the outgoing shot away:

```ts
import { Effect, Schema } from "effect"
import { Easing, Film, Pixels, Transition, Video } from "corte-video"

const from = Pixels.input.picture("outgoing")
const to = Pixels.input.picture("incoming")
const Burn = Pixels.source("Burn", {
  params: Schema.Struct({ progress: Schema.Finite }),
  sksl: Pixels.sksl`
  half4 main(float2 p) {
    float2 uv = p / canvasSize;
    half4 a = ${from.sample}(uv);
    half4 b = ${to.sample}(uv);
    half t = half(smoothstep(progress - 0.05, progress + 0.05, uv.x + sin(uv.y * 10.0) * 0.04));
    return mix(b, a, t);
  }`,
})

const PaperBurn = Transition.make("PaperBurn", {
  easing: Easing.easeInOut,
  view: (h, { outgoing, incoming, progress }) =>
    h.pixels.source(Burn.with({ progress, outgoing, incoming })).geometry({ width: "fill", height: "fill" }),
})

const Day = Video.view({ name: "Day", view: (h) => h.group.style({ fill: "#FFD048" }) })
const Night = Video.view({ name: "Night", view: (h) => h.group.style({ fill: "#141222" }) })

export const customTransition = Film.make({
  video: { width: 1920, height: 1080, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      yield* Film.shot(Day, Effect.sleep("2 seconds"))
      yield* Film.shot(Night, Effect.sleep("2 seconds"), { transition: PaperBurn("0.8 seconds") })
    }),
})
```

The transition's `view` gets `{ outgoing, incoming, progress }`. The two shots are ordinary drawings: place them in `h.group`, `h.layer`, `h.mask` or a named input of `h.pixels.source`, even more than once. `Transition.make` returns a function that takes the length, as the built-in ones do. [Shaders](/docs/pixels/shaders) covers writing the shader.

## Overlays

`yield* Film.overlay(Logo)` draws a view over the picture from now until the Scope it was started in closes.

```ts
import { Effect, Schema } from "effect"
import { Film, Video } from "corte-video"

const Interview = Video.view({ name: "Interview", view: (h) => h.group.style({ fill: "#22203A" }) })
const Logo = Video.view({
  name: "Logo",
  view: (h) =>
    h.group
      .overlap({ padding: { x: 80, y: 56 }, align: { x: "end", y: "start" } })
      .children(h.label.style({ fontSize: 28, fill: "#FFFFFF" }).children("corte")),
})
const Name = Video.view({
  name: "Name",
  props: Schema.Struct({ name: Schema.String }),
  view: (h) => {
    const { name } = h.props
    return h.group
      .overlap({ padding: 96, align: { x: "start", y: "end" } })
      .children(h.label.style({ fontSize: 56, fill: "#FFFFFF" }).children(name))
  },
})

export const timeline = Effect.gen(function* () {
  yield* Film.overlay(Logo) // over the whole film
  yield* Film.shot(
    Interview,
    Effect.gen(function* () {
      const name = yield* Film.overlay(Name, { props: { name: "Ada" } })
      yield* Effect.sleep("3 seconds")
      yield* name.stop // the name goes, the interview goes on
      yield* Effect.sleep("5 seconds")
    }),
  )
})
```

- Started inside a shot's program, an overlay belongs to that shot. It ends at the cut and transitions with the shot.
- Started outside every shot, it stays over the whole film, drawn once and whole over each transition.
- `.stop` takes it off sooner.

An overlay's props are given in `props`. Its view reads `Video.Time` counted from the overlay's own start, so it can animate its entrance. A later overlay draws over an earlier one, and captions draw over them all.
