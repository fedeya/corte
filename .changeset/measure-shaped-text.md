---
"corte-video": patch
---

Measure and wrap text with the same shaping as the Skia renderer, so kerning, ligatures and combining marks contribute their rendered advance to layout and `Video.textWidth`.
Read font names and vertical metrics with Skrifa in the native addon. Use the shaped glyphs' bounds for culling and the renderer's font selection for missing-glyph warnings.

When passing `Video.Fonts` to `VideoUI.prerender` or `Video.textWidth`, use the loaded value from `Assets.fonts` or `Assets.load`.
