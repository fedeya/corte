---
"corte-video": patch
---

Add `Physics`: bodies that fall, collide and stack, simulated with Rapier's deterministic build from the moment the timeline runs `Physics.simulate` (give the film `Physics.layer`), and read in any Space view with `Physics.at` as placements. Its contacts and the moment the pile settles are film moments. Add `Animation.simulate` and `Animation.sample` to step a state of a film's own at a fixed rate and read it at any moment, between steps included.
