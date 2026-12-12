---
"corte-video": patch
---

Speed up 3D renders by reusing checked scene data and moving the surfaces that changed in Rust. The GPU also limits simultaneous frames by the space their textures take, so large frames can reuse those textures.
