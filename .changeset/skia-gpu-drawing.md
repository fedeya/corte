---
"corte-video": patch
---

Choose where Skia draws with `--raster-device auto|cpu|gpu`. Set `CORTE_RASTER_DEVICE` to supply a default across commands. When neither is set, `auto` uses Metal on macOS or Vulkan on Linux and Windows when usable hardware is available and falls back to CPU. Programs can provide `Skia.layerGpu` or `Skia.layerAuto`. All three Skia layers provide the `Rasterizer.Device` service so programs can inspect the selected device.
