---
"corte-video": patch
---

`Space.distanceField(parts, { cell })` measures `Space.hittable` parts into a signed distance field a GPU program reads: per cell, the way out of the parts and how far their surface is, below 0 inside. A simulation reads it with a `Space.input.grid` of 3 dimensions and size 4, so rain, sparks or snow meet the real shape of a model, not one written by hand in WGSL. A part that moves is measured once standing still and read where a `Space.matrix` parameter puts it at each step. It fails with `DistanceFieldError` for a cell or margin it can't lay out or parts with no triangles. `examples/features/Train.ts` has rain running off a passing train.
