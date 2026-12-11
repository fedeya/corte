---
"corte-video": patch
---

Load what a `Pixels.source` or `Pixels.filter` needs once, as data, and draw every slow one on `corte render`'s threads. `prepare` is gone: a source that reads a file or a film's service first gives `data`, a Schema, and `load`, an Effect run once on the render's own thread, and `draw` gets that data last, `(canvas, params, inputs, data)` for a source and `(canvas, params, layer, data)` for a filter. A thread finds the source among the composition's `assets.sources` and is sent the data once, encoded; it never builds the film's services. What `load` returns that doesn't fit `data` fails the preparation with an `InvalidDataError`. A source a thread can't draw is named, with a `reason` and a `message`, in `sourcesOnMainThread` and a `source_on_main_thread` finding.
