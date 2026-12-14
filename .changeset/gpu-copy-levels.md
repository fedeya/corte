---
"corte-video": patch
---

`h.detail` works among copies placed on the GPU from columns: each copy chooses its level there, for the camera and each `Space.pass`, by the same rule as copies placed by rows, and each view draws only the triangles of the levels it chose. A forest of 50,000 copies with a detailed tree near and a box far draws in about 5 ms a frame where drawing every copy detailed took about 56 (1280×720, M-series Mac). `corte frame` reports such levels as chosen on the GPU (`chosenOnGpu`) instead of counting copies it can't place.
