---
"corte-video": patch
---

Use `.reflections("planar")` on a plane in perspective to reflect the scene in moving water or a wet floor. The material's normal, viewing angle, roughness and coat control the reflection. Code that switches exhaustively on inspected reflections should handle `reflects: "planar"`. For a helper that passes a reflection choice to a group, use `NonNullable<Space.Group["reflections"]>` to accept only the choices a group can share.
