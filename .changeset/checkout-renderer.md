---
"corte-video": patch
---

Running `bun run corte new` in a checkout now packs the local renderer with the local library. Build both first with `bun run build:native` and `bun run build`.

Pin `effect` and `@effect/platform-bun` to 4.2.0 in existing projects. Effect UI changed how a view reads shared state in 4.2.1, which breaks layout in `Video.room` and drawings used as shader inputs. New projects install the versions corte was built with.
