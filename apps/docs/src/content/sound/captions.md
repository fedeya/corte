---
title: Captions
summary: Caption every line, burn the captions into the picture in your own style, and export them as SRT or WebVTT.
order: 5
---

Every line a voice says is captioned. This guide changes what a caption says, burns captions into the picture in your style, and exports them.

## What a caption says

A line is captioned with its text, its `caption` if it has one, or not at all with `caption: false`. `\n` starts a new line, so a line can carry its translation under it. A caption shows while its line is heard, plus a `linger` (a quarter second by default), and never overlaps the next.

A voice's `speaker` names who says its lines. `Captions.box` shows it before the text, WebVTT tags it (`<v DIRECTOR>`) and SRT prefixes it (`DIRECTOR: Cut!`).

## Captions in the picture

Set `captions: { view: Captions.box() }` on the film to burn each line into a rounded box near the bottom. For your own style, pass a view that takes a `Captions.Cue` as its props:

```ts
import { Animation, Captions, Film, Speech, Video } from "corte-video"

class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}

const Caption = Video.view({
  name: "Caption",
  props: Captions.Cue,
  reads: { time: Video.Time },
  view: (h) => {
    const caption = h.props
    return h.group
      .overlap({ padding: 40, align: { x: "center", y: "end" } })
      .style({ opacity: Animation.progress(h.reads.time, { length: "0.2 seconds" }) })
      .children(
        h.group
          .overlap({ padding: { x: 20, y: 14 } })
          .style({ fill: "#0E0C18", radius: 14 })
          .children(h.label.style({ fontSize: 36, fill: "#FFFAED" }).children(caption.text)),
      )
  },
})

const Stage = Video.view({
  name: "Stage",
  view: (h) => h.group.style({ fill: "#22203A" }),
})

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () => Film.shot(Stage, Narrator.say("Every line gets a caption.")),
  captions: { linger: "0.4 seconds", view: Caption },
}).pipe(Film.provide(Narrator.toLayer(Speech.model("kokoro", { voice: "af_heart" }))), Film.entry)
```

The cue is the one the subtitle file gets: its `text`, and its `speaker` if any. `Video.Time` starts at zero for each cue, and `now.age` and `now.remaining` count the linger too; fade out with `1 - Animation.progress(now, { last: "0.2 seconds" })`.

The caption stays above the picture, through transitions too. `now.at` is still the film's moment, so a view that also reads `cut: Cut.Cut` can ask `Cut.at(h.reads.cut, now.at)` which shot is underneath. To reuse a component of yours, call it inside the view: `Title(h, { props: { title: h.props.text, size: 44 } })`.

## Exporting a subtitle file

```sh
corte captions Trailer.ts --output trailer.srt   # or .vtt
```
