---
"corte-video": patch
---

Build a 3D component with `Space.view`. Put solid text, boxes, planes, spheres, cylinders, lathes, extrusions, tubes and sweeps directly in its tree. Reuse model and image values across components. Inspect the shapes and text in `corte frame --json`.

**Breaking changes**

- Replace `Space.make` and its catalog's `.view` with `Space.view`. Use `Space.tags` for static parts outside a view. Pass values to `h.mesh(car)`, `.material({ texture: paint, normalMap: grain })`, `.deform(Bend.with(params))` and `.environment({ sky: { kind: "panorama", panorama: studio } })`. Use `Space.input("screen")` for a drawing supplied by `h.space(world, { screen: drawing })`.
- Replace `Space.text(title, { font: url })` and its mesh reference with `h.text.geometry({ font }).children(title)`. Use an `Assets.font` or `GoogleFonts` face shared with 2D text.
- Remove catalog parameters from `Space.H`, `Space.Content` and `Space.Picture`. The latter two take live drawing requirements first. Replace `Space.MeshName` and `Space.PanoramaName` with the resource types or `keyof typeof models` for your own lookup table.
- Captured worlds store a resource key or a `Space.Shape` in `Space.Thing.mesh`. Narrow with `typeof thing.mesh === "string"`. Use `Space.Shape` in place of `Space.TextShape` and `Space.Instance.fields` for placement fields formerly on `Space.Thing.fields`.
