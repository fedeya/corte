---
"corte-video": patch
---

Move drawings and meshes with the same rest-space function using `Deform.field`, `h.group.deform` and `h.mesh(...).deform`. A drawing and a subdivided `Space.plane` can also share a sampled `Deform.grid`. Follow a point on the sheet with `Deform.sample` or attach a drawing with `Video.ref`.

Use `Deform.smooth` to move a few controls on a flexible sheet, or `Deform.perspective` to pin flat artwork to four corners. Layers and pixel sources are drawn in the original box even if the deformation brings them into view from outside the frame.
