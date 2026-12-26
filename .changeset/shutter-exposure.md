---
"corte-video": patch
---

Let a Space world vary its `exposure` during a shutter. Each sample now contributes its own exposed light to the average before the shared `tone` curve. Fixed exposures and single samples keep their previous rendering.
