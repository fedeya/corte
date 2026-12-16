---
title: Moving text
summary: Bring a title in word by word or letter by letter, morph it into another title or a shape, and set text along a curve.
order: 4
---

Use this guide to bring a title in, morph it, or run it along a curve. Start with Kit's animated labels, and move spans yourself when they don't do what you need.

## Letters and words that enter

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

Kit's [Typography recipes](https://github.com/fedeya/corte/blob/main/packages/kit/src/typography.ts) are animated labels you place and style as `h.label`. Here the first word rises at once and the rest share one second, however many there are.

- For a steady rhythm, write `stagger: "150 millis"` or `stagger: "2 frames"` instead of `at`.
- To follow the real line breaks, give `Rise` a [layout](/docs/text/fitting#text-as-a-layout) and `by: "line"`. `by: "cluster"` keeps a ligature together.
- `Typography.Typewriter` reveals a string one grapheme at a time, or a layout one cluster at a time.
- When the timing comes from the film, pass `cues`: each piece of text with its `start`. For a lyric, `Typography.Highlight` takes a `fill` and cues with an `end` too.

Cues cover the whole text, spaces and punctuation included, even when a word comes twice.

## Turn a title into another title or a shape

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

`Typography.ParticleMorph` breaks the ink into dots that fly to the other drawing; a smaller `spacing` catches finer strokes with more dots. `Typography.Rearrange` takes two [layouts](/docs/text/fitting#text-as-a-layout) and moves each shared letter to its counterpart, accents and ligatures kept whole, while the others fade. Either end can be a filled `Path.Region`.

Both center the drawings in a group as wide as the wider and as tall as the taller. Pass `1 - progress` to fly back. [Anagrama](https://github.com/fedeya/corte/blob/main/examples/kit/Anagrama.ts) moves letters, and [Luna](https://github.com/fedeya/corte/blob/main/examples/kit/Luna.ts) makes a round trip.

## Moving spans yourself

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

A span takes `translate`, `transform` and `blur` as a node does, moving what it draws from where layout put it. The label is laid out once, as a whole, so its lines, its size and its kerning stay put while spans move. A typewriter is the same idea: each letter a span, shown when its time comes, and a centered line keeps its place from the first letter.

- Split with `Intl.Segmenter`, not `[...text]`, which cuts an accented letter or an emoji in two. `{ granularity: "word" }` gives words.
- A ligature across two spans, such as "ffi" in an italic, is drawn with the first. To move every glyph in a font with ligatures, split by a [layout's](/docs/text/fitting#text-as-a-layout) clusters.
- A span turns and scales about the middle of its box. `origin` picks another point.
- Motion never moves a line break. A span that wraps moves as one box around all its lines, so give each line its own span to move lines apart. A no-break space keeps two words on one line: `"Effect\u00A0UI"`.

## Drawing on a word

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

A span with an `id` is a box `Video.ref` can point at, wherever its line put it and however it moves. An underline or a circle drawn from it follows the word when the text changes. A span with an `id` never wraps.

## Text on a curve

```ts
import { Video } from "corte-video"

export const Arch = Video.view({
  name: "Arch",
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

Give a label's geometry a `path` and the text follows it. `offset` puts the text's `textAlign` point along the curve, as a share of its length, so `textAlign: "center"` with `offset: 0.5` centers it. Animate `offset` to slide the text along.

The text runs the way the path is drawn: reverse the path to hang it under the arch. Text on a curve is one line in one style. Its box is the curve's, and its letters run past it, as a stroke does.
