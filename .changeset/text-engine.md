---
"corte-video": patch
---

Text is laid out and drawn by one engine, Parley: where lines break, where each letter goes and what a label covers are measured exactly as they're drawn, right-to-left text, tracking and fallback fonts included. Lines break where Unicode allows, never at a no-break space nor inside a word two spans share. A ligature that joins letters of two spans is drawn with the first, as a browser draws it; to move each glyph on its own in a font with ligatures, split by `Text.layout`'s clusters. A scaled span's blur scales with it, a label drawn from `Text.layout` keeps the layout's lines and cut wherever it's placed, and rooms are measured with the fonts views read under `Video.Fonts`.
