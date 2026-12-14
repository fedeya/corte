---
"corte-video": patch
---

`Space.simulation` steps a state on the GPU from one fixed step to the next: rain that bounces and starts again, sparks, a flock that steers by its neighbours. A film declares the state, an `init` and an `update` block in WGSL, runs it in the timeline with `.simulate(params, { count, rate, length })` and reads it in a Space view with `Space.sample(simulation, time)`, one column a field for points, shaders and compute programs. Any frame steps to its own moment from the nearest state the renderer kept, so frame 500 is the same alone, in order, backwards, in parallel or in a shutter's samples. Parameters can follow each step's moment, a `between` block keeps a jump between steps, and each run is kept once a process and freed when the film's preparation ends.
