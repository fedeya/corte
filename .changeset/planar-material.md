---
"corte-video": patch
---

Use `.reflections("planar")` on a plane in perspective to reflect the scene in moving water or a wet floor. The material's normal, viewing angle, roughness and coat control the reflection. Code that switches exhaustively on inspected reflections should handle `reflects: "planar"`.
