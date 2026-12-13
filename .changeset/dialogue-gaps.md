---
"corte-video": patch
---

`corte timeline` reports gaps between scheduled dialogue clips. Echoes and other effects can still sound in a gap. Use `corte listen --range` to measure the mix.

BREAKING CHANGE: In `timeline --json`, read `dialogueGaps` instead of `silences` and `sources` instead of `under`. Each neighboring clip has a `source`. Its `caption` is absent for uncaptioned recordings.
