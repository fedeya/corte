---
title: Animation
summary: Every frame is a function. Easing, interpolation, springs, keyframes and typewriter text.
order: 5
---

There is no timeline object to mutate and no playhead to keep in sync. A component receives its frame number and returns what that frame looks like, so frame 600 renders exactly as fast as frame 0, and two renders of one frame are identical.

## Progress and easing

`progress` turns a stretch of frames into eased progress from 0 to 1. `Easing` has the curves: `linear`, `easeIn`, `easeOut`, `easeInOut`, `backIn`, `backOut` and `elasticOut`.

```ts
import { Animation } from "corte"

const slide = Animation.progress(frame, 30, 20, "easeOut")
const x = 120 + 600 * slide
```

## Interpolate

`interpolate` reads a value off `[frame, value]` points, holding the first and last values outside them:

```ts
const y = Animation.interpolate(frame, [[0, 720], [24, 360], [90, 360], [110, -200]], "easeInOut")
```

## Springs

`spring` is a damped spring in physical units: the same stiffness and damping feel the same at 24, 30 or 60 fps. Lower damping overshoots more.

```ts
const scale = Animation.spring({ frame, fps: 30, delay: 12, damping: 9 })
```

Hand the result to the view as it is. A spring starts at 0 and an overshooting easing passes 1; corte clamps opacities to [0, 1] and sizes to 0 and up when it checks the frame, and a scale may be 0 or even negative, which mirrors.

## Keyframes

`keyframes` checks a track once and returns a sampler. Each point's easing applies on the way to it. It fails with a `SchemaError` if the frames don't move forward; `keyframesUnsafe` is the variant for literal tracks declared at module level.

```ts
const dodge = Animation.keyframesUnsafe([
  { frame: 84, value: 0 },
  { frame: 108, value: 1, easing: "backOut" },
])
```

## Staggers and typing

```ts
const start = Animation.stagger(index, 4, 20)
const label = Animation.typewriter("HELLO, WORLD.", frame, { start: 12, perFrame: 0.5 })
```
