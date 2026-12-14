---
"corte-video": patch
---

`Space.wgsl` declares a WGSL function, struct, constant or alias once, and `Space.shader` and `Space.post` call it after listing it in `uses`, under the name their code calls: `uses: { noise }`. A material and a camera effect can share one seeded noise, each at its own scale and coordinates. Code sees only what it lists, each declaration keeps a name of its own in the compiled program, so two `hash` functions or a name the renderer uses never collide, and each compiled stage receives only the declarations its blocks reach. A block or declaration that calls one of the renderer's own functions, such as its internal `noise`, is now refused with the name to list in `uses`. Compile errors inside a declaration name it and its line, and `corte frame --json` lists each program's `declarations`.
