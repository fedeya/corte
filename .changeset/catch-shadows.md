---
"corte-video": patch
---

Use `Material.shadowCatcher()` from `corte-video/kit` to put a subject and its shadows over footage. In `Space.shader`, edit lit pixels and read `input.shadow` in a `composite` block. Soft sun shadows now follow the slope of the receiving surface.
