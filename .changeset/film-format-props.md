---
"corte-video": patch
---

Derive a film's width, height and frame rate from the same decoded props as the timeline. A fixed `video` still works. One entry can render several formats with `--input`.

Breaking change. Replace `film.video` with `yield* Film.format(film, props)` before preparation. Pass decoded props to `Film.format` and `Film.prepare` unless the input accepts `{}`. After preparation, `prepared.video` still includes the duration.
