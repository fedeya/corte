---
"corte-video": patch
---

Breaking change for raster footage. `RasterVideo.frameAt` now returns the original picture on screen at the requested source time, including at variable frame rates. `frames` counts pictures in the file and `VideoFrame.index` counts from zero in presentation order. Replace `index / filmFps` with the source time you passed to `frameAt`, and use `seconds` for duration. Invalidate saved frame numbers and caches made on the film grid. `Footage.play` and `h.video.clip` keep their syntax. A held trim excludes the picture starting at its out point.
