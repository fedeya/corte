---
"corte-video": patch
---

Compose balls, rotated ellipsoids, planes and scalar grids with `Space.field.sum`
or `sumAll`. Sample them with `Space.field.toGrid` and pipe the result into
`Space.isosurface`. A grid from `Space.density` can supply both values and the
sampling box. Read one cell of a selected grid with `Space.input.grids`
and its `load` operation.

Stored options with an explicit `size` retain their component count in
`Space.grid`, `Space.input.grid` and `Space.input.grids`.
