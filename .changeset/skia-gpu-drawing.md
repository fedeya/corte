---
"corte-video": minor
---

The CLI uses Skia on Metal on macOS or Vulkan on Linux and Windows when usable hardware is available, with CPU fallback. Set `CORTE_DRAW_ON=cpu` to select CPU drawing or `CORTE_DRAW_ON=gpu` to require the GPU backend. Programs can provide `Skia.layerGpu` or `Skia.layerAuto`. All three Skia layers provide the `Rasterizer.Device` service so programs can inspect the selected device.
