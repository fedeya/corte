---
title: Text and layout
summary: Set type in any font, wrap and fit it, move its letters, and arrange boxes in rows, columns and grids that fit any frame.
order: 4
---

corte reads each font's metrics, so it knows how wide text is before anything is drawn. It wraps lines, sizes boxes and lays things out in rows, columns and grids without you measuring anything.

A label measures its own text, and its group places it. This is a title in the middle of the frame:

```ts
import { Video } from "corte-video"

export const Title = Video.view({
  name: "Title",
  view: (h) => h.label.geometry({ align: "center" }).style({ fontSize: 96, fill: "#FFFAED" }).children("corte"),
})
```

A node's `geometry` says where it goes and how big it is. Its `style` says how it looks. Change the words or the font, and the layout follows.
