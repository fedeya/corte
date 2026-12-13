---
"corte-video": patch
---

`Filters.Dither` now uses the actual brightness of palette colors. Solid palette colors stay solid, and intermediate shades mix in the right proportions. Remove any `bias` you added to suppress stray dots on a dark background. Use `pattern: "none"` for the nearest shade without a pattern.
