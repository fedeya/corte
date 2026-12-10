---
"corte-video": patch
---

A span inside a label takes `translate`, `transform` and `blur`, and moves, turns and blurs from where layout put it without moving the rest of its label: split a title into a span per letter or word to animate each on its own. A label is now shaped whole across its spans, so splitting it keeps the kerning between them, and a ligature never joins two spans. A span that moves, turns or blurs never wraps.
