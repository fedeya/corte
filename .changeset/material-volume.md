---
"corte-video": patch
---

Fill a Space material with a `volume`, as water, wine, milk or blood fill what holds them. Its `absorption` takes light, turning it a `color` after a `distance`, and its `scattering` turns light aside every `distance`, so it glows where the sun, points, spots and the sky light it. Each is said on its own: wine only absorbs, milk only scatters, the sea does both. The scattering's `tint`, white by default, says how much of each color it scatters beside the others, and its `distance` how much in all. `absorption: false` or `scattering: false` turns off either one a model or an earlier `.material` gave, and leaves the other and the bending. How much of it each pixel sees through is measured, to its far side or to what's solid behind it, and the view through it bends to land on what it meets. glTF models' volume attenuation is drawn as an absorption. `corte frame --json` lists both with their coefficients, `false` where one is off, and `transmissionVariesBy` says what varies a transmission it reports as `"per pixel"`.

Light shafts in world fog show through a closed volume. The material dims and colors the light behind it, while the fog in front keeps its own light. Partly covered pixels at antialiased edges keep the beam and the tint of the glass. Thin lines behind a flat volume stay continuous across the diagonal between its triangles.

Space counts the temporary textures used to trace refracted rays when deciding how many frames to draw at once. Cameras and shutter samples share those textures within a frame. A frame that exceeds the budget can still render on its own.
