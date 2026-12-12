---
"corte-video": patch
---

Draw many copies of artwork in one `h.instances` batch. Use `Points` to distribute copies on a grid, along a path or inside a region, and `Animation.emit` to sample a burst or a stream at any time. Each texture renders once per batch per frame.

Breaking change for exhaustive matches: handle `Instances` in `Scene.Node` and `"plus"` in `Scene.BlendMode`. Helpers returning children for `h.pixels` should return `Video.TextureInput` or let TypeScript infer the texture type.
