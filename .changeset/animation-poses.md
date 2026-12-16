---
"corte-video": patch
---

Animate numbers, colors and choices and the structs of them, and act a character in overlays. `Animation.interpolate(t, keys, { as: schema })` eases numbers, whole numbers (rounded), and the structs, tuples and records by name of what animates, takes `Scene.Color` through OKLab, and holds literals, booleans and strings from their key; any other schema fails saying where, unless `Animation.overrideToInterpolator` gives it its own way. `Animation.overlay(t, keys, { as: Struct, fadeIn, fadeOut, end, weight })` lays keys of some of a struct's fields over the pose under it, as gestures stacked with `pipe` over a rest pose. `Animation.toInterpolator` mixes two values by a weight, and `Animation.overrideToInterpolator` gives a schema its own way between keys.

BREAKING CHANGE: `Animation.Track` is now a function of the values' schema, as `Schema.Array(item)` is: decode a track of numbers with `Animation.Track(Schema.Finite)` where you decoded with `Animation.Track`.
