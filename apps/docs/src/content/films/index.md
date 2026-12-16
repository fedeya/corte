---
title: Films
summary: Understand the two halves of a film, views that draw a moment and a timeline that runs in film time.
order: 2
---

A film has two halves. **Views** draw the picture for a given moment. The **timeline** decides which view is on screen when, and what plays under it.

The timeline is an Effect program that runs in film time: `yield*` means "then", and `Effect.sleep` waits in the film, not in real time. Here a title holds for two seconds, then the credits for three:

```ts
import { Effect } from "effect"
import { Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  view: (h) => h.label.geometry({ align: "center" }).style({ fontSize: 96, fill: "#FFFFFF" }).children("Una pelota"),
})
const Credits = Video.view({
  name: "Credits",
  view: (h) => h.label.geometry({ align: "center" }).style({ fontSize: 48, fill: "#FFFFFF" }).children("A film by Ada"),
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Title, { length: "2 seconds" })
        yield* Film.shot(Credits, { length: "3 seconds" })
      }),
  }),
)
```

A view is a pure function of its moment, so corte can draw any frame on its own, in any order. The timeline never counts frames: a sound and a picture placed at the same moment land on the same frame, at any frame rate.
