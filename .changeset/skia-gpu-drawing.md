---
"corte-video": minor
---

Skia can draw frames on Metal on macOS and Vulkan on Linux and Windows. CPU drawing remains the default. Set `CORTE_DRAW_ON=gpu` to require the GPU or `CORTE_DRAW_ON=auto` to use hardware when available. Programs can provide `Skia.layerGpu` or `Skia.layerAuto`. All three Skia layers provide the `Rasterizer.Device` service so programs can inspect the selected device.
