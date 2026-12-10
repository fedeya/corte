---
"corte-video": patch
---

Report invalid 3D part references as `Pixels.InvalidPartError` with the field's path, and recursive nest frames as `Composition.NestInsideItselfError` with the repeated frame and its loop. Acyclic nest chains can exceed 32 levels in picture, audio, captions, and CLI reports.
