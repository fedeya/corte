---
"corte-video": patch
---

Load only the model reader a file needs. OBJ files skip glTF Transform, and uncompressed glTF and GLB files skip Draco and Meshopt. `Space.read` reports malformed percent escapes in a glTF resource URI as an `InvalidGltfError` inside `SpaceError`.
