---
"corte-video": patch
---

Draw every slow `Pixels.source` and `Pixels.filter` of a film on `corte render`'s threads, given `draw` or `prepare`: each thread prepares it from the composition's `assets.sources` by name, with the services `Composition.provide` gives the film. A source a thread can't prepare draws on the render's own thread and is named, with why, in `sourcesKeptHere` and a `kept_here` finding.
