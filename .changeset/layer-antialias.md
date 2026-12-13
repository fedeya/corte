---
"corte-video": patch
---

Use `h.layer.style({ resolution: 1 / 4, antialias: false, sampling: "pixelated" })` for stepped edges on 2D shapes, strokes and text. Smoothing stays on by default. Nested layers and 3D worlds keep their own settings.
