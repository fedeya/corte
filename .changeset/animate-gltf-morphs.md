---
"corte-video": patch
---

Play glTF shape-key animations alongside skeletons. Set individual weights on a copy with `.nodes({ Face: { morphs: { Smile: 0.8 } } })` or a shared `Space.Pose`. Read the available keys and current weights in `corte frame`. Code that switches exhaustively over `Space.Track.path` or `InvalidPartError.field` should handle `"weights"` and `"morphs"`, respectively.
