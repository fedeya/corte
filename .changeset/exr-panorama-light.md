---
"corte-video": patch
---

Light a world with everything an EXR panorama holds. A 16-bit EXR, one with an alpha or one of a single channel was clipped to white as it was read, so its lamps and suns lit and reflected no more than a white wall. Films lit by such a file get brighter: lower the sky's `strength` or the world's `exposure` to taste. A sun too bright for a 16-bit EXR to hold, stored as an infinity, now shows as the brightest light instead of black.
