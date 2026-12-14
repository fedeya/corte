---
"corte-video": patch
---

A group can now say that its shiny surfaces reflect their surroundings: `h.group.reflections("surroundings")`, or `reflections: "surroundings"` on a `Space.Group`. A car's paint then shows the tunnel's lights sliding by and the car overtaking it, a chrome kettle the studio's cards, the ones behind the camera too, base and clear coat each as rough as they are, and the sky where nothing is round it. The group leaves its own things out of what it reflects, sees them from the middle of its things at each shutter sample, corrected for distance, and reflects one bounce. An inner group can say `"sky"`, and `h.instances` takes it too. `corte frame` lists the groups that reflect their surroundings. The two clear coat maps share one GPU texture so shaders keep their existing image input limits. When the maps have different dimensions, each channel is resampled once to the larger width and height.

Use `.reflections("mirror")` on a plane, `.reflections("surroundings")` on a shiny mesh, or `.reflections("sky")` to restore the sky. Named surfaces override their mesh with `.materials({ Glass: { reflections: "mirror" } })`. Inspect mirror settings and shared views with `corte frame`.

**Breaking change**. Replace `.material(Material.reflector(options))` from Kit with `.reflections({ kind: "mirror", ...options })`. Use `Space.Reflections` in place of `Material.Reflector`. For a custom shader, read `Space.pass` directly.
