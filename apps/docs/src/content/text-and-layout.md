---
title: Text and layout
summary: Fonts, lines, wrapping, fitting, boxes, badges, stacks and boxes to lay out in, from the fonts' own metrics.
order: 4
---

corte reads the declared fonts' tables, so it knows how wide text is before anything draws. That is what lets it wrap lines, size boxes and badges, and stack things, without you measuring anything.

## Fonts

Fonts are declared in the assets under keys you choose; text names a key in `family`. Text that names none uses `defaultFont`, which you only spell out when there is more than one font.

```ts
assets: {
  fonts: {
    Body: new URL("./Inter-Regular.otf", import.meta.url),
    Bold: new URL("./Inter-Bold.otf", import.meta.url),
    Code: new URL("./JetBrainsMono-Medium.ttf", import.meta.url),
  },
  defaultFont: "Body",
}
```

Each file is one face, so weights and italics are keys of their own. corte reads each file's family name, weight and style and asks the renderer for exactly that face, so a key needn't match the file. Naming a key that isn't declared is a typed `MissingAsset` error rather than a silent fallback.

## Lines

`anchor` aligns each line to the start, middle or end of its `x`, so centering needs no measuring. Spaces stay as you write them. A `h.span` gives part of the text its own fill, family, size or opacity:

```ts
h.label.geometry({ x: 960, y: 540 }).style({ fontSize: 64, fill: "#FFFAED", anchor: "middle" })
  .children("const ", h.span.style({ fill: "#DCFF47", family: "Code" }).children("space"))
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

`h.stack` lays its children out one after another, from its origin, with a `gap` between them. A stack is a group, so `translateBy` places it and every group method applies. Children keep their shapes; the stack moves each one's bounds into its slot.

```ts
h.stack.gap(12).align("center").translateBy({ x: 960, y: 380 }).children(
  h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 96, fill: "#FFFAED" }).children("corte"),
  h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 36, fill: "#CCB7FF" }).children("TypeScript in. MP4 out."),
  h.stack.row().gap(8).children(...tags.map((tag) =>
    h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 20, fill: "#141222", box: { fill: "#DCFF47", padding: { x: 10, y: 4 }, radius: 6 } })
      .children(tag))),
)
```

| Method | Does |
|---|---|
| `.row()` | Lays children out left to right instead of top to bottom |
| `.gap(px)` | Space between children |
| `.align(start \| center \| end)` | Places children across the stack, the way `anchor` places text: `center` centers them on the origin |
| `.justify(start \| center \| end)` | Places the whole stack along its direction: `center` centers it on the origin |
| `.padding(px \| { x, y } \| { top, right, bottom, left })` | Space around the children inside the stack's box |
| `.box({ fill, stroke?, radius?, opacity? })` | Draws the stack's box behind its children, as a rect is drawn: a card's background |

## Boxes to lay out in

A stack without a size takes the size of what it holds, which suits a title and its tags placed around a point. Give it one, `.size({ width, height })`, and it is that box, from its origin, its top-left corner, and lays its children out inside it, less its `padding`. The same view then makes a 16:9 and a 9:16 version from the size alone, and a longer title pushes what's below it down instead of running into it.

```ts
const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ width: Schema.Finite, height: Schema.Finite, title: Schema.String }),
  view: (h, { width, height, title }) =>
    h.stack.size({ width, height }).padding(96).gap(32).align("center").justify("center").children(
      h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 120, fill: "#FFFAED", anchor: "middle", maxHeight: 300 }).children(title),
      h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 44, fill: "#CCB7FF" }).children("TypeScript in. MP4 out."),
      h.stack.row().padding({ x: 40, y: 16 }).box({ fill: "#DCFF47", radius: 16 }).children(
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 40, fill: "#141222" }).children("Start")),
    ),
})
```

In a box:

- `justify` places the children along it, and `between`, `around` and `evenly` spread them over the space left: with it between them, with half of it at either end, with as much at the ends as between.
- `align` places them across it, and `stretch` gives a child stack the box's width across a column, or its height across a row.
- Text in a column, without a `maxWidth` of its own, wraps at the box's width.
- A child stack with `.grow(n)` takes n shares of the space its siblings leave along the direction, whatever it holds, as CSS's `flex: n`: two cells with `grow(1)` are the same width, and what's in them wraps or fits in it.
- What doesn't fit overflows from where the stack puts it; nothing is cut off.

A grid is rows in a column, each cell a stack that grows:

```ts
const cell = (feature: Feature) =>
  h.stack.grow(1).padding(32).gap(12).box({ fill: "#22203A", radius: 24 }).children(
    h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 48, fill: "#FFFAED", maxHeight: 120 }).children(feature.name),
    h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 28, fill: "#CCB7FF" }).children(feature.detail))

h.stack.size({ width: 1920, height: 1080 }).padding(96).gap(32).align("stretch").children(
  h.stack.row().grow(1).gap(32).align("stretch").children(cell(features[0]), cell(features[1])),
  h.stack.row().grow(1).gap(32).align("stretch").children(cell(features[2]), cell(features[3])),
)
```

Inside a group that moves, scales or turns, a box lays out in the group's own units; a turned stack takes the box it covers turned.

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
