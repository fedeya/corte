---
"corte-video": patch
---

Keep the light above white in an EXR panorama. A 16-bit EXR, one with an alpha or one of a single channel was clipped to white as it was read, so its lamps and suns lit and reflected no more than a white wall. Films lit by such a file get brighter: lower the sky's `strength` or the world's `exposure` to taste. A value too bright for a 16-bit EXR, which stores it as an infinity, now lights as the most 16 bits hold instead of black.
