---
"corte-video": patch
---

Ask the surfaces a view draws where a ray meets them and which point is nearest: `Space.hittable` places the parts as the renderer does, deformations and posed rigid nodes included, and indexes each mesh's triangles once with three-mesh-bvh; `Space.hit`, `Space.hits` and `Space.nearest` answer with a `Space.Hit` that says where, how far, the normal, the side and which part; `Space.ray` is the camera's ray through a point of the picture. `Space.sphere`'s top pole sits on its axis exactly, closing a pinhole a ray straight down it slipped through.
