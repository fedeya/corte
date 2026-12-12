---
"corte-video": patch
---

Compose meshes and lights in spatial views that share the film clock, slots and props. Replace `Space.source` with `Space.make`, move the camera and parts into `Set.view`, and draw the result with `h.space.source(World(h, {}))`. Declare live inputs by role, for example `inputs: { screen: "texture" }`. Move motion into a view reading `Video.Time` and use `.shutter({ samples: 8 })` on the picture in place of `Space.shutter`.
