---
"corte-video": patch
---

**Breaking change:** `Animation.typewriter` is removed. To type text a character at a time, slice its graphemes: `Animation.graphemes(text).slice(0, Math.max(0, Math.floor((frame - start) * perFrame))).join("")`.
