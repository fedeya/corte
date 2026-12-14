---
"corte-video": patch
---

A GPU program's parameters take every type its shader language has, read from the schema that declares them: `Schema.Int` is an `i32` (an `int` in SkSL), one checked by `Schema.isUint32()` a `u32`, every 32 bits of each arriving exact, `Schema.Boolean` a `bool` (an `int` of 1 or 0 in SkSL), tuples of them vectors such as `vec2i`, and tuples of number tuples matrices, one tuple a column. `Space.Matrix` declares a `mat4x4f`, and `Space.matrix(placements, { in })` makes one that does what `Space.placement` does, so a program can move, turn and scale what it reads by where a part is at each step: `Space.matrix([], { in: [placement] })` takes the world's points into the part's own coordinates. Space shaders, post effects, computes and simulations, and SkSL sources and filters, all take them.
