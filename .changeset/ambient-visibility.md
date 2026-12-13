---
"corte-video": patch
---

A world's `occlusion` now hides only the light from all round: the sun, lamps and what glows keep their light in a crevice, where they used to darken with it. It's measured as Blender measures ambient occlusion, with rays that a thing blocks before they're `radius` long, so a lid the camera can't see the underside of and a thing just outside the picture still shade what's under them, and a surface keeps much the same shade from any camera. Worlds with occlusion look darker in deep cavities and lighter where it used to darken light that isn't ambient. Lower `radius` or `strength` to soften it again. Worlds without occlusion draw as before.
