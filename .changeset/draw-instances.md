---
"corte-video": patch
---

Repeat a drawing or a 3D component with `h.instances.placements(rows).children(...parts)` in Video and Space. To mix drawings or poses, use `h.instances.variants({ open, closed }).placements(rows)` and set `variant` on each row. Copies share one evaluation of each template per sample. See counts by variant in `corte frame`.

Use `Points` to distribute copies on a grid, along a path or inside a region, and `Animation.emit` to sample a burst or a stream at any time. In Space, each copy can move, turn, scale, aim, tint and fade a whole group, including its lights.

If you match exhaustively on `Scene.Node` or `Scene.BlendMode`, handle `Instances` and `"plus"`, respectively. When traversing a `Space.Group`, check `"variants" in group` before reading `group.things`. Each named variant has its own `things`.
