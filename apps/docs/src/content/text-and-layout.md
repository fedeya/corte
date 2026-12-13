---
title: Text and layout
summary: Fonts, lines, wrapping, fitting, boxes, badges, text on a curve, rows, columns, grids and responsive layouts.
order: 4
---

corte reads each font's metrics, so it knows how wide text is before anything is drawn. That's what lets it wrap lines, size boxes and lay things out in rows, columns and grids without you measuring.

## Fonts

A font face is a value, like an image: pass it directly to `.style({ font })`. `GoogleFonts` has one function per Google Fonts family, named as `next/font/google` names them. `Assets.font` loads a file of your own.

```ts
import { Effect } from "effect"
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
    timeline: () => Film.shot(Title, Effect.void, { length: "2 seconds" }),
  }),
)
```

- One value is one face. A weight or an italic is its own value: `GoogleFonts.Lora({ weight: 500, style: "italic" })`. The generated `GoogleFonts` functions reject weights and styles the family lacks at compile time.
- A label, span or `Text.layout` loads its own face on demand. In `Film.make`, `defaultFont` sets unstyled text. Omit it for Inter. If Inter cannot download, the first fallback becomes the default. If a character is missing, corte tries the default face and then `fallbackFonts` in order. A face chosen by another label never changes this order.
- Google fonts download once into corte's cache (`$CORTE_CACHE`, or `~/.cache/corte`) and work offline after that.
- `Assets.font(name, url)` reads a TTF, OTF, WOFF or WOFF2. The name is yours: it's what the film and an imported SVG's `font-family` call the face. A collection of faces (`.ttc`, `.otc`) needs the one you want, by its full or PostScript name, as CSS's `local()` names one: `Assets.font("Kanji", url, { face: "Noto Sans CJK JP Bold" })`.
- corte never falls back to system fonts, so a render looks the same everywhere.

## How a frame is laid out

Every node has a box. A group lays its children out in its own, the way Flutter and SwiftUI do: it tells each child how much room it has, the child says how big it is, and the group places it. A node's `geometry` says where it goes and how big it is; its `style` says how it looks.

- A **size** is pixels, a share of the group's inside (`"50%"`), or `"fill"`: all the room the group gives. Without one, a label fits its lines and a group fits its children unless its parent assigns a size. Rectangles, ellipses, pixel sources and instances without an `aspect` fill each unspecified axis. `minWidth`, `maxWidth`, `minHeight` and `maxHeight` bound it, and `aspect` keeps width over height.
- A **place** is up to its group. In a row or a column, the group places it. Anywhere, `align` places it in the group's inside (`"center"`, `{ x: "end", y: "start" }`), and in a group whose children overlap, `at` pins it at a point. `anchor` says which point of the node sits there: its `"center"`, `{ x: "end" }`, or `{ y: "baseline" }` for text.
- The frame's root has the frame's size, unless it has an `align` of its own: then it's as big as it is, placed in the frame. So `h.label.geometry({ align: "center" })` is a title in the middle of the frame, and so is a column with `align: "center"`. A shot's view, an overlay and what a texture holds are laid out as the root is.

For a solid background, use a rectangle in a group that already has a size. To put a background behind just a title, paint the group around the label. Changing the title then changes the size of its background.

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

Each axis needs its own source of size. In a group whose children overlap, one sibling can give it a width and another a height. An empty group supplies neither. Setting a dimension to zero explicitly is useful for animation, such as the start of a progress bar.

## Lines

- A label wraps at its box's width: the room its group gives it, or its own `width` or `maxWidth`. A label with nothing to bound it doesn't wrap.
- `textAlign` places its lines in its box: `start`, `center` or `end`. Without it, the lines follow where the label is placed: a label centered in its group, in a centered column or pinned by its middle has its lines centered too. A label as wide as its lines, pinned `at` a point with no `anchor` across, is pinned by its `textAlign` point, so `textAlign: "center"` alone centers it on the point.
- `h.span` gives part of the text its own fill, font, size or opacity, and moves it on its own: see [Moving letters and words](#moving-letters-and-words).
- `\n` starts a new line, and `lineHeight` (1.2 by default) sets the spacing.
- A label aligned to the bottom of its group grows upward as it wraps, as a subtitle does. Pinned `at` a point, `anchor: { y: "baseline" }` pins it by its first line's baseline, and `"lastBaseline"` by its last's.
- `letterSpacing` adds space between letters, in pixels, and `stroke` outlines them.
- `minFontSize` lets it shrink to fit: until no word is wider than its box and its lines are no taller than it. `maxLines` keeps at most that many lines, the last ending in "…".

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

## Moving letters and words

Kit's [Typography recipes](https://github.com/fedeya/corte/blob/main/packages/kit/src/typography.ts) include three animated labels.
Place and style them like `h.label`. Here the first word starts immediately. The rest share one second, however many you write.

```ts
import { Duration } from "effect"
import { Video } from "corte-video"
import { Typography } from "corte-video/kit"

export const Opening = Video.view({
  name: "Opening",
  reads: { time: Video.Time },
  view: (h) =>
    Typography.Rise(h, {
      time: h.reads.time,
      text: "Meet me by the river",
      at: (_, index, count) => Duration.seconds(index / Math.max(1, count - 1)),
    }).geometry({ align: "center" }).style({ fontSize: 72, fill: "#FFF0CA" }),
})
```

For a steady rhythm use `stagger: "150 millis"` or `stagger: "2 frames"` in place of `at`. Give `Rise` a [layout](#text-as-a-layout) and `by: "line"` to follow the actual line breaks, or `by: "cluster"` to keep a ligature together.
`Typography.Typewriter` reveals a string one grapheme at a time, or a layout one cluster at a time.
When timing comes from the film, pass `cues` with each piece of text and its `start`.
For a lyric use `Typography.Highlight` with a `fill` and give each cue an `end` too.
Include the spaces and punctuation in your cues, even when the same word comes twice.

### Turn a title into another title or a shape

Give `Typography.Rearrange` two [layouts](#text-as-a-layout). Each occurrence of a shared letter moves to its counterpart, keeping accents and ligatures together as the font shaped them. Other letters fade. Use `Typography.ParticleMorph` to break the ink into dots. Either end can be a filled `Path.Region`.

```ts
import { Result, Schema } from "effect"
import { Animation, Path, Text, Video } from "corte-video"
import { Typography } from "corte-video/kit"

const diamond = Schema.decodeSync(Path.Region)("M0 -100 L80 0 L0 100 L-80 0 Z")

export const Mark = Video.view({
  name: "Mark",
  reads: { time: Video.Time, fonts: Video.Fonts },
  view: (h) => {
    const from = Result.getOrThrow(Text.layout("GEMA", { fonts: h.reads.fonts, fontSize: 160 }))
    const progress = Animation.progress(h.reads.time, { start: "1 second", length: "2 seconds" })
    return Typography.ParticleMorph(h, { from, to: diamond, progress, spacing: 3, fill: "#FFE7B0" })
      .geometry({ align: "center" })
  },
})
```

Both recipes center the drawings in a group as wide as the wider one and as tall as the taller one. Reverse the flight with `1 - progress`. Smaller `spacing` captures finer strokes and draws more dots. See [Anagrama](https://github.com/fedeya/corte/blob/main/examples/kit/Anagrama.ts) for moving letters and [Luna](https://github.com/fedeya/corte/blob/main/examples/kit/Luna.ts) for a round trip.

### Moving spans yourself

A span takes `translate`, `transform` and `blur` as a node does, and they move what it draws from where layout put it. The label is laid out and shaped once, as a whole: its lines, its size and the text around a moving span stay where they are, and the kerning between spans stays. Split a title into a span per word or per letter to move each on its own. Split it with `Intl.Segmenter`, which keeps an accented letter or an emoji whole where `[...text]` cuts it in two, and with `{ granularity: "word" }` gives words. A ligature that joins letters of two spans, as "ffi" in an italic, is drawn with the first, as a browser draws it; to move each glyph on its own in a font with ligatures, split by the clusters of `Text.layout` below, which are what's drawn. A span turns and scales about the middle of its own box; `origin` picks another point. Motion comes after layout, so it never moves a line break: a span that wraps is still one box, the box of all its lines, and moves and turns as a whole. To move each line on its own, give each line a span of its own; to keep two words on one line, join them with a no-break space, `"Effect\u00A0UI"`.

```ts
import { Duration } from "effect"
import { Animation, Easing, Video } from "corte-video"

export const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const letters = Array.from(new Intl.Segmenter().segment("Hello, world"), (part) => part.segment)
    return h.label
      .geometry({ align: "center" })
      .style({ fontSize: 140, fill: "#FFFAED" })
      .children(
        ...letters.map((letter, i) => {
          // Each letter takes 0.6 seconds, and starts 0.07 seconds after the one before.
          const p = Animation.progress(
            now,
            { start: Duration.seconds(i * 0.07), length: "0.6 seconds" },
            { easing: Easing.easeOut },
          )
          return h.span
            .style({ opacity: p, translate: { x: 0, y: (1 - p) * 60 }, transform: { rotation: (1 - p) * 30 } })
            .children(letter)
        }),
      )
  },
})
```

Typing a line out is the same: each letter a span, shown once its time comes. A centered line keeps its place from the first letter, as it's laid out whole.

A span with an `id` is a box `Video.ref` points at, where its line put it and as it moves: a line under a word, or a circle around it, follows the word when the text before it changes or the word jumps. A span with an id never wraps.

```ts
import { Video } from "corte-video"

export const Underlined = Video.view({
  name: "Underlined",
  view: (h) =>
    h.group.children(
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 96, fill: "#FFFAED" })
        .children("made for ", h.span.id("agents").children("agents")),
      h.path
        .moveTo(Video.ref("agents").point({ x: "start", y: "end" }))
        .lineTo(Video.ref("agents").point({ x: "end", y: "end" }))
        .style({ stroke: { paint: "#DCFF47", width: 8, cap: "round" } }),
    ),
})
```

## Boxes and badges

A group paints its box behind what it holds: `fill`, `stroke` and `radius` in its style. With `padding`, the box is its children's plus that space, so a label in a padded group is a caption box measured around its lines in every font. A span with a `box` of its own is a badge: it never wraps, and it's centered on its line.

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

The frame's root holds the caption 56 pixels over the frame's bottom, in its middle. A group's baseline is its highest text's, so a caption box in a row with `align: "baseline"`, or pinned by `anchor: { y: "baseline" }`, lines its text up whatever its padding.

## Text on a curve

Give a label's geometry a `path` and the text follows it. `offset` places the text's `textAlign` point along the curve, as a share of its length: with `textAlign: "center"` and `offset: 0.5`, the text is centered on it.

```ts
import { Video } from "corte-video"

export const Arch = Video.view({
  name: "Arch",
  reads: { time: Video.Time },
  view: (h) =>
    h.label
      .geometry({ at: { x: "50%", y: 560 }, path: { d: "M -620 0 Q 0 -260 620 0", offset: 0.5 } })
      .style({
        fontSize: 170,
        fill: "#FFFAED",
        stroke: { paint: "#141222", width: 22, join: "round" },
        textAlign: "center",
      })
      .children("¡CORTEN!"),
})
```

The text runs in the direction the path is drawn, so reversing the path hangs the text under the arch. Animating `offset` slides it along. Text on a curve is a single line in a single style. Its box is the curve's, as a path's is; its letters run past it, as a stroke does.

## Rows, columns and grids

A group's children overlap by default, the first at the back. `.row()`, `.column()` and `.grid()` lay them out instead, one after another, `gap` apart.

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

Choose one layout per group or layer. You can call it again to change an option, as in `.grid({ columns: 3 }).grid({ gap: 12 })`. To combine layouts, nest groups as the row of tags sits inside the column above. Calling `.overlap()` explicitly also counts as a choice.

To change direction with the frame, start both layouts from the same group. This score puts the teams side by side in a wide frame and one above the other in a tall one.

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

| Layout | Takes |
|---|---|
| `.overlap({ align, padding, fit })` | Children over each other, each placed by `align`, top-left by default. `fit: "expand"` gives each the whole inside, but one with an `align` of its own |
| `.row({ gap, align, justify, padding, wrap })` | Left to right. `align` places them across (`"baseline"` lines up their text), `justify` along (`start`, `center`, `end`, `between`, `around`, `evenly`); `wrap` starts a new line when one doesn't fit |
| `.column({ gap, align, justify, padding })` | Top to bottom |
| `.grid({ columns, gap, align, padding })` | In cells, left to right and then down: `columns` is a count, `{ min: 560 }` for as many as fit, or each column's width (`"auto"`, `"fill"` or pixels) |

For a grid or a wrapping row, `gap: { x: 12, y: 24 }` leaves 12 px between items across and 24 px between rows. A column uses `y`. A single number sets both gaps. A later layout call can change one axis and keep the other. An unset axis gets zero.

In a row, a child with `grow` takes its share of the width left over, like CSS `flex: n`; `width: "fill"` grows as `grow: 1` does, and `height: "fill"` takes the row's whole height. A column does the same the other way. A child's `translate` and `transform` move it after layout, without moving its siblings, as CSS transforms do, so a card can pop in while the rest of the row holds still. A row or a column places its children, so an `at` or an `anchor` on one of them has no say: the row places it anyway, and `corte check` says to remove it, as it does any setting with no say where it is.

## Layouts that fit their box

Give a group a size and it lays its children out inside it. Text wraps at its room's width, shrinks to its `minFontSize` to fit the height the rest leaves, and children with `grow` share what's left. That makes one view work at any size. This card fills its frame, so the same code renders 16:9 and 9:16:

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

A shot's view gets the film's size. `Video.sized(h, { key, width, height }, draw)` draws part of a view in a box of another size, as each half of a split screen does; what reads `Video.Size` inside it gets that size.

`Video.room(h, (room) => …)` draws with the room layout gives it instead: the cell, the column or the frame it lands in, `room.width` by `room.height`, which can be a fraction of a pixel. What reads `Video.Size` inside it gets the room too, so a view that sizes itself by `Video.Size` fits a cell as it fits a frame. A view in a room that also needs the picture's size gets it as a prop from the shot's root, where `Video.Size` is the picture's. A room takes all the room it's offered, as a node sized `"fill"` both ways does, and what it draws can't make it bigger. The frame is laid out first with each room empty, and drawn again with what each one got. Two rooms in one view need a `key` each, `Video.room(h, { key: "left" }, draw)`.

A label already wraps to its cell, and a size in `"%"` or `"fill"` already follows it, so you don't need a room for those. Use a room when you need the number itself: a type size, a stroke's width, or the width `Text.layout` wraps at, to draw something by each line where it really breaks. Here a marker runs under every line of a caption, whatever width its cell has:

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

A grid sizes its cells for you. Each cell's content fills its cell, so cards in a grid line up:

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

Use `.geometry({ span: { columns, rows } })` on a grid's direct child to make a card cover several tracks, including the gaps it crosses. Each axis defaults to one track. The next card starts at the first open spot in reading order that fits it. If a wide card moves to a fresh row, the earlier spots left open stay empty. `corte check` names the child when its span exceeds the grid's available columns, including when fewer `{ min }` columns fit in a narrower frame.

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

When the card is a reusable `Video.view`, put the span on a group in the parent. The parent chooses how much of its grid this occurrence takes, and `fit: "expand"` gives the card that area.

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

## What doesn't fit

Nothing is clipped unless you clip it: what doesn't fit is drawn where it lands, past its box. `corte check` reports it, frame by frame, with the node's place:

- `layout_overflow`: a child its group placed runs past the group's box, or a group holds more than its room gives it. What you pin with `at` or move with `translate` is yours, so it isn't reported.
- `text_overflow`: text that doesn't fit its box even at its `minFontSize`.
- `text_cut`: text `maxLines` cut short.
- `layout_missing_size` means a painted box lacks a source for its width, height or both. The `axis` field identifies which. Give the box content or dimensions, or size its parent and use `"fill"`. A deliberate zero counts as a size.
- `layout_ignored`: a setting that has no say where it is, such as `grow` in a group whose children overlap, or `at` in a row.
- `aspect_lost`: a node with an `aspect` that its room couldn't keep.

A layout that contradicts itself, such as a size of `"fill"` where nothing bounds the room, fails as a `FrameLayoutError` that names the node and says what to change. `corte inspect --json` says where every node lands and at what size each text was drawn. When the frame has layout warnings, it includes them in `findings`. For `kind: "missingSize"`, read `axis` to see which dimension to set.

## Text as a layout

When a view needs to know where the letters go, lay the text out with `Text.layout` and draw the label from it with `h.label.layout`. The layout is a value: the text's box, its lines (each with its stretch of the text, its baseline and its width) and its clusters (each letter, ligature or emoji the shaper keeps together, with where it starts, how far it advances, and its glyphs' outline as a `Path.Region`). It's laid out by the same engine as a label, so the label drawn from it sets every letter where the layout says, and what the view draws from the layout stays on its letters when the style changes. `Text.find(layout, "word")` finds a word's clusters by its text.

With `Video.Fonts`, the film loads the faces passed to `Text.layout` before the frame is ready. Reading a bad file fails that frame. Outside a view, load the faces with `Assets.fonts` first. The `Result` from `Text.layout` reports a `TextLayoutError` if a face is missing. After `.layout`, a label's style takes only how it's painted and moves, and its geometry only where it goes; its children, if it has any, split the layout's text into spans that paint and move.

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

Its clusters' outlines draw the text as shapes: put a path per cluster at the text's top-left corner, `h.path.source(cluster.outline).geometry({ at: { x: 0, y: 0 } })`, in a group as big as the layout, and stroke, trim or scatter them. When drawing a view on its own with `VideoUI.prerender`, use the `fonts` returned by `Assets.fonts` as its shared `Video.Fonts` value.
