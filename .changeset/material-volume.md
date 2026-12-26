---
"corte-video": patch
---

Fill a Space material with a `volume`, as water, wine, milk or blood fill what holds them. Its `absorption` takes light, turning it a `color` after a `distance`, and its `scattering` turns light aside every `distance`, so it glows where the sun, points, spots and the sky light it. Each is said on its own: wine only absorbs, milk only scatters, the sea does both. How much of it each pixel sees through is measured, to its far side or to what's solid behind it, and the view through it bends to land on what it meets. glTF models' volume attenuation is drawn as an absorption. `corte frame --json` lists both with their coefficients, and `transmissionVariesBy` says what varies a transmission it reports as `"per pixel"`.
