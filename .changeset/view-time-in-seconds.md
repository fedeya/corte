---
"corte-video": patch
---

**Breaking change:** a view's time is in seconds, and a length of time is written in words. A frame is no longer a unit of time, so a motion lasts as long at 24 frames a second as at 60, and a number beside a moment is never taken for frames or milliseconds.

- `Video.Now` is `{ age, remaining, fps, at }`: seconds since the stretch began and until it ends. `now.frame` and `now.durationInFrames` are gone. `Video.frame(now)` gives the frame number for what is a frame's own, a counter or grain; `Video.posterize(now, { frames: 2 })` holds a pose on twos.
- `Video.since(now, mark)` gives seconds, not frames.
- A window is said with moments of the film and lengths in words, in `Video.during`, `Video.at`, the new `Video.within` and `Animation.progress`: `{ start, end }`, `{ start, length: "0.4 seconds" }`, `{ end, length }` or `{ last: "2 seconds" }`. `from`, `until` and `durationInFrames` are gone, and `Video.at` takes `age` in seconds where it took `frame`. A range, such as a line the timeline returned, passes whole: `Video.during(h, line, draw)`. A window that ends on a moment now closes on the frame that moment falls in, so two windows that meet at a mark never draw on the same frame. One that leaves its end out stays open for as long as its shot is drawn: what was on at a shot's last frame is still on while a transition fades the shot out, where it used to vanish. A window with no length, a `length` or `last` of zero or less or an end at or before its start, is open nowhere.
- `Animation.progress` and `Animation.interpolate` take the view's `now` for the film's time, `Animation.progress(now, { start: hit, length: "0.4 seconds" }, { easing: Easing.backOut })` and `Animation.interpolate(now, [["0 seconds", 1], [drop, 1.2]])`, or a number for anything else, `Animation.progress(level, { from: -60, to: 0 }, { easing })`. The easing moved to an option after the span or the track.
- `Animation.spring` is removed, and `Easing.spring({ overshoot })` is new. What runs past its end and comes back is an easing over a window, whose length says how long it takes: `Animation.progress(now, { start: hit, length: "0.8 seconds" }, { easing: Easing.spring({ overshoot: 0.2 }) })` goes a fifth past its end, swings back and is at rest when the window closes. Where a spring was given `damping`, say how far past it went instead; `Easing.backOut` still goes a tenth past and comes back once.
- `Moment.progress` and `Moment.Motion` are removed: `Animation.progress(now, { start: drop, end: land })`.
- `Moment.add`, `Moment.subtract`, `Moment.make` and `Moment.makeUnsafe` take a `Moment.Span`, `"0.3 seconds"` or a `Duration`, and refuse a bare number, which was read as milliseconds. `Moment.Range` is the Schema of a `{ start, end }` a view takes in its props.
- `Video.makeNow` takes `{ age, length, fps }`.

To migrate a view, say the time each frame count meant: twelve frames at 30 a second are `"0.4 seconds"`, and `now.frame * 2` degrees are `now.age * 60`.
