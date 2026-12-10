---
"corte-video": patch
---

Write a custom layer filter in SkSL with `Pixels.filter`. Skia can apply a chain of these filters while the layer stays on the GPU, including layers containing Space textures on Metal.
