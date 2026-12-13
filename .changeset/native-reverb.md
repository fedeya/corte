---
"corte-video": patch
---

Movie renders and WAV exports use native convolution for reverb when available. Both mixers skip silent input blocks while preserving the sound ringing from earlier blocks.
