---
"corte-video": patch
---

**Breaking change:** `Animation.typewriter` and `Animation.graphemes` are removed: `Animation` keeps the math of motion over time, not splitting text. Split text with JavaScript's `Intl.Segmenter`, which keeps an accented letter or an emoji whole: `Array.from(new Intl.Segmenter().segment(text), (part) => part.segment)`, or with `{ granularity: "word" }` for words. To type text a character at a time, slice those parts: `.slice(0, Math.max(0, Math.floor((frame - start) * perFrame))).join("")`.
