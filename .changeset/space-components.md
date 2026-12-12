---
"corte-video": patch
---

Compose meshes and lights in spatial views that share the film clock, slots and props. Replace `Space.source` with `Space.make`, use `h.mesh("cube")` inside `Set.view`, and draw the result with `h.space(World(h, {}))`. Declare live inputs by role, for example `inputs: { screen: "texture" }`. Move motion into a view reading `Video.Time` and use `.shutter({ samples: 8 })` on the picture in place of `Space.shutter`.
