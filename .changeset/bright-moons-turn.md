---
"corte-video": patch
---

**Breaking change.** Import `Foley`, `Futz`, `Look` and `Typography` only from `corte-video/kit`. Replace root and individual catalog imports with named imports like `import { Look, Typography } from "corte-video/kit"`. The recipe calls stay the same.

Move matching letters between laid-out titles with `Typography.Rearrange`, or turn text into a filled shape and back with `Typography.ParticleMorph`.
