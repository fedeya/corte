---
"corte-video": patch
---

Large 3D scenes render faster when only a few shapes change between frames. Space keeps the geometry used by the current frame on the GPU and counts only unused shapes toward its cache limits.
