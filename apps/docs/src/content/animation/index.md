---
title: Animation
summary: Move things as a function of the film's moment, with easing, keyframes, randomness, many copies and state that steps.
order: 5
---

There is no playhead to keep in sync and no state that carries from one frame to the next. A view reads its moment and returns what that moment looks like. A frame ten minutes in renders as fast as the first, and two renders of the same frame are identical.

The `Animation` module is plain math on that moment. A view computes in seconds and writes a length of time in words, `"0.4 seconds"`, so a motion lasts as long at 24 frames a second as at 60. A wheel that turns a quarter turn a second:

```ts
import { Video } from "corte-video"

export const Wheel = Video.view({
  name: "Wheel",
  reads: { time: Video.Time },
  view: (h) =>
    h.rect
      .geometry({ align: "center", width: 300, height: 60 })
      .style({ fill: "#FF6443", transform: { rotation: 90 * h.reads.time.age } }),
})
```

Each example in this section is a view you can drop in a shot, or a function a view calls with its moment.
