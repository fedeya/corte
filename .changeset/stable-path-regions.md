---
"corte-video": patch
---

`Path.offset` keeps the original region when the requested change is too small to resolve, so a border can grow or shrink from zero without losing parts of the drawing. `Path.subtract` now accepts tangent and repeated circular cuts.
