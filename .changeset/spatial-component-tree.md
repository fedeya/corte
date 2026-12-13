---
"corte-video": patch
---

Keep spatial components and their compiler together in the private Space package. Existing films still import `Space` from `corte-video`. TypeScript now checks drawing slots forwarded in lists, rejects reconstructed shader calls and prevents still worlds from claiming an animated clock. Pass a video drawing to painted slots, bind shader inputs with `.with` and let a view infer its clock.
