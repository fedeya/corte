---
"corte-video": patch
---

`corte render` measures time to first frame and sustained FPS using only newly drawn frames. A fully cached render omits both measurements. A render that draws just one frame reports only the time to that frame.
