---
title: Rows, columns and grids
summary: Size and place boxes, paint them behind text, and arrange them in rows, columns and grids that change with the frame.
order: 2
---

Use this guide when a frame holds several things: a caption box, a row of tags, a dashboard. corte lays them out, so new words or a new frame size move the rest to fit.

## How a frame is laid out

```ts
import { Video } from "corte-video"

export const Title = Video.view({
  name: "Title",
  view: (h) => h.group.children(
    h.rect.style({ fill: "#161616" }),
    h.group.style({ fill: "#8C2417" }).children(
      h.label.style({ fontSize: 48, fill: "#FFFFFF" }).children("On air"),
    ),
  ),
})
```

A group tells each child how much room it has, the child says how big it is, and the group places it, as in Flutter and SwiftUI. Here the root has the frame's size and the rectangle fills it. The red group paints its box around the label, so a longer title gets a longer box.

A **size** is pixels, a share of the group's inside (`"50%"`), or `"fill"`: all the room the group gives. Without one, a label fits its lines, and a group fits its children unless its parent sizes it. Rectangles, ellipses, pixel sources and instances fill each axis you don't size, unless they have an `aspect`. `minWidth`, `maxWidth`, `minHeight` and `maxHeight` bound a size, and `aspect` keeps width over height.

A **place** is up to the group. `align` places a child in the group's inside (`"center"`, `{ x: "end", y: "start" }`). In a group whose children overlap, `at` pins a child at a point, and `anchor` says which point of the child sits there: `"center"`, `{ x: "end" }`, or `{ y: "baseline" }` for text.

The frame's root has the frame's size, unless it has an `align` of its own: then it fits its content and sits in the frame. So `h.label.geometry({ align: "center" })` is a title in the middle of the frame. A shot's view, an overlay and a texture's contents are laid out as the root is.

Each axis needs a source of size. In a group whose children overlap, one child can give the width and another the height. An empty group gives neither. A zero you write counts, so a progress bar can start at width 0.

## Boxes and badges

```ts
import { Video } from "corte-video"

export const Subtitle = Video.view({
  name: "Subtitle",
  view: (h) =>
    h.group.overlap({ padding: { bottom: 56 } }).children(
      h.group
        .geometry({ align: { x: "center", y: "end" } })
        .overlap({ padding: { x: 20, y: 14 } })
        .style({ fill: "#0E0C18", radius: 14 })
        .children(
          h.label
            .style({ fontSize: 46, fill: "#FFFAED" })
            .children(
              h.span
                .style({ fontSize: 24, fill: "#141222", box: { fill: "#DCFF47", padding: { x: 16, y: 8 }, radius: 8 } })
                .children("CLIENT"),
              "  We just need a title card.",
            ),
        ),
    ),
})
```

A group paints its box behind what it holds, with `fill`, `stroke` and `radius` in its style. With `padding`, the box is its children's plus that space, so a label in a padded group is a caption box measured around its lines. A span with a `box` of its own is a badge: it never wraps, and it's centered on its line.

A group's baseline is its highest text's. In a row with `align: "baseline"`, or pinned by `anchor: { y: "baseline" }`, a caption box lines its text up whatever its padding.

## Rows and columns

```ts
import { Video } from "corte-video"

const tags = ["Effect", "TypeScript", "Video"]

export const Hero = Video.view({
  name: "Hero",
  view: (h) =>
    h.group
      .column({ gap: 12, align: "center" })
      .geometry({ align: "center" })
      .children(
        h.label.style({ fontSize: 96, fill: "#FFFAED" }).children("corte"),
        h.label.style({ fontSize: 36, fill: "#CCB7FF" }).children("TypeScript in. MP4 out."),
        h.group.row({ gap: 8 }).children(
          ...tags.map((tag) =>
            h.group
              .key(tag)
              .overlap({ padding: { x: 10, y: 4 } })
              .style({ fill: "#DCFF47", radius: 6 })
              .children(h.label.style({ fontSize: 20, fill: "#141222" }).children(tag)),
          ),
        ),
      ),
})
```

A group's children overlap by default, the first at the back. `.row()`, `.column()` and `.grid()` lay them out one after another, `gap` apart. A group takes one layout, an explicit `.overlap()` included. To combine layouts, nest groups, as the row of tags sits in the column. Calling the same layout again changes its options: `.grid({ columns: 3 }).grid({ gap: 12 })`.

| Layout | Children | Options |
|---|---|---|
| `.overlap()` | Over each other, top-left unless aligned | `align`, `padding`, `fit` |
| `.row()` | Left to right | `gap`, `padding`, `align`, `justify`, `wrap` |
| `.column()` | Top to bottom | `gap`, `padding`, `align`, `justify` |
| `.grid()` | In cells, left to right, then down | `columns`, `gap`, `padding`, `align` |

`align` places children across the line (`"baseline"` lines up their text). `justify` spreads them along it: `start`, `center`, `end`, `between`, `around` or `evenly`. `wrap` starts a new line when a child doesn't fit. `fit: "expand"` gives each overlapping child the whole inside, unless it has an `align` of its own.

In a row, a child with `grow` takes its share of the width left over, like CSS `flex: n`. `width: "fill"` is `grow: 1`, and `height: "fill"` takes the row's height. A column does the same the other way.

A row places its children itself, so `at` and `anchor` on them have no say. `translate` and `transform` move a child after layout without moving its siblings, so a card can pop in while the row holds still.

## Grids

`columns` is a count, `{ min: 560 }` for as many as fit at that width, or a list of widths (`"auto"`, `"fill"` or pixels). In a grid or a wrapping row, `gap: { x: 12, y: 24 }` leaves 12 pixels between items and 24 between rows. A single number sets both, and an axis you never set is zero.

```ts
import { Video } from "corte-video"

export const Dashboard = Video.view({
  name: "Dashboard",
  view: (h) =>
    h.group
      .grid({ columns: 3, gap: { x: 16, y: 24 }, padding: 24 })
      .style({ fill: "#141222" })
      .children(
        h.rect.key("hero").geometry({ span: { columns: 2, rows: 2 } }).style({ fill: "#CCB7FF", radius: 20 }),
        h.rect.key("status").style({ fill: "#DCFF47", radius: 20 }),
        h.rect.key("activity").style({ fill: "#FFFAED", radius: 20 }),
      ),
})
```

`span` makes a grid's child cover several columns or rows and the gaps between them. The next child takes the first open spot that fits it, in reading order. Spots a wide card skipped to start a new row stay empty.

For a reusable `Video.view`, put the span on a group in the parent, and `fit: "expand"` gives the card that area:

```ts
import { Video } from "corte-video"

const Card = Video.view({
  name: "Card",
  view: (h) => h.group.style({ fill: "#CCB7FF", radius: 20 }),
})

export const Board = Video.view({
  name: "Board",
  view: (h) =>
    h.group.grid({ columns: 3, gap: 16 }).children(
      h.group.geometry({ span: { columns: 2 } }).overlap({ fit: "expand" }).children(Card(h, {})),
      Card(h, { key: "side" }),
    ),
})
```

## A layout that turns with the frame

To change direction with the frame, start both layouts from one group. The teams sit side by side in a wide frame and stack in a tall one:

```ts
import { Video } from "corte-video"

export const Score = Video.view({
  name: "Score",
  reads: { size: Video.Size },
  view: (h) => {
    const { width, height } = h.reads.size
    const board = h.group.geometry({ align: "center" })
    const spacing = { gap: 24, padding: 32 }
    const teams = width > height ? board.row(spacing) : board.column(spacing)
    const team = h.label.style({ fontSize: 48, fill: "#FFFAED" })
    return teams.children(team.children("Home 2"), team.children("Away 1"))
  },
})
```

For views that fill whatever box they get, see [Layouts that fit their box](/docs/text/fitting).

## Checking it

Nothing is clipped unless you clip it. `corte check` reports what doesn't fit, frame by frame, with the node's place:

| Finding | What happened |
|---|---|
| `layout_overflow` | A placed child runs past its group's box, or a group holds more than its room. What you pin with `at` or move with `translate` isn't reported. |
| `layout_missing_size` | A painted box has no width or height; `axis` says which. Give it content or a size, or size its parent and use `"fill"`. |
| `layout_ignored` | A setting with no say where it is, such as `grow` in an overlap or `at` in a row. |
| `aspect_lost` | A node's room couldn't keep its `aspect`. |

It also names a grid child whose `span` is wider than the columns that fit. A layout that contradicts itself, such as `"fill"` where nothing bounds the room, fails the frame with a `FrameLayoutError` that names the node. `corte inspect --json` gives where every node lands, the size each text was drawn at, and these warnings in `findings`.
