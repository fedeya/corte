---
"corte-video": patch
---

Build asymmetric grids with `.geometry({ span: { columns: 2, rows: 2 } })`. Grid, row and column layouts accept `gap: { x, y }` and preserve the other axis when a layout call changes one. `corte check` names children whose spans exceed the grid or are used outside one.
