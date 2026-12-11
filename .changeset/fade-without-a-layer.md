---
"corte-video": patch
---

A shape with an `opacity` and only a fill, or only a stroke, is drawn without an offscreen layer, so frames with many faded shapes draw several times faster. Its antialiased edge can differ by a few levels from before.
