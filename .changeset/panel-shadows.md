---
"corte-video": patch
---

A rectangular panel now casts shadows. A moving object can cut the highlight on metal while the visible part of the same panel lights the floor. The panel’s size and orientation shape the penumbra. `corte frame --json` reports whether the panel casts shadows.

BREAKING CHANGE: To keep the previous lighting and cost, set `shadow: false` in the panel’s style or on its `Space.RectAreaLight`.
