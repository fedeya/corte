---
"corte-video": patch
---

Replace `Space.file(path, options)` with `Assets.model(path, options)` and `Space.MeshFile` with `Assets.ModelFile`. The latter is also a schema for view props. Omit `size` to preserve file coordinates or give a positive, finite length. Keep passing the model to `h.mesh`, `h.scene` and `Space.read`.
