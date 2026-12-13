---
"corte-video": patch
---

Pass a group directly to `Mix.listen` to hear its sources together through their shared effects. Use `Mix.listen("master")` for the whole soundtrack, replacing `Mix.listen("mix")`. Drop point type arguments from `Mix.Listenable` and `Mix.listen`.

Timing records now store mix targets in `listenings[].of` just as changes do. Read `ListensToUnusedStrip.target` for unused groups and voices in place of `ListensToNoLine.voice`. Listening IDs from timing and `Movie.listen` pass directly to the cut's audio readers.
