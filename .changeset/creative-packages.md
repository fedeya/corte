---
"corte-video": patch
---

Convert SVG drawings to editable cubic Bézier contours with `Path.cubicContours` and test points against a fill in one batch with `Path.membership`. Both return a `Result`. If you match every `Path.GeometryError.operation`, include `"cubicContours"` and `"membership"`. Nearly closed elliptical arcs now keep their shape when bound to a rig.

Paths, rigging, filters and transitions keep their existing imports. `Assets.Loaded.filters` now lists only prepared filters. To prepare a built-in filter up front, include it in `Assets.load`'s `sources`. Saved scenes can still use built-in names directly.
