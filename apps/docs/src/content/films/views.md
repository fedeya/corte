---
title: Views
summary: Write the views a film draws, split them into functions, and let a caller fill parts of one through slots.
order: 1
---

A view draws what a shot shows. Write one for each picture in the film, and split a large one into functions or slots as it grows.

## Views

```ts
import { Schema } from "effect"
import { Animation, Video } from "corte-video"

export const LowerThird = Video.view({
  name: "LowerThird",
  props: Schema.Struct({ name: Schema.String }),
  reads: { time: Video.Time },
  view: (h) => {
    const { name } = h.props
    return h.group
      .overlap({ padding: 96, align: { x: "start", y: "end" } })
      .children(
        h.label
          .style({ fontSize: 56, fill: "#FFFAED", opacity: Animation.progress(h.reads.time, { length: "0.4 seconds" }) })
          .children(name),
      )
  },
})
```

`Video.view` takes a name, a Schema for its props and a function that returns what to draw. The declared props are on `h.props`.

A view doesn't get its moment, the fonts or the frame's size as props. It names what it reads in `reads`, and finds each one on `h.reads`:

| Key | Holds |
|---|---|
| `Video.Time` | The moment: the shot's `age` and what `remaining` of it, in seconds, its `fps`, and `at`, the same instant in the whole film. See [The moment](/docs/films/time). |
| `Video.Fonts` | The film's default and fallback faces. Pass a face to `Text.layout` to measure it directly. |
| `Video.Size` | The width and height the view is drawn at. |
| `Cut.Cut` | The whole film, laid out: every shot and where it starts. See [Reading the cut](/docs/films/timeline#reading-the-cut). |

## View functions

To split a view up, write plain functions that take `h` and return an element. Name them in CapitalCase, like views. `Video.H` is the type of `h`.

```ts
import { Video } from "corte-video"

const Card = (h: Video.H, title: string) =>
  h.group
    .geometry({ width: 400, height: 200 })
    .overlap({ padding: 24 })
    .style({ fill: "#FFFAED", radius: 12 })
    .children(h.label.style({ fontSize: 32, fill: "#141222" }).children(title))

export const Board = Video.view({
  name: "Board",
  view: (h) =>
    h.group
      .row({ gap: 40 })
      .geometry({ align: "center" })
      .children(Card(h, "Brief"), Card(h, "Due Friday").style({ opacity: 0.8 })),
})
```

Leave the return type off. Annotated as `Video.Content`, the result loses its methods, and a caller can no longer chain `.style()` on it.

TypeScript checks what each builder may hold, including one a view function returns: a label takes text and spans, a span takes text, and a mask belongs in a group, layer or camera. What components and slots return is checked by the preview and the export instead.

Effect UI's `.forward()` keeps the inner builder open for more styling. When the wrapper changes what the parent sees, finish the builder with `View.build` before you place it:

```ts
import { Video } from "corte-video"
import { View } from "effect/ui"

const Title = (h: Video.H) => {
  const word = h.span.forward((span) => h.label.children("Puerto ", span))
  return h.group(View.build(word.children("Sur"), []))
}
```

## Slots

Use slots when a view owns the layout and the caller supplies parts of the picture. A view function shares drawing code. A `Video.view` gives a reusable drawing its own props or reads. `Video.view` and `Video.component` take the same Effect UI slots.

```ts
import { Video } from "corte-video"
import { View } from "effect/ui"

const Panel = Video.view({
  name: "Panel",
  slots: ["title", "body"],
  view: (h) =>
    h.group
      .column({ padding: 24, gap: 12 })
      .geometry({ width: 400 })
      .children(h.label.style({ fontSize: 32 }).children(h.slots.title), h.slots.body),
})

export const Board = Video.view({
  name: "Board",
  reads: { time: Video.Time },
  view: (h) =>
    Panel(h, {
      slots: {
        title: "Progress",
        body: View.toNode(h.rect.geometry({ width: Math.min(h.reads.time.age * 120, 352), height: 8 })),
      },
    }),
})
```

The caller builds slot content with its own `h`, so a component passed in a slot reads the caller's time and size. The receiving view decides where the slot goes.

- Place each slot at most once per render.
- An omitted slot draws nothing. Content for a slot the receiver doesn't place doesn't mount.
- A slot takes builders, child components and arrays of content.
- A slot placed straight in a group takes drawings. For a plain string, put the outlet inside a label, as `title` is above.
- To preview or prerender `Panel` with `VideoUI`, draw its caller, `Board` here.

:::Callout{tone="tip"}
If TypeScript reports excessive type instantiation for a builder in a slot, wrap it in `View.toNode(builder)`. It hands over the finished node, with the same drawing and requirements.
:::
