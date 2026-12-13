---
"corte-video": patch
---

Convert SVG drawings to editable cubic Bézier contours with `Path.cubicContours` and test points against a fill in one batch with `Path.membership`. Both return a `Result`. If you match every `Path.GeometryError.operation`, include `"cubicContours"` and `"membership"`. Rigging, point distributions and transitions keep their existing imports.
