---
"corte-video": patch
---

Animate any value a schema describes: `Animation.interpolate(t, keys, { as: schema })` eases numbers, whole numbers (rounded), points, tuples and records by name, takes `Scene.Color` through OKLab, and holds literals, booleans and strings from their key. `{ as: Struct, under: pose }` reads a layer of a character's controls over the pose under it, each key setting some fields, with `Animation.under` to ease from that pose and give it back. `Animation.toInterpolator` mixes two values the same way, and `Animation.overrideToInterpolator` gives a schema its own.

BREAKING CHANGE: `Animation.Track` is now a function of the values' schema, as `Schema.Array(item)` is: decode a track of numbers with `Animation.Track(Schema.Finite)` where you decoded with `Animation.Track`.
