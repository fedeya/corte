---
"corte-video": patch
---

Cut, join and intersect solids in the tree with `h.subtract(base, ...cutters)`, `h.union(...parts)` and `h.intersect(...parts)`. Operands are shapes, walled surfaces such as `h.loft.geometry(...).wall(...)`, `h.mesh(mesh)` and other booleans, each placed in the boolean's coordinates. Every face keeps the operand it came from: its texture coordinates, colors and normals, interpolated along a cut, and its paint, so a cutter's `.material(...)` shows inside the hole it makes and the boolean's `.materials(...)` reach its operands' named surfaces. The same operands make the same solid on every frame, thread and process, and `corte frame` lists each piece with its operation and operand. An operand that isn't a closed solid is refused with where it's open and what to add.

`Space.union`, `Space.subtract` and `Space.intersect` do the same with `Space.combine`'s parts and return the mesh as an `Effect` that fails with a `SolidError`, its `reason`, the `part` to blame and `at` where. They run on Manifold's WebAssembly, which loads the first time a boolean is made. Astra's `Shell.ts` now cuts a slot through the housing, trims its ribs to the skin and shows its section with a boolean.
