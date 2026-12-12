---
"corte-video": patch
---

`corte timeline --json` gives each shot an exclusive `endFrame`. Its last frame is `endFrame - 1`, even when the film ends partway through a frame.

**Breaking change.** Use `Cut.Shot` in place of `Film.ShotSpan`. A prepared shot now keeps its exact timing, length, encoded props or shared value and the frames it occupies. Its transition keeps both its settings and its frames. Check `transition.durationInFrames` for a blend that lasts at least one frame. Build cuts with `Cut.fromTiming` or `Cut.fromLayout` to assign frames at the requested rate. Each nest now carries its frame rate.

`Cut.at` returns the shot that owns the frame. `Cut.find` returns the same timing and transition with the view's decoded props. Pass the actual components to `Cut.is` and `Cut.isAnyOf`.
