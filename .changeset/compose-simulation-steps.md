---
"corte-video": patch
---

Compose `Space.compute` calls in a `Space.simulation` update. Each calculation reads the complete results it depends on while the simulation advances a single step. Return columns alongside `Space.wgsl` expressions to calculate values such as velocity in the final state write.

**Breaking change.** Replace `input.seconds` with `input.deltaTime` in simulation WGSL. The `update` callback uses `deltaTime` too. It measures seconds per physical step, while `time` measures seconds since the simulation started.
