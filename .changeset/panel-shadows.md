---
"corte-video": patch
---

A rectangular panel now casts shadows. A moving object can cut the highlight on metal while the visible part of the same panel lights the floor. The panel’s size and orientation shape the penumbra. Its intensity assumes a clear path to the target. In `corte frame --json`, `shadowed` reports whether Space checks for blockers at the first shutter sample.

BREAKING CHANGE: To keep the previous lighting and cost, set `shadow: false` in the panel’s style or on its `Space.RectAreaLight`.
