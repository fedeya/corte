---
"corte-video": patch
---

Render scenes in parallel when a film file uses `Film.provide` only to cast voices with `Voice.toLayer`. The original process prepares the voices once and shares their recorded takes with the workers. When rendering the root film, workers also reuse its `Mix.listen` analysis. Films that also provide other services keep those services and their scenes together.
