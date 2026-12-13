---
"corte-video": patch
---

Use `Sound.Playing` for a sound another shot can stop, with or without named points. `Sound.play` still infers each sound's points, and a helper that needs a specific one can take `Sound.Playing<"drop">`.
