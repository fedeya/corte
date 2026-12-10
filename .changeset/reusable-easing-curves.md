---
"corte-video": patch
---

Add `corte-video/Easing` with presets, cubic Bézier curves, piecewise curves, regular steps, and curves sampled from functions. Use the same JSON-serializable curve for animation, transitions, and audio automation.

**Breaking changes**

- Replace easing strings such as `"easeOut"` with curve values such as `Easing.easeOut`. In JSON, a preset is written as `{ "_tag": "Preset", "name": "easeOut" }`.
- Replace `Animation.Easing.easeOut(t)` with `Easing.evaluate(Easing.easeOut, t)` and the `Animation.EasingNames` schema with `Easing.Easing`.
- Use `Easing.sample(fn)` to turn a custom function into a reusable curve. This approximates the function with straight segments. Use `Easing.piecewise` for explicit jumps or to join curves.
- Sound fade-outs evaluate easing from the start of the fade toward silence, the same direction as keyframes and mix releases.
