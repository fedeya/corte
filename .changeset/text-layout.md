---
"corte-video": patch
---

A new `Text` module lays text out as a value a view reads: `Text.layout(text, { fonts, font, fontSize, width, … })` returns a `Result` of the text laid out as a label lays it out, with its lines and its clusters (each letter, ligature or emoji, with where it's drawn and its outline as a `Path.Region`), and `Text.find(layout, "word")` finds a word's clusters by its text. `h.label.layout(layout)` draws a label from it, so what a view draws from the layout stays on its letters; its spans split the layout's text to paint and move.

**Breaking change:** `Video.textWidth` is removed. Use `Text.layout(text, { fonts: h.reads.fonts, fontSize, font })` and read its `width`.
