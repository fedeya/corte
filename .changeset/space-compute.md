---
"corte-video": patch
---

`Space.compute` runs a program on the GPU for each element at each shutter sample. Its output columns stay on the GPU and feed `h.points.geometry`, `Space.shader` instance attributes and other compute programs. The renderer reads back validation counts each frame. A changing cloud of a million points drops from 175 ms to 11 ms a frame on Apple Silicon, and uploads 20 KiB a frame instead of 31 MiB.

The GPU checks every output against the bounds its program declares and fails the frame naming the program, the output and how many elements were wrong. `corte frame` lists each run with what it reads and writes, and says which of a cloud's columns are packed on the GPU.

`Space.Shape`'s point clouds name either a captured buffer or the columns they are packed from, so code that reads `data` as a string must check its type first.
