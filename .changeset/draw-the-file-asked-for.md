---
"corte-video": patch
---

A view that draws an image or a video now fails when the film's assets declare another file under that name, where it used to draw the declared file without saying so. The frame fails with `SceneTreeError` whose reason is `Assets.UndeclaredAssetError`, with the view and both files: give each file its own name.

Breaking change: `Assets.UndeclaredAssetError` has a `file`, the file asked for, and `SceneTreeError`'s reasons include it, so an exhaustive match on them handles one more.
