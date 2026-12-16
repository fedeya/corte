---
"corte-video": patch
---

Use `Space.transfer` in a simulation update to distribute particle values to a 3D grid, process cells with `Space.compute` and sample the results back on particles. Both directions share quadratic weights. Frame errors identify particles missing the grid margin.
