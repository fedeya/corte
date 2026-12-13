---
"corte-video": patch
---

Repaint a glTF or combined mesh without editing its vertices. Use `.materials({ Display: { color: "white", texture: program, unlit: true } })` to show a drawing on a black screen. Use `color: undefined` on a builder to clear just that color edit.

Breaking change. An explicit `color` on a part, mesh or named surface replaces its base RGB. Omit it to keep the original color, including where a saved world previously supplied white by default. Use an instance's `tint` to multiply the colors of a copy. `Space.Thing.color` is now optional. Read the material factor from `Space.Surface.baseColor` (linear RGB, white when absent). `Mesh.colors` holds only vertex paint and morph geometry no longer stores a tint.
