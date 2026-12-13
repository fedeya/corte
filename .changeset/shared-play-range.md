---
"corte-video": patch
---

Use the same `{ from, to, rate }` or `{ from, length, rate }` with `Sound.play` and `Footage.play`. The source supplies the in and out points. The film supplies the duration. Sync and envelopes follow the selected edges.

Replace `trimStart` with `from` and `Footage.Span` with `Moment.Span`. Write bounds and sound offsets in words or as Effect Durations. Omit unused bounds and pass only options supported by each playback operation.
