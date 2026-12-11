---
"corte-video": patch
---

Renders lay text out faster: the engine tells where each line's pieces are in the text itself, and gives a paragraph's clusters only to what reads them (`Text.layout`, `corte inspect`), not to every frame that only needs its lines.
