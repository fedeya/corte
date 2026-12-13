---
"corte-video": patch
---

Use `Space.pass` to reflect the current camera or look through another camera in the same world. Sample its color, depth, normals and `Space.layer` masks in a surface shader. Inspect the requested views with `corte frame --json`.

Apply `Material.reflector()` from `corte-video/kit` to a plane for sharp or blurred reflections. Custom surface shaders can follow the same plane with `mirror: "surface"` and measure offsets in pixels with `input.screenSize`.
