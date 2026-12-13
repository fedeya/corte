---
"corte-video": patch
---

Use `"1 frame"` or `"2 frames"` for a shot, transition, footage length, caption linger, still offset or animation that should keep its frame count. The view counts its local frames. The edit counts the film's frames. A standalone timeline that counts frames needs `Film.layout(timeline, { fps: 24 })`.

Breaking change. Replace bare millisecond numbers with `"250 millis"` or `Duration.millis(250)`. Pass a `Duration` for object, tuple or nanosecond inputs. Source trims and audio use time. When inspecting a recorded transition, `over` can also be `{ frames: number }`.
