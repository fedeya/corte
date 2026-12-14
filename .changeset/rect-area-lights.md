---
"corte-video": patch
---

Light a world with softboxes and panels: `h.rectAreaLight.position(p).target({ local: q }).style({ width, height, color, intensity })`, or a `Space.RectAreaLight` in a world's `lights`. Its `intensity` is how bright it lights its target (1: a white card there looks as bright as its color), so its size says how soft its light is, the light falls off away from the target as a real panel's does, and shiny things show it as a highlight its shape and size, sharp when smooth and spread when rough, stretched by `anisotropy`, colored by a thin film and with a `sheen`'s glow, as a lamp's. `.up(direction)` turns it round its aim; a group places, turns and sizes it. It shows in a fog that scatters, casts no shadow and isn't drawn. `corte frame` lists each one with its size, the ways its face points and its height runs, its color and intensity.
