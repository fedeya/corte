---
"corte-video": patch
---

Bind packed per-vertex and per-instance attributes to `Space.shader`. Use them for motion, cutouts, shading and compositing, inspect the rows with `corte frame`, and reuse unchanged GPU data across frames. Shader input layouts must now be present when their type declares required bindings.
