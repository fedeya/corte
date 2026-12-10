---
"corte-video": patch
---

Write a custom layer filter in SkSL with `Pixels.filter`. Skia can apply a chain of these filters while the layer stays on the GPU, including layers containing Space textures on Metal.

`Pixels.shader` now takes `sksl`. Port WGSL sources to `half4 main(float2 p)` with named uniforms and premultiplied RGBA output. Skia draws the shader and its named inputs on the same backend as the scene. The old WGSL fragment pipeline and `Pixels.Gpu.shader` have been removed.
