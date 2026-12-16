---
title: The scene IR
summary: Read a frame as the renderers see it, and build or check frames directly from plain scene nodes.
order: 7
---

Under every view is the scene IR: the plain description of one frame that the renderers draw. You read it when you inspect a frame, and you can write it yourself when a program of yours draws frames without a film.

```ts
import { Scene } from "corte-video"

export const frame = Scene.Frame({
  width: 1920,
  height: 1080,
  root: Scene.Group({
    fill: "#101018",
    children: [Scene.Text({ align: "center", fontSize: 96, fill: "#FFFFFF", text: "Hola" })],
  }),
})
```

A frame is a tree of tagged nodes with absolute positions, such as `{ _tag: "Rect", x, y, width, height, fill }`. `corte inspect` prints a film's frame in this form. Build one with `Scene.Frame`, `Scene.Group`, `Scene.Rect`, `Scene.Text` and the rest. `Scene.decode` checks a frame the way corte checks a film's.

To draw such frames and write a movie from them, see [Stills, inspection and errors](/docs/films/stills-and-errors).
