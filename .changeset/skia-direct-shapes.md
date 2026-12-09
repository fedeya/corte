---
"corte-video": patch
---

Skia now draws every frame directly from laid-out scene geometry, including text, images, masks and filtered layers. Imported SVG artwork is prepared once per composition. Built-in pixel filters run on Rust workers, and video frames pass from FFmpeg to the compositor as raw pixels. Explicit SVG export remains available.
