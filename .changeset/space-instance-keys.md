---
"corte-video": patch
---

Give a row of `h.instances.placements` a `key` in a Space view, as in `cars.map((car) => ({ key: car.id, position: car.position }))`, and it stays the same copy when the rows change order or others come and go. Without a key, a copy is known by its row's index, as before. Two rows of one batch with the same key, whichever variant they show, fail the frame and the query, naming both rows. A shader's instance attributes still go by index: make them from the same sorted list as the rows.

**Breaking change.** `Space.Hit`'s `rows` now holds `{ index, key? }` for each `h.instances` round the part, outermost first, where it held the index alone. Read `hit.rows[0]?.index` where you read `hit.rows[0]`, and `hit.rows.map((row) => row.index)` for the list of numbers. To know which copy was hit when rows are sorted, compare `hit.rows[0]?.key` with your own ids. `hit.keys` still has the keys of elements alone.
