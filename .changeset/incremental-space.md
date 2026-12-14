---
"corte-video": patch
---

`corte render --incremental` reuses unchanged 3D frames and encoded stretches, including worlds that show a drawing on a surface. Corte checks the world's resources and the drawing's inputs before reusing the result, without rendering the world again.
