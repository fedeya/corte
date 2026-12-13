---
"corte-video": patch
---

Loading a TTC or OTC font collection with an empty or truncated directory now reports `NotAFontError` with the original file path. Valid fonts keep their existing cache entries.
