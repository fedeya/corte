---
"corte-video": patch
---

Connect drawings, lists and grids to SkSL sources and filters. Share functions with `Pixels.declare` and inspect the inputs each program reads with `corte frame`.

**Breaking change** Write SkSL with `Pixels.sksl` and remove uniform declarations. Replace the input list with named reads such as `const photo = Pixels.input.picture("photo")` and `${photo.sample}(p / canvasSize)`. Pass drawings together with the parameters in `Tint.with({ photo: drawing, amount: 0.5 })`. JavaScript sources keep their separate drawing argument.
