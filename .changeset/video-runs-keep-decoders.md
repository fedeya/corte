---
"corte-video": patch
---

A video read in several places at once keeps one decoder per place. A render that encodes distant pieces of a clip side by side, or a film that shows the same clip twice in a frame, no longer restarts FFmpeg for every frame. A 16.8 s clip rendered with 15 frames at once took 401 decoder starts and 25 s; it now takes 4 starts and about 1 s, with the same file.
