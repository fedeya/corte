---
"corte-video": patch
---

A Lottie animation is a video: `Assets.video` takes a Lottie JSON file or a dotLottie archive,
read with velato and drawn as vectors at each frame's time, placed with `Footage.play` and drawn
with `h.video`. Its image layers show the pictures it holds or keeps beside it, and Gaussian blur,
drop shadow, fill and tint effects are drawn. What corte doesn't draw yet, such as text layers and
expressions, fails to load with `Assets.UnsupportedLottieError`, naming each feature and the layers
that use it; a file velato can't read fails with `Assets.UnreadableLottieError`. `corte frame`
lists the layers each Lottie shows. `Footage.loop(video, { from, to, rate })` goes round a part of
any video, its sound with it, until its shot ends, as `Sound.loop` does. `Assets.DecodedVideo` is
now `Assets.RasterVideo | Assets.VectorVideo`, told apart by `kind`, and `Footage.Clip` is a placed
clip or a looping one, which has no `end`.
