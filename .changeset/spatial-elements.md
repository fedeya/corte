---
"corte-video": patch
---

Build a 3D component with `Space.view`. Put solid text, boxes, planes, spheres, cylinders, lathes, extrusions, tubes and sweeps directly in its tree. Use `Space.make` for named resources. Inspect the shapes and text in `corte frame --json`.

**Breaking change.** Replace a catalog entry made with `Space.text(title, { font: url })` and its mesh reference with `h.text.geometry({ font }).children(title)`. Use an `Assets.font` or `GoogleFonts` face, shared with 2D text. Captured worlds now store a mesh name or a `Space.Shape` in `Space.Thing.mesh`. Narrow with `typeof thing.mesh === "string"` before looking up a name. Use `Space.Shape` for the description in place of `Space.TextShape` and `Space.Instance.fields` for the placement fields formerly on `Space.Thing.fields`.
