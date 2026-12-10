---
"corte-video": patch
---

Use `Video.ref` with `h.path.moveTo` and `geometry({ at })` to draw curves, outlines and annotations from a node's laid-out box. Build paths with drawing methods or compose command lists with `Video.PathCommand`. A shot's overlays can follow the same drawings throughout its transitions. `corte inspect --json` shows each named box's oriented corners and bounds, and the resolved path geometry.
