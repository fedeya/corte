---
"corte-video": patch
---

Define a GPU material with `Space.shader` and apply it with `.material(Rim.with({ gain: 2 }))`. Edit vertices, cut holes that also affect shadows and color surfaces before lighting. Inspect the parameters and texture keys with `corte frame --json`. Exhaustive switches over `InvalidPartError.field` and `GpuOperation` should handle `"shader"` and `"addShader"` respectively. Drawings used as raw shader inputs can report `as: "data"` in frame inspection.
