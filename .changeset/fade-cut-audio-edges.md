---
"corte-video": patch
---

Fade audio edges over 4 ms with a raised-cosine ramp wherever corte cuts into or cuts off a waveform — trims (`from`, `to`, `length`), `stop`, `Mix.stop`, loops, trimmed nest placements, and sounds cut by the film's start or end — so hard audio cuts no longer click. Sounds played whole from start to end stay unchanged sample for sample, and explicit `fadeIn`/`fadeOut` curves are preserved.
