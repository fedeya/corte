---
"corte-video": patch
---

`Path.offset` moves curved boundaries smoothly from zero and can shrink thin shapes even when they span a large distance. `Path.subtract` handles touching and repeated circular cuts. Regions keep double-precision curves between operations.
