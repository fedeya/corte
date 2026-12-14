---
"corte-video": patch
---

Share a frame's depth of field and ambient occlusion out between its shutter's samples: each sample gathers its part of the taps and rays and the averaged samples gather them all, so motion blur no longer multiplies those effects' cost by its samples
