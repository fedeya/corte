---
"corte-video": patch
---

Read a glTF's vertex alpha, which its cutouts and blends read, into a mesh's new `alphas`, carried by
`Space.combine` and drawn on the GPU. A surface's metallic-roughness picture is now its
`roughnessMap` and `metalnessMap`, so a `Space.combine` part that says only its roughness keeps its
metalness map, as a thing's material does. `Space.combine` throws when a part's surfaces don't fit
its mesh, instead of letting another part's count hide it. A glTF part cut out everywhere keeps its
name for `materials`.
