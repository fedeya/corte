---
"corte-video": patch
---

Paint fills and strokes with colors, linear, radial and conic gradients or repeating drawings. CSS colors accept alpha, including `rgba()`, `#RRGGBBAA` and `transparent`. Paint opacity multiplies color alpha. Gradients interpolate premultiplied colors to avoid dark edges. Use a width track for pressure, `range` to reveal a stroke and `paintSpace: "stroke"` to follow the path. `Path.outline` turns stroke geometry into a reusable region.

Migrate `stroke.color` to `stroke.paint` and `Scene.Fill` and `Scene.Gradient` to `Scene.Paint`. Rebuild saved scene frames at version 4.
