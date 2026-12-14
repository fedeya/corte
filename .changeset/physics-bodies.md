---
"corte-video": patch
---

Wrap meshes in `h.rigidBody` to infer one or more colliders, draw the recorded scene with `Physics.at`, and follow a named body with `Physics.follow`. Add `Physics` for bodies that fall, collide and stack, simulated with Rapier's deterministic build from the moment the timeline runs `Physics.simulate` (give the film `Physics.layer`), and available as named placements for data-only simulations. Its contacts and the moment the pile settles are film moments. Add `Animation.simulate` and `Animation.sample` to step a state of a film's own at a fixed rate and read it at any moment, between steps included.
