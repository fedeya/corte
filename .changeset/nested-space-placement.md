---
"corte-video": patch
---

Reuse staged surfaces when 3D groups move. The native renderer updates the meshes below each moving group and skips unchanged branches, even when frames render out of order.
