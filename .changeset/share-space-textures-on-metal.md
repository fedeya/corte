---
"corte-video": patch
---

Composite eligible Space frames directly in Skia on Metal, keeping the 3D texture on the GPU until the frame is composed. CPU and vector exports use the existing RGBA path.

Ship Skia and Space in one native addon per platform. CPU-only rendering can still load the addon without a GPU.
