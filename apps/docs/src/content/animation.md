---
title: Animation
summary: Every frame is a function. Easing, interpolation, springs and typewriter text.
order: 5
---

There is no timeline object to mutate and no playhead to keep in sync. A component receives its frame number and returns what that frame looks like, so frame 600 renders exactly as fast as frame 0, and two renders of one frame are identical.

## Progress and easing

`progress` turns a stretch of frames into progress from 0 to 1, linear unless you name an easing, as `Moment.progress` is. `Easing` has the curves: `linear`, `easeIn`, `easeOut`, `easeInOut`, `backIn`, `backOut` and `elasticOut`.

```ts
import { Animation } from "corte"

const slide = Animation.progress(frame, 30, 20, "easeOut")
const x = 120 + 600 * slide
```

## Interpolate

`interpolate` reads a value off `[frame, value]` points, holding the first and last values outside them. The last argument eases every stretch, linear unless given:

```ts
const y = Animation.interpolate(frame, [[0, 720], [24, 360], [90, 360], [110, -200]], "easeInOut")
```

A point can carry its own easing, `[frame, value, easing]`, for the way to it. Changing how one move lands is one word:

```ts
const lift = Animation.interpolate(frame, [[84, 0], [87, -0.08, "easeOut"], [108, 1, "backOut"]])
```

Two points on one frame are a step, `[[30, 0], [30, 1]]`: from that frame on, the second holds. A point before the one ahead of it throws and names the two. The first point takes no easing, since nothing comes before it.

A track that comes as data, from a file or a model's answer, is decoded with `Animation.Track` first. It checks each number is finite, each easing a name, and the frames in order, and gives the points `interpolate` takes:

```ts
const track = Schema.decodeUnknownSync(Animation.Track)(JSON.parse(text))
const y = Animation.interpolate(frame, track)
```

## Springs

`spring` is a damped spring in physical units: the same stiffness and damping feel the same at 24, 30 or 60 fps. Lower damping overshoots more.

```ts
const scale = Animation.spring({ frame, fps: 30, delay: 12, damping: 9 })
```

Hand the result to the view as it is. A spring starts at 0 and an overshooting easing passes 1; corte clamps opacities to [0, 1] and sizes to 0 and up when it checks the frame, and a scale may be 0 or even negative, which mirrors.

## Typing

A row of items that start one after another is plain arithmetic, `20 + index * 4`. Typing is not, because a character can be more than one code point:

```ts
const label = Animation.typewriter("HELLO, WORLD.", frame, { start: 12, perFrame: 0.5 })
```

## Randomness

Frames are drawn in any order, several at once, so a random number can't be "the next one": it's a function of what it's for. `Animation.random(seed, ...keys)` gives a number in [0, 1) that is the same for the same seed and keys, on every render and every machine:

```ts
const stars = Array.from({ length: 40 }, (_, index) => ({
  x: Animation.random(7, index, 0) * 1920,
  y: Animation.random(7, index, 1) * 600,
  size: 1 + 3 * Animation.random(7, index, 2),
}))
// A flicker that changes every frame, and is the same frame after frame.
const flicker = 0.8 + 0.2 * Animation.random(7, frame)
```

`Animation.noise(t, seed)` is random too, but smooth: a value in [-1, 1) that passes through a random value at every whole `t` and eases between them. A camera that drifts like a hand-held one moves by noise; add a faster, smaller one for a shake:

```ts
const drift = { x: 12 * Animation.noise(frame / 40, 1), y: 8 * Animation.noise(frame / 40, 2) }
const shake = 6 * Animation.noise(frame / 2, 3) * Math.max(0, 1 - (frame - hit) / 20)
```
