---
title: 3D
summary: Build a world of shapes, models, lights and cameras with Space and mount it in a frame.
order: 7
---

Space draws 3D worlds on the GPU, with light, shadows, fog, focus and motion blur. `Space.view` defines a part, or a whole world with its camera, and `h.space` puts the world in a frame:

```ts
import { GoogleFonts, Space, Video } from "corte-video"
import { Schema } from "effect"

const font = GoogleFonts.Bungee()
const Sign = Space.view({
  name: "Sign",
  props: Schema.Struct({ title: Schema.String }),
  view: h => h.group(
    h.text.geometry({ font, depth: 0.2 }).material({ color: "gold" }).children(h.props.title),
    h.box.geometry({ width: 5, height: 0.2 }).position([0, -0.2, 0]),
  ),
})
const Street = Space.view({
  name: "Street",
  view: h => h.world.camera({ position: [0, 0, 8], projection: { kind: "perspective", fov: 42 } })
    .children(Sign(h, { props: { title: "OPEN" } })),
})
export const Shot = Video.view({ name: "Shot", view: h => h.space(Street(h, {})) })
```

A Space view has props, reads and slots, as a video view does. `h.box`, `h.plane`, `h.sphere` and `h.cylinder` take their dimensions in `.geometry(...)`, and each call replaces the whole geometry. For lofts, walls and cut solids, see [Curves, surfaces and solids](/docs/3d/modeling).

Solid text takes the same `Assets.font` or `GoogleFonts` face as a label, one world unit to the em, centered on its baseline at y = 0. Its `depth` is 0.2 by default, and `spacing` adds room between letters, in ems.

`corte frame Film.ts --at 0 --json` reads what a world holds: each shape's kind, path and copies, the words of solid text, and the drawings painted on surfaces.
