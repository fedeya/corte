---
"corte-video": patch
---

Choose an animated glTF camera with `studio.camera("Main")` and place its punctual lights with `studio.lights()` from `const studio = h.scene(file)`. Use `Space.nodeCamera` for projected labels. Read the active lens and lamps in `corte frame --json`. Code reading decoded `Space.World` values directly should check for a camera selection before using its projection and handle `light: false`.
