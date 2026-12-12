---
"corte-video": patch
---

Films load images and videos on first use. Remove `images` and `videos` from `Film.make({ assets })`. Pass the file directly to `h.image.source`, `h.video.source`, `Assets.info` or `Footage.play`. A timeline that needs a new file can run again while the film prepares it. Raw scenes still list files in `Assets.load`.
