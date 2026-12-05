---
title: Text and layout
summary: Fonts, lines, wrapping, fitting, boxes, badges, stacks and boxes to lay out in, from the fonts' own metrics.
order: 4
---

corte reads the declared fonts' tables, so it knows how wide text is before anything draws. That is what lets it wrap lines, size boxes and badges, and stack things, without you measuring anything.

## Fonts

A font face is a value, as an image is: made once, declared in `assets.fonts`, and set by its value with `.style({ font })`, so a face the film doesn't have doesn't compile. `GoogleFonts` has one function per Google Fonts family, named as `next/font/google` names them, typed with the weights and italics it has; `Assets.font` makes one from a file of your own.

```ts
import { Assets, GoogleFonts } from "corte"

const Body = GoogleFonts.Inter()
const Bold = GoogleFonts.Inter({ weight: 700 })
const Code = GoogleFonts.JetBrains_Mono({ weight: 500 })
const Brand = Assets.font("Brand", new URL("./Brand-Regular.otf", import.meta.url))

assets: { fonts: [Body, Bold, Code, Brand] }
```

One value is one face, so a weight or an italic is a value of its own: `GoogleFonts.Lora({ weight: 500, style: "italic" })`. A weight the family lacks doesn't compile, and a family without a 400 needs its weight. Text that names no face is set in the first one. corte reads each file's family name, weight and style and asks the renderer for exactly that face. A face that's set but not declared fails at the frame that draws it, with `MissingAsset`.

A Google face downloads the first time a film loads it, into corte's cache (`$CORTE_CACHE`, else `$XDG_CACHE_HOME/corte`, else `~/.cache/corte`), and loads offline from then on; one that can't download fails the load with `FontDownloadError`. Its name is `Inter`, `Inter 700` or `Inter 700 italic`, unless you give it one.

A film that declares no font sets its text in Google's Inter. Offline, with Inter not in the cache yet, a film without text still renders; text fails where it's drawn with `Rasterizer.TextWithoutFontError`, naming the text, its node and the frame, and `corte check` reports it before a render.

## Lines

`anchor` aligns each line to the start, middle or end of its `x`, so centering needs no measuring. Spaces stay as you write them. A `h.span` gives part of the text its own fill, face, size or opacity. Its face replaces the label's whole: an italic label with a bold span draws upright bold, and bold italic is a face of its own.

```ts
h.label.geometry({ x: 960, y: 540 }).style({ fontSize: 64, fill: "#FFFAED", anchor: "middle" })
  .children("const ", h.span.style({ fill: "#DCFF47", font: Code }).children("space"))
```

`\n` starts a new line, `lineHeight` (1.2 by default) spaces the baselines, and `maxWidth` wraps the text at spaces into lines no wider than that. `y` is the first line's baseline; with `baseline: "last"` it is the last one's, so text that wraps grows upward, as a subtitle does from the bottom of the frame.

```ts
h.label.geometry({ x: 960, y: 1000 }).style({ fontSize: 44, fill: "#FFFFFF", anchor: "middle", maxWidth: 1400, baseline: "last" })
  .children(caption)
```

`letterSpacing` tracks letters out by a number of pixels, and `stroke` outlines the glyphs.

`maxHeight` fits the text in a height: while its lines are taller, it shrinks, its spans and spacing with it, down to `minFontSize` (half its size by default). `minFontSize` alone shrinks it until each word fits `maxWidth`. Still too big at its smallest, it overflows, at that size.

```ts
h.label.geometry({ x: 160, y: 200 }).style({ fontSize: 120, fill: "#FFFAED", maxWidth: 1600, maxHeight: 300, minFontSize: 64 })
  .children(title)
```

## Boxes and badges

A label can carry its own background. corte measures every line, each styled run in its own font, and draws the box around all of them, wherever `anchor` puts them:

```ts
h.label.geometry({ x: 960, y: 990 }).style({
  fontSize: 46, fill: "#FFFAED", anchor: "middle",
  box: { fill: "#0E0C18", padding: { x: 28, y: 16 }, radius: 14 },
}).children("We just need a title card.")
```

A run can have its own size, on the line's baseline, and its own box. A boxed run is a badge: the renderer makes room for its padding, centers it on the line, and never wraps inside it.

```ts
h.label.geometry({ x: 106, y: 760 }).style({ fontSize: 120, fill: "#FFFAED" })
  .children("FRAME 0165", h.span.style({ fontSize: 50, fill: "#8E86A3" }).children("  / 990"))

h.label.geometry({ x: 960, y: 1006 }).style({
  fontSize: 46, fill: "#FFFAED", anchor: "middle",
  box: { fill: "#0E0C18", padding: { x: 20, y: 14 }, radius: 14 },
}).children(
  h.span.style({ fontSize: 24, fill: "#141222", box: { fill: "#DCFF47", padding: { x: 16, y: 8 }, radius: 8 } })
    .children("CLIENT"),
  "  We just need a title card.",
)
```

## Along a curve

A label whose geometry has a `path` runs along a curve instead of in lines: an arched title, a name that follows a road. The curve is SVG path data, moved by the label's `x` and `y`, and `offset` says where along it the text's `anchor` sits, as a share of its length. With `anchor: "middle"` and an `offset` of 0.5, the text is centered on the curve:

```ts
h.label.geometry({ x: 960, y: 560, path: { d: "M -620 0 Q 0 -260 620 0", offset: 0.5 } }).style({
  fontSize: 170, fill: "#FFFAED", anchor: "middle",
  stroke: { color: "#141222", width: 22, join: "round" },
}).children("¡CORTEN!")
```

The text runs the way the curve is drawn, so reversing the path sets it on the curve's other side, hanging under an arch. Animating `offset` slides the text along the curve, and what runs past either end isn't drawn. Text on a curve is one line in one style: spans, wrapping, `lineHeight` and boxes belong to text in lines. A stack places it by the curve's box, grown by the text's size on every side. For a comic title, put copies under it, each a little lower and to the side, and slant the group with `skewX`.

## Stacks

`h.stack` lays its children out one after another in a box, with a `gap` between them. A stack is a group, so `translateBy` places it and every group method applies. Each child is placed by its own box: a label by its lines, a shape by its geometry, a stack by its box.

```ts
h.stack.gap(12).align("center").translateBy({ x: 960, y: 380 }).children(
  h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 96, fill: "#FFFAED" }).children("corte"),
  h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 36, fill: "#CCB7FF" }).children("TypeScript in. MP4 out."),
  h.stack.row().gap(8).children(...tags.map((tag) =>
    h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 20, fill: "#141222", box: { fill: "#DCFF47", padding: { x: 10, y: 4 }, radius: 6 } })
      .children(tag))),
)
```

Without a size, the box is as big as what it holds. `align` places the children across it and `justify` along it, and each places the box on the stack's origin the same way, as `anchor` places text: with `start`, the default, the origin is the box's top-left corner; with `center`, its middle. So the stack above centers its title, subtitle and tags on 960, 380.

| Method | Does |
|---|---|
| `.row()`, `.column()` | Lays children out left to right, or top to bottom, the default |
| `.gap(px)` | Space between children |
| `.align(start \| center \| end \| stretch)` | Places children across the box, and the box across the origin; `stretch` sizes a child stack, rect, image or video to the box across |
| `.justify(start \| center \| end \| between \| around \| evenly)` | Places children along the box, and the box along the origin; the last three spread them over the space a size leaves |
| `.size({ width, height })` | The box's size; along an axis without one, it's as big as what it holds |
| `.padding(px \| { x, y, top, right, bottom, left })` | Space inside the box, around the children: a side's own over its axis's, the rest 0 |
| `.grow(n)` | In a box with a size along it, the share of the space the others leave that this stack takes |
| `.box({ fill, stroke?, radius?, opacity? })` | Draws the box behind the children, as a rect is drawn: a card's background |

`.size()` and `.box()` add to what earlier calls set, as `.style()` does, and `undefined` unsets.

A child group's `translateBy` and `transform` move it from its place without moving the others, as CSS transforms do, so a card can slide or pop in while the grid holds still. A transform turns and scales it about the middle of its place, unless it names an `origin`.

## Boxes to lay out in

Give a stack a size and it lays its children out inside it, less its `padding`. The same view then makes a 16:9 and a 9:16 version from the size alone, and a longer title pushes what's below it down instead of running into it. Giving a centered stack a size keeps its middle where it was.

```ts
const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ width: Schema.Finite, height: Schema.Finite, title: Schema.String }),
  view: (h, { width, height, title }) =>
    h.stack.size({ width, height }).translateBy({ x: width / 2, y: height / 2 })
      .padding(96).gap(32).align("center").justify("center").children(
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 120, fill: "#FFFAED", anchor: "middle", minFontSize: 64 }).children(title),
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 44, fill: "#CCB7FF" }).children("TypeScript in. MP4 out."),
        h.stack.row().padding({ x: 40, y: 16 }).box({ fill: "#DCFF47", radius: 16 }).children(
          h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 40, fill: "#141222" }).children("Start")),
      ),
})
```

In a box with a size:

- `between`, `around` and `evenly` spread the children over the space left: with it between them, with half as much at either end, with as much at the ends as between.
- Text in a column, without a `maxWidth` of its own, wraps at the box's width. That's text that is a child of the column itself: in a group, give it its own `maxWidth`.
- Text in a column with a `minFontSize`, without a `maxHeight` of its own, shrinks to fit the height the rest of the column leaves it, as the title above does. When the box changes shape, the title fits again.
- A child stack with `.grow(n)` takes n shares of the space its siblings leave along the direction, whatever it holds, as CSS's `flex: n`: two cells with `grow(1)` are the same width, and what's in them wraps or fits in it.
- What doesn't fit overflows from where the stack puts it; nothing is cut off. `corte inspect --json` says, in `layout`, where each node lands in the frame, the size each text is drawn at and whether it fits, and which stacks overflow; without `--json` it lists what doesn't fit.

A grid is rows in a column, each cell a stack that grows:

```ts
const Grid = Video.view({
  name: "Grid",
  props: Schema.Struct({ width: Schema.Finite, height: Schema.Finite, features: Schema.Array(Schema.String) }),
  view: (h, { width, height, features }) => {
    const cell = (feature: string) =>
      h.stack.grow(1).padding(32).box({ fill: "#22203A", radius: 24 }).children(
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 48, fill: "#FFFAED", minFontSize: 24 }).children(feature))
    const row = (pair: ReadonlyArray<string>) => h.stack.row().grow(1).gap(32).align("stretch").children(...pair.map(cell))
    return h.stack.size({ width, height }).padding(96).gap(32).align("stretch").children(
      row(features.slice(0, 2)),
      row(features.slice(2, 4)),
    )
  },
})
```

Inside a group that moves, scales or turns, a box lays out in the group's own units.

## Measuring by hand

For the rare layout these don't cover, such as a shape that starts where a word ends, measure in the view. The declared fonts' metrics are shared with everything VideoUI draws, as `Video.Fonts`: read them and measure with `Video.textWidth`.

```ts
const LowerThird = Video.view({
  name: "LowerThird",
  props: Schema.Struct({ name: Schema.String }),
  reads: { fonts: Video.Fonts },
  view: (h, { name }) => {
    const rule = Video.textWidth(h.reads.fonts, name, 96)
    // …
  },
})
```

Widths come from the fonts' own tables, so they match the render; kerning isn't applied.
