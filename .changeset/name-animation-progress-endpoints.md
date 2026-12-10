---
"corte-video": patch
---

**Breaking change:** `Animation.progress` now takes named frame endpoints, like `Moment.progress`. Replace `Animation.progress(frame, start, duration, easing)` with `Animation.progress(frame, { from: start, to: start + duration, easing })`. If the film already has an ending frame, pass it directly as `to`.
