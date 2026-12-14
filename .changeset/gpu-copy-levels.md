---
"corte-video": patch
---

`h.detail` works among copies placed on the GPU from columns: each copy chooses its level there, for the camera and each `Space.pass`, by the same rule as copies placed by rows, and each view draws only the triangles of the levels it chose. A forest of 50,000 copies with a detailed tree near and a box far draws in about 5 ms a frame where drawing every copy detailed took about 56 (1280×720, M-series Mac). Each detail in `corte frame` now says how it was measured: `chosen: "counted"`, copy by copy, for copies placed by rows or from arrays the film holds, or `chosen: "within bounds"`, for copies a `Space.compute` run or a simulation places on the GPU, with the levels each view may draw and the range of its picture's height within the run's bounds.
