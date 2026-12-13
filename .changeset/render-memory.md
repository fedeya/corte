---
"corte-video": patch
---

Render fewer frames at once by default when frames are large, memory is low or the incremental cache needs room for pixels. Renderers wait for slow cache writes and progress readers. The render command reports the chosen per-process concurrency in `--json`. Explicit concurrency still takes precedence.
