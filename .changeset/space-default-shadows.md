---
"corte-video": patch
---

**Breaking change.** The sun, spotlights and point lights in Space now cast shadows by default on surfaces and in scattering fog. Explicit shadow presets and mesh `.shadow({ cast, receive })` settings still work as before.

To keep the previous look, set `shadow: false` on each light that omitted `shadow`. For a spot or point light, use `lamp.style({ shadow: false })`. For an explicit sun, add `shadow: false` to its existing `light` settings. If the scene used the implicit sun, use `.environment({ light: { direction: [-1, 2, 1.5], shadow: false } })` to keep its direction and ambient light. A panorama or imported lights still replace the implicit sun.

When reading `corte frame --json` or `Movie.inspect`, expect the implicit sun in `lights` and effective choices for each surface in `shadowSurfaces`, including surfaces without overrides. Named surfaces use paths such as `things[0].materials.Glass`. If copies of a surface differ in whether they cast, `cast` reads `"material"`.
