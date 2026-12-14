---
"corte-video": patch
---

A film's `Space.shader` no longer makes every way of drawing with it when it's added: each pipeline (solid or clear, through glass, into fog, on both sides or mirrored, antialiased or not) is made the first time a frame draws that way, and a film prepared again, or drawn on another thread, reuses the program the first one made. A new surface shader's first frame takes about half a second on an M-series Mac where it took over three, and a process's first Space frame about one second where it took nearly eight.
