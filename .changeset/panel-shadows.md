---
"corte-video": patch
---

Rectangular lights now cast shadows by default. Move a card across a panel to cut the highlight on metal while the rest of the panel still lights the floor. Rigid objects can keep their contact shadows alongside cutouts and skinned meshes. These scenes can cost more to render, and very close cutout edges can still leak light.

BREAKING CHANGE: To keep the previous lighting and skip the shadow work, set `shadow: false` in `h.rectAreaLight.style` or on `Space.RectAreaLight`. In `Movie.inspect` and `corte frame --json`, read the panel’s `shadowed` as a boolean instead of the literal `false`. It reports the setting at the first shutter sample.
