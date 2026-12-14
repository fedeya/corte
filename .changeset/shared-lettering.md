---
"corte-video": patch
---

`corte check` and `Movie.check` warn when two labels share ink, even for one frame of a moving entrance. Each `text_overlap` reports both texts and nodes, their views when available, the affected frame interval and the bounds of the shared pixels on its first frame. Use `h.group.allowTextOverlap(true)` for intentional overlaps between children of one group.
