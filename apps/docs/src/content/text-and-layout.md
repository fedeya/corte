---
title: Text and layout
summary: Fonts, lines, wrapping, fitting, boxes, badges, text on a curve, stacks and responsive layouts.
order: 4
---

corte reads each declared font's metrics, so it knows how wide text is before anything is drawn. That's what lets it wrap lines, size boxes and stack things without you measuring.

## Fonts

A font face is a value, like an image: make it once, declare it in `assets.fonts`, and set it with `.style({ font })`. `GoogleFonts` has one function per Google Fonts family, named as `next/font/google` names them. `Assets.font` loads a file of your own.

```ts
import { Effect } from "effect"
import { Assets, Composition, Film, GoogleFonts, Video } from "corte"

const Body = GoogleFonts.Inter()
const Bold = GoogleFonts.Inter({ weight: 700 })
const Code = GoogleFonts.JetBrains_Mono({ weight: 500 })
const Brand = Assets.font("Brand", new URL("./Brand-Regular.otf", import.meta.url))

const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.label
      .geometry({ x: 960, y: 540 })
      .style({ fontSize: 64, fill: "#FFFAED", anchor: "middle", font: Bold })
      .children("const ", h.span.style({ fill: "#DCFF47", font: Code }).children("space")),
})

export default Composition.entry(
  Film.composition({
    video: { width: 1920, height: 1080, fps: 30 },
    assets: { fonts: [Body, Bold, Code, Brand] },
    timeline: () => Film.shot(Title, Effect.void, { length: "2 seconds" }),
  }),
)
```

- One value is one face. A weight or an italic is its own value: `GoogleFonts.Lora({ weight: 500, style: "italic" })`. A weight the family doesn't have doesn't compile.
- Text without a `font` uses the first declared face. A film that declares none uses Inter.
- Google fonts download once into corte's cache (`$CORTE_CACHE`, or `~/.cache/corte`) and work offline after that.
- `Assets.font(name, url)` reads a TTF, OTF, WOFF or WOFF2. The name is yours: it's what the film and an imported SVG's `font-family` call the face. A collection of faces (`.ttc`, `.otc`) needs the one you want, by its full or PostScript name, as CSS's `local()` names one: `Assets.font("Kanji", url, { face: "Noto Sans CJK JP Bold" })`.
- corte never falls back to system fonts, so a render looks the same everywhere.

## Lines

- `anchor` aligns the text to the `start`, `middle` or `end` of its `x`. Centering needs no measuring.
- `h.span` gives part of the text its own fill, font, size or opacity.
- `\n` starts a new line, and `lineHeight` (1.2 by default) sets the spacing.
- `maxWidth` wraps the text at spaces.
- `y` is the first line's baseline. With `baseline: "last"`, it's the last line's, so wrapped text grows upward, as a subtitle does.
- `letterSpacing` adds space between letters, in pixels, and `stroke` outlines them.

`maxHeight` makes text fit a box: while its lines are taller, it shrinks, down to `minFontSize` (half its size by default).

```ts
import { Video } from "corte"

export const Headline = Video.view({
  name: "Headline",
  view: (h) =>
    h.group(
      h.label
        .geometry({ x: 160, y: 200 })
        .style({ fontSize: 120, fill: "#FFFAED", maxWidth: 1600, maxHeight: 300, minFontSize: 64 })
        .children("A headline long enough that it has to wrap, and then shrink to fit"),
      h.label
        .geometry({ x: 960, y: 1000 })
        .style({ fontSize: 44, fill: "#FFFFFF", anchor: "middle", maxWidth: 1400, baseline: "last" })
        .children("A subtitle that wraps grows up from the bottom of the frame, not down past it."),
    ),
})
```

## Boxes and badges

A label can draw a box behind itself. corte measures every line, in every font, and fits the box around them. A span with its own box is a badge: it never wraps, and it's centered on the line.

```ts
import { Video } from "corte"

export const Subtitle = Video.view({
  name: "Subtitle",
  view: (h) =>
    h.label
      .geometry({ x: 960, y: 1006 })
      .style({ fontSize: 46, fill: "#FFFAED", anchor: "middle", box: { fill: "#0E0C18", padding: { x: 20, y: 14 }, radius: 14 } })
      .children(
        h.span
          .style({ fontSize: 24, fill: "#141222", box: { fill: "#DCFF47", padding: { x: 16, y: 8 }, radius: 8 } })
          .children("CLIENT"),
        "  We just need a title card.",
      ),
})
```

## Text on a curve

Give a label's geometry a `path` and the text follows it. `offset` places the text's `anchor` along the curve, as a share of its length: with `anchor: "middle"` and `offset: 0.5`, the text is centered on it.

```ts
import { Video } from "corte"

export const Arch = Video.view({
  name: "Arch",
  reads: { time: Video.Time },
  view: (h) =>
    h.label
      .geometry({ x: 960, y: 560, path: { d: "M -620 0 Q 0 -260 620 0", offset: 0.5 } })
      .style({ fontSize: 170, fill: "#FFFAED", anchor: "middle", stroke: { color: "#141222", width: 22, join: "round" } })
      .children("¡CORTEN!"),
})
```

The text runs in the direction the path is drawn, so reversing the path hangs the text under the arch. Animating `offset` slides it along. Text on a curve is a single line in a single style.

## Stacks

`h.stack` lays its children out one after another, with a `gap` between them. Each child takes the room its own box needs: a label its lines, a shape its geometry.

```ts
import { Video } from "corte"

const tags = ["Effect", "TypeScript", "Video"]

export const Hero = Video.view({
  name: "Hero",
  view: (h) =>
    h.stack.gap(12).align("center").translateBy({ x: 960, y: 380 }).children(
      h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 96, fill: "#FFFAED" }).children("corte"),
      h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 36, fill: "#CCB7FF" }).children("TypeScript in. MP4 out."),
      h.stack.row().gap(8).children(
        ...tags.map((tag) =>
          h.label
            .key(tag)
            .geometry({ x: 0, y: 0 })
            .style({ fontSize: 20, fill: "#141222", box: { fill: "#DCFF47", padding: { x: 10, y: 4 }, radius: 6 } })
            .children(tag),
        ),
      ),
    ),
})
```

`align` and `justify` place the children, and also place the stack on its origin. With `align("center")`, the stack above is centered on (960, 380).

| Method | Does |
|---|---|
| `.row()`, `.column()` | Lays out left to right, or top to bottom (the default) |
| `.gap(px)` | Space between children |
| `.align(start \| center \| end \| stretch)` | Places children across the stack |
| `.justify(start \| center \| end \| between \| around \| evenly)` | Places children along the stack |
| `.size({ width, height })` | A fixed size. Without one, the stack is as big as its children |
| `.padding(px \| { x, y, top, right, bottom, left })` | Space inside the edges |
| `.grow(n)` | Takes n shares of the space left over, like CSS `flex: n` |
| `.box({ fill, stroke, radius })` | Draws a background behind the children |

A child's `translateBy` and `transform` move it without moving its siblings, as CSS transforms do, so a card can pop in while the rest of the grid holds still.

## Layouts that fit their box

Give a stack a `size` and it lays its children out inside it. In a sized column:

- text without its own `maxWidth` wraps at the column's width;
- text with a `minFontSize` shrinks to fit the height the rest of the column leaves;
- children with `.grow(n)` share the leftover space.

That makes one view work at any size. This card reads its size from `Video.Size`, so the same code renders 16:9 and 9:16:

```ts
import { Schema } from "effect"
import { Video } from "corte"

export const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ title: Schema.String }),
  reads: { size: Video.Size },
  view: (h, { title }) => {
    const { width, height } = h.reads.size
    // Centered, the stack's box sits on its origin by its middle: move the origin to the frame's.
    return h.stack
      .size({ width, height })
      .translateBy({ x: width / 2, y: height / 2 })
      .padding(96)
      .gap(32)
      .align("center")
      .justify("center")
      .children(
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 120, fill: "#FFFAED", anchor: "middle", minFontSize: 64 }).children(title),
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 44, fill: "#CCB7FF" }).children("TypeScript in. MP4 out."),
        h.stack
          .row()
          .padding({ x: 40, y: 16 })
          .box({ fill: "#DCFF47", radius: 16 })
          .children(h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 40, fill: "#141222" }).children("Start")),
      )
  },
})
```

A shot's view reads the film's size. `Video.sized(h, { width, height }, draw)` draws part of a view at another size, as each half of a split screen does.

A grid is rows inside a column, each cell a stack that grows:

```ts
import { Schema } from "effect"
import { Video } from "corte"

export const Grid = Video.view({
  name: "Grid",
  props: Schema.Struct({ features: Schema.Array(Schema.String) }),
  reads: { size: Video.Size },
  view: (h, { features }) => {
    const Cell = (feature: string) =>
      h.stack
        .key(feature)
        .grow(1)
        .padding(32)
        .box({ fill: "#22203A", radius: 24 })
        .children(h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 48, fill: "#FFFAED", minFontSize: 24 }).children(feature))
    const Row = (key: string, cells: ReadonlyArray<string>) =>
      h.stack.key(key).row().grow(1).gap(32).align("stretch").children(...cells.map(Cell))
    return h.stack
      .size(h.reads.size)
      .padding(96)
      .gap(32)
      .align("stretch")
      .children(Row("top", features.slice(0, 2)), Row("bottom", features.slice(2, 4)))
  },
})
```

Nothing is clipped: what doesn't fit overflows. `corte check` reports text and stacks that don't fit, and `corte inspect --json` says where every node lands and at what size each text was drawn.

## Measuring by hand

For the rare layout stacks don't cover, such as a shape that starts where a word ends, read `Video.Fonts` and measure with `Video.textWidth`:

```ts
import { Schema } from "effect"
import { Video } from "corte"

export const Underlined = Video.view({
  name: "Underlined",
  props: Schema.Struct({ name: Schema.String }),
  reads: { fonts: Video.Fonts },
  view: (h, { name }) => {
    const width = Video.textWidth(h.reads.fonts, name, 96)
    return h.group(
      h.label.geometry({ x: 96, y: 900 }).style({ fontSize: 96, fill: "#FFFAED" }).children(name),
      h.rect.geometry({ x: 96, y: 924, width, height: 8 }).style({ fill: "#DCFF47" }),
    )
  },
})
```

Widths come from the font's own tables, so they match the render. Kerning isn't applied.
