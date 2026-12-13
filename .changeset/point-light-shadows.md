---
"corte-video": patch
---

Give a point light `shadow: true` to let objects block it in every direction, on surfaces and in fog. Control resolution, softness, intensity and bias with the same `Space.Shadow` preset on the sun, spots and point lights. Use `.shadow({ cast: false, receive: true })` on solids to set each role independently. Inspect light settings and mesh choices with `corte frame --json`.
