---
"corte-video": patch
---

Films load images, videos, sounds and fonts on use. Remove `assets` from `Film.make`. Pass files directly to `h.image.source`, `h.video.source`, `Assets.info`, `Footage.play`, `Sound.play` or `Sound.loop`. Pass a face directly to a label, span, caption or `Text.layout`. Move default fonts, ordered fallbacks and SVG families to the optional `Film.make({ fonts })` list. A timeline that needs a new file can run again during preparation. Raw scenes still list files in `Assets.load`.
