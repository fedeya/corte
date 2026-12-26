---
"corte-video": patch
---

Give a row of `h.instances.placements` a `key` in a Space view, as in `cars.map((car) => ({ key: car.id, position: car.position }))`, and it stays the same copy when the rows change order or others come and go. `Space.hit`, `Space.hits` and `Space.nearest` report it in `Hit.keys`, between the keys of what's round the batch and those of the part. `Hit.rows` still gives each row's index at that moment. Without a key, a copy is known by its index, as before. Two rows of one batch with the same key, whichever variant they show, fail the frame and the query, naming both rows.
