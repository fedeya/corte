---
"corte-video": patch
---

`Space.curve(points, { closed, up, level })` is a smooth curve through a few points, for a tube or a sweep to follow and for things and cameras to ride. `Space.tube`, `Space.sweep`, `h.tube.geometry` and `h.sweep.geometry` take `curve` in place of `points`, `up` and `closed`. `Space.onCurve(curve, { distance })` or `{ fraction }` is a placement on it by length, with the curve's `up` there: equal distances are equal steps whatever the points' spacing, its front faces along the curve and its top is the one the tube along it has. `Space.curveLength` says how long it is. A point given twice is a corner; `level` keeps the top toward `up`, as a road's is. Polylines through `points` sweep as before.
