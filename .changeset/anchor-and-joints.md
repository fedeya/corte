---
"corte-video": patch
---

Attach a 3D part where it meets its parent and move it to a stop. An `anchor`, a point of the part's own, lands on its `position` and is the point its `rotation` and `scale` turn and size it round. A `slide: { axis, travel, min, max }` runs it from there along its parent's axes, and a `hinge: { axis, angle, min, max }` turns it in degrees round a line through its anchor; each rests exactly on a stop when driven past it. Things, groups, rows of `h.instances` and the node edits of a model take all three, `Space.Slide` and `Space.Hinge` are their types, and `Space.placement` and `Space.nodePlacement` follow them as the renderer does. `corte frame` lists where each anchor lands and how far each joint went, under `anchors`.
