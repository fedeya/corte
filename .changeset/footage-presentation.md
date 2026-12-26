---
"corte-video": patch
---

Breaking change for raster footage. `RasterVideo.frameAt` now returns the original picture on screen at the requested source time, including at variable frame rates. `frames` counts pictures in the file and `VideoFrame.index` counts from zero in presentation order. Replace `index / filmFps` with `VideoFrame.start`, the presentation time as a `Duration` from file start, and use `seconds` for duration. Use `Assets.PictureIndex` for the new index and keep a separate `Film.FrameIndex` for film frames. Invalidate saved frame numbers and caches made on the film grid. `Footage.play` and `h.video.clip` keep their syntax. A held trim excludes the picture starting at its out point.

`Footage.Playing` and the JSON of a placed `Footage.Clip` require the original exclusive `to` as a `Duration`, including for nests. Regenerate saved clips and shot props from the edit or supply the original out point. The rounded film end cannot recover it. Test `"loop" in clip` instead of `"to" in clip` for loops.

`corte find` reports source times with up to nine decimal places. Copy text such as `"2.183333333 seconds"` into a trim. Update text parsers expecting the short unit `s` or exactly three decimals. JSON keeps numeric seconds. Use `Duration.seconds` without first rounding to milliseconds. For `--changes` and the nested `video` of a change in `--footage`, move reads of the former `end` to `lastStart`. The new `end` is exclusive like a text occurrence's and is omitted when unknown. Check for it before using it as `to`. Both indices in `frames` remain inclusive. Text occurrences also omit `end` when the picture track has no known end. Still images have neither `start` nor `end`.

Saved clips now fail at `end` if the placed duration contradicts the source interval and rate. Reapply edits through `Footage.play` and regenerate the clip. Loops cannot also carry a placed end. Clip duration, cues and shared sound ranges use the same time conversion, including slow-motion cuts copied from `find`.
