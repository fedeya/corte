---
"corte-video": patch
---

Inspect a camera move with `plan.sample(now)` and pass the successful framing to `h.camera.frame(framing)`. The usual `h.camera.frame(plan, now)` still works. Use `Video.window` to read a move's signed timing and progress on the same clock.

For grid deformation, pass the original `Space.plane(...)` to `Space.make`. A spread copy is a plain mesh because its vertex order may have changed. Set the material on the object instead of copying the plane to style it.
