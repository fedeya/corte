---
"corte-video": patch
---

Fix videos with rotation metadata near a quarter turn appearing stretched or measured sideways. Imported footage and the CLI now share the same size, pixel aspect ratio and duration information. Loading a video also reads its audio metadata in the same pass.
