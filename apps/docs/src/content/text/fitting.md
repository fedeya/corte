---
title: Layouts that fit their box
summary: Write one view that works at any frame size or in any cell, and lay text out yourself when a drawing has to follow its lines and letters.
order: 3
---

A view that fills the box it's given renders 16:9, 9:16 or a grid cell from the same code. Use this guide when one design has to work at several sizes, or a drawing has to follow a text's lines wherever they break.

## One view at any size

```ts
import { Schema } from "effect"
import { Video } from "corte-video"

export const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ title: Schema.String }),
  view: (h) => {
    const { title } = h.props
    return h.group
      .column({ padding: 96, gap: 32, align: "center", justify: "center" })
      .geometry({ width: "fill", height: "fill" })
      .children(
        h.label.style({ fontSize: 120, fill: "#FFFAED", minFontSize: 64, textAlign: "center" }).children(title),
        h.label.style({ fontSize: 44, fill: "#CCB7FF" }).children("TypeScript in. MP4 out."),
        h.group
          .row({ padding: { x: 40, y: 16 } })
          .style({ fill: "#DCFF47", radius: 16 })
          .children(h.label.style({ fontSize: 40, fill: "#141222" }).children("Start")),
      )
  },
})
```

A group with a size lays its children out inside it. This card fills its frame: the title wraps at its width and shrinks toward its `minFontSize` to fit the height the rest leaves. Children with `grow` share what's left over.

## Cards in a grid

A grid sizes its cells, and each cell's content fills its cell, so cards line up:

```ts
import { Schema } from "effect"
import { Video } from "corte-video"

export const Grid = Video.view({
  name: "Grid",
  props: Schema.Struct({ features: Schema.Array(Schema.String) }),
  view: (h) => {
    const { features } = h.props
    return h.group
      .grid({ columns: 2, gap: 32, padding: 96 })
      .geometry({ width: "fill", height: "fill" })
      .children(
        ...features.map((feature) =>
          h.group
            .key(feature)
            .column({ padding: 32 })
            .style({ fill: "#22203A", radius: 24 })
            .children(h.label.style({ fontSize: 48, fill: "#FFFAED", minFontSize: 24 }).children(feature)),
        ),
      )
  },
})
```

[Grids](/docs/text/layout#grids) covers column widths and cards that span cells.

## A box of another size

A shot's view gets the film's size. `Video.sized(h, { key, width, height }, draw)` draws part of a view at another size, as each half of a split screen does, and what reads `Video.Size` inside it gets that size.

## Text as a layout

When a view needs to know where the letters go, lay the text out with `Text.layout` and draw the label from it with `h.label.layout`:

```ts
import { Result } from "effect"
import { Text, Video } from "corte-video"

// A paragraph whose lines light up one after another, wherever it wraps.
export const Read = Video.view({
  name: "Read",
  reads: { time: Video.Time, fonts: Video.Fonts },
  view: (h) => {
    const text = "Each line lights up as it's read, wherever the paragraph wraps at its width."
    const laid = Text.layout(text, { fonts: h.reads.fonts, fontSize: 64, width: 1200 })
    if (Result.isFailure(laid)) return h.group()
    const { lines } = laid.success
    // A new line every two thirds of a second.
    const reading = Math.floor(h.reads.time.age * 1.5)
    return h.label
      .geometry({ align: "center" })
      .style({ fill: "#FFFAED" })
      .layout(laid.success)
      .children(
        ...lines.map((line, index) =>
          h.span
            .style({ opacity: index === reading ? 1 : 0.35 })
            .children(text.slice(line.start, lines[index + 1]?.start ?? text.length)),
        ),
      )
  },
})
```

The layout is a value: the text's box, its lines and its clusters. A line has its stretch of the text (`start`), its baseline and its width. A cluster is a letter, ligature or emoji the shaper keeps together, with where it starts, how far it advances, and its outline as a `Path.Region`. `Text.find(layout, "word")` finds a word's clusters.

A label drawn from the layout sets every letter where the layout says, so what you draw from it stays on the letters. After `.layout`, the label's style takes only paint and motion, its geometry only placement, and its children split the layout's text into spans, as the lines above do.

Reading `Video.Fonts` makes the film load the faces `Text.layout` asks for before the frame is drawn. A bad font file fails the frame, and a missing face comes back as a `TextLayoutError` in the `Result`. Outside a view, load the faces with `Assets.fonts` first. To draw a view alone with `VideoUI.prerender`, pass those `fonts` as its shared `Video.Fonts` value.

A cluster's outline draws the text as shapes. In a group as big as the layout, put a path per cluster at the top-left corner, `h.path.source(cluster.outline).geometry({ at: { x: 0, y: 0 } })`, then stroke, trim or scatter them.

## Drawing with the room you get

A label already wraps to its cell, and a size in `"%"` or `"fill"` already follows it. When you need the number itself, for a type size, a stroke's width or the width `Text.layout` wraps at, draw inside `Video.room`. Here a marker runs under each line of a caption, wherever its cell breaks it:

```ts
import { Result } from "effect"
import { Text, Video } from "corte-video"

export const Marked = Video.view({
  name: "Marked",
  reads: { fonts: Video.Fonts },
  view: (h) =>
    Video.room(h, (room) => {
      const laid = Text.layout("A caption marked line by line, wherever its cell breaks it.", {
        fonts: h.reads.fonts,
        fontSize: 40,
        width: room.width,
      })
      if (Result.isFailure(laid)) return h.group()
      const { lines } = laid.success
      return h.group.overlap().children(
        ...lines.map((line) =>
          h.rect
            .geometry({ at: { x: line.left, y: line.bottom - 14 }, width: line.width, height: 12 })
            .style({ fill: "#DCFF47" }),
        ),
        h.label.geometry({ at: { x: 0, y: 0 } }).style({ fill: "#141222" }).layout(laid.success),
      )
    }),
})
```

`Video.room(h, (room) => …)` draws with the room layout gives it, `room.width` by `room.height`, fractions of a pixel included. What reads `Video.Size` inside gets the room's size, so a view sized by `Video.Size` fits a cell as it fits a frame. If it also needs the picture's size, pass that as a prop from the shot's root.

A room takes all the room it's offered, as `"fill"` both ways does. What it draws can't make it bigger: corte lays the frame out with each room empty, then draws each room at the size it got. Two rooms in one view need a `key` each: `Video.room(h, { key: "left" }, draw)`.

