---
"corte-video": patch
---

Move a point by pixels with `Video.offset(point, { space, x, y })`. `space: "picture"` keeps a label or a path's end a fixed number of pixels from a drawing on screen, through cameras, transforms and deformations. `space: "drawing"` moves a `Video.ref(id).point(…)` in the drawing's own pixels, so it turns and scales with it. Read where points land as numbers with `Video.measure(h, { points: { grip } }, (points) => …)`, for a calculation such as `Kinematics.reach`. It takes no room in its group's layout. `corte frame` and `Movie.inspect` list each point read, in its group's axes and in the picture's pixels.

`ref.point(point, { offset })` is gone: write `Video.offset(ref.point(point), { space: "drawing", x, y })`. Handle `FrameLayoutError` in exhaustive matches on `VideoUI.SceneTreeError.reason`.
