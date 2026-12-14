---
"corte-video": patch
---

Use pixel sources and filters directly in views. The first frame that uses one prepares it once for that film. Incremental rendering now checks SkSL filters and redraws frames that depend on JavaScript filters.

**Breaking changes** Remove `assets.sources` from `Film.make` and `Pixels.Gpu.layer` from programmatic renders. Use `yield* Terrain.prepare` in the timeline when a source or filter has a `load`. Raw scenes still use `Assets.load` to resolve names.

Replace `Pixels.shader(name, options)` with `Pixels.source(name, options)` and `Scene.Filter.Grain(params)` with `Filters.Grain.with(params)`, likewise for the other built-in filters. Both SkSL sources and filters now accept numbers, colors and vectors. The 3D error types belong to `Space`.

Pass drawings directly to a JavaScript source by name, for example `h.pixels.source(Melt.with(params), { picture: scene })`. Replace `h.texture.name("screen").geometry(size).children(view)` with `{ screen: Video.texture(size, view) }` for a screen with its own dimensions. A direct input follows the source box and resolution. Give repeated instances with the same source and inputs distinct keys. List fixed input names in `inputs` on JavaScript sources and 3D worlds to check them in TypeScript.
