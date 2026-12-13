---
"corte-video": patch
---

Give Space materials `transmission`, `ior` and `thickness` for glass, screen-space refraction and rough transmission. Inspect the applied values in `corte frame`. Uniform glTF material factors are read on import.

**Breaking change.** `opacity` now fades the entire surface, including its reflections. For an old glass material with `opacity: 0.2`, start with `transmission: 0.8` and omit opacity. Use `opacity` for fades and `transmission` for light through the material.
