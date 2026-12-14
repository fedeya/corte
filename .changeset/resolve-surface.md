---
"corte-video": patch
---

Space now reads surface orientation and depth together when both are needed after multisample antialiasing, avoiding a second pass over the same pixels.
