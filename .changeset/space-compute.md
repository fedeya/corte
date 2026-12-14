---
"corte-video": patch
---

Work out a population's numbers on the GPU with `Space.compute`: a program run once an element at each shutter sample, from its index, its parameters and its attributes, whose outputs feed `h.points.geometry`, `Space.shader` attributes and other runs without reading anything back. A changing cloud of a million points drops from 175 ms to 11 ms a frame on Apple Silicon, and uploads 20 KiB a frame instead of 31 MiB.

The GPU checks every output against the bounds its program declares and fails the frame naming the program, the output and how many elements were wrong. `corte frame` lists each run with what it reads and writes, and says which of a cloud's columns are packed on the GPU.

`Space.Shape`'s point clouds name either a captured buffer or the columns they are packed from, so code that reads `data` as a string must check its type first.
