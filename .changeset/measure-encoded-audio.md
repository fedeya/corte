---
"corte-video": patch
---

Check AAC and Opus peaks after encoding and lower the audio gain when a track exceeds −1 dBTP. `Movie.render` and `corte render` report the delivered loudness, true peak and any gain reduction, with a warning when the whole film misses its loudness target.
