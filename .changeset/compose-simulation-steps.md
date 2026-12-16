---
"corte-video": patch
---

Compose `Space.compute` calls in a `Space.simulation` update. Each calculation reads the complete results it depends on while the simulation advances a single step. Return columns alongside `Space.wgsl` expressions to calculate values such as velocity in the final state write.
