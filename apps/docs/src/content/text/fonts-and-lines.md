---
title: Fonts and lines
summary: Choose a film's fonts, wrap and align a label's lines, and shrink a headline until it fits.
order: 1
---

Text is a label, `h.label`, with its words as children. This guide sets its fonts and shapes its lines.

## Fonts

```ts
import { Assets, Film, GoogleFonts, Video } from "corte-video"

const Body = GoogleFonts.Inter()
const Bold = GoogleFonts.Inter({ weight: 700 })
const Code = GoogleFonts.JetBrains_Mono({ weight: 500 })
const Brand = Assets.font("Brand", new URL("./Brand-Regular.otf", import.meta.url))

const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 64, fill: "#FFFAED", font: Bold })
      .children("const ", h.span.style({ fill: "#DCFF47", font: Code }).children("space")),
})

export default Film.entry(
  Film.make({
    video: { width: 1920, height: 1080, fps: 30 },
    defaultFont: Body,
    fallbackFonts: [Brand],
    timeline: () => Film.shot(Title, { length: "2 seconds" }),
  }),
)
```

A font face is a value, like an image: pass it to `.style({ font })`. `GoogleFonts` has one function per Google Fonts family, named as `next/font/google` names them. `Assets.font` loads a file of your own. An `h.span` gives part of a line its own font, fill, size or opacity, and can [move on its own](/docs/text/moving-text).

- A weight or an italic is a face of its own: `GoogleFonts.Lora({ weight: 500, style: "italic" })`. The type checker rejects one the family lacks.
- `defaultFont` sets text that names no font. Without it, text is Inter.
- A character missing from a face comes from the default face, then from `fallbackFonts` in order. If Inter can't download, the first fallback becomes the default.
- `Assets.font(name, url)` reads TTF, OTF, WOFF and WOFF2. The name is yours, and an imported SVG's `font-family` uses it too. From a `.ttc` or `.otc` collection, name the face: `Assets.font("Kanji", url, { face: "Noto Sans CJK JP Bold" })`.

Google fonts download once into corte's cache (`$CORTE_CACHE`, or `~/.cache/corte`) and work offline after that. corte never uses system fonts, so a render looks the same on every machine.

## Lines

```ts
import { Video } from "corte-video"

export const Headline = Video.view({
  name: "Headline",
  view: (h) =>
    h.group.overlap({ padding: { x: 160, top: 120, bottom: 64 } }).children(
      h.label
        .geometry({ width: "fill", maxHeight: 300 })
        .style({ fontSize: 120, fill: "#FFFAED", minFontSize: 64 })
        .children("A headline long enough that it has to wrap, and then shrink to fit"),
      h.label
        .geometry({ align: { x: "center", y: "end" }, maxWidth: 1400 })
        .style({ fontSize: 44, fill: "#FFFFFF" })
        .children("A subtitle at the bottom of the frame grows up as it wraps, not down past it."),
    ),
})
```

A label wraps at its box's width: the room its group gives it, or its own `width` or `maxWidth`. With nothing to bound it, it stays on one line. `\n` breaks a line, and `lineHeight` (1.2 by default) spaces them.

The headline wraps at the width the padding leaves. `minFontSize` lets it shrink until no word is wider than its box and its lines fit its `maxHeight`. `maxLines` instead cuts the text at that many lines, ending in "…". The subtitle is aligned to the bottom, so it grows upward as it wraps.

`letterSpacing` adds pixels between letters, and `stroke` outlines them.

## Aligning lines

`textAlign` places the lines in the label's box: `start`, `center` or `end`. Without it, lines follow where the label sits: a label centered in its group, in a centered column or pinned by its middle centers its lines.

A label pinned `at` a point with no `anchor` across is pinned by its `textAlign` point, so `textAlign: "center"` alone centers it there. `anchor: { y: "baseline" }` pins it by its first line's baseline, and `{ y: "lastBaseline" }` by its last.

## What doesn't fit

Nothing is clipped unless you clip it: text that doesn't fit runs past its box. `corte check` reports it frame by frame:

- `text_overflow`: text that doesn't fit its box even at its `minFontSize`.
- `text_cut`: text that `maxLines` cut short.

For boxes and groups, see [Rows, columns and grids](/docs/text/layout#checking-it).
