---
"corte-video": patch
---

Use `yield* Mix.stop(group)` to cut current playback and effects tails through a group. The next sound through it plays normally. Playback waits wake at the stop, including a voice waiting for its line.

`corte timeline` shows group stops and warns when a mute lifts abruptly while a placement could still be heard. The new `Film.Problem` case `MuteReleased` identifies the placement in its cut.
