---
"corte-video": patch
---

Gradients and `Filters.GradientMap` mix their colors in OKLab with alpha premultiplied, as CSS does by default, so red to blue passes `#8C53A2` instead of `#800080`. Choose another way with `interpolation` (`"oklch"`, `"oklch longer hue"`, `"srgb"`, `"srgb-linear"` and more, as `Scene.ColorInterpolation` lists them), and mix two colors the same way with `Scene.colorInterpolator`. To keep a gradient as it looked before, write `interpolation: "srgb"`.
