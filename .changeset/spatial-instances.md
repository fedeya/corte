---
"corte-video": patch
---

Repeat a component with `h.instances.placements(rows).children(...parts)` in both Video and Space. Each `Space.Instance` can move, turn, scale, aim, tint and fade animated parts and their lights. See copy counts by variant in `corte frame`.

In Video, replace `h.instances.placements(rows, { dot: Video.texture(size, drawing) })` with `h.instances.placements(rows).children(drawing)`. Set the drawing's geometry or wrap it in `Video.sized` if it needs explicit dimensions. For multiple drawings, replace the row's `texture` with `variant` and use `h.instances.variants({ dot, streak }).placements(rows)`. Low-level `Scene.Instances` inputs now take their dimensions from their children. Use an empty name for the single unnamed template.
