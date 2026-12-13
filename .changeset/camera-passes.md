---
"corte-video": patch
---

Use `Space.pass` to reflect the current camera or look through another camera in the same world. Sample its color, depth, normals and `Space.layer` masks in a surface shader. Inspect the requested views with `corte frame --json`.

Custom surface shaders can follow a plane with `mirror: "surface"` and measure offsets in pixels with `input.screenSize`.
