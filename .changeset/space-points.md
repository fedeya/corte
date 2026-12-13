---
"corte-video": patch
---

Draw point clouds from arrays with `h.points.geometry({ positions, colors, diameter })`: each point a disc or square facing every camera, sized in local units like a sprite, colored in linear light and faded with `opacities`, all from one buffer a frame with no node or placement a point. A cloud holds what its arrays held when it was made, and each frame sends the GPU only the pages that changed. `corte frame --json` reports each cloud's count, diameters, colors, fading, box and bytes.
