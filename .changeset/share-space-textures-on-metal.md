---
"corte-video": patch
---

Composite eligible Space frames directly in Skia on Metal, keeping the 3D texture on the GPU until the frame is composed. CPU and vector exports use the existing RGBA path.
