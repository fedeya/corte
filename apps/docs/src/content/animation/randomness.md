---
title: Randomness
summary: Scatter, flicker and shake things with random numbers that come out the same on every render.
order: 2
---

Frames render in any order, several at once, so there's no "next" random number. Instead, a random number in corte is a function of a seed and keys you choose: the same seed and keys always give the same number. Reach for it to scatter stars, vary copies, flicker a light or shake a camera.

## Random numbers

```ts
import { Animation, Video } from "corte-video"

const stars = Array.from({ length: 40 }, (_, index) => ({
  x: `${100 * Animation.random(7, index, 0)}%` as const,
  y: `${55 * Animation.random(7, index, 1)}%` as const,
  size: 1 + 3 * Animation.random(7, index, 2),
}))

export const Sky = Video.view({
  name: "Sky",
  reads: { time: Video.Time },
  view: (h) => {
    // Which frame this is: for what changes on every frame, never for a length of time.
    const frame = Video.frame(h.reads.time)
    return h.group.children(
      ...stars.map((star, index) =>
        h.ellipse
          .key(String(index))
          .geometry({ at: { x: star.x, y: star.y }, anchor: "center", width: 2 * star.size, height: 2 * star.size })
          // A flicker that changes every frame, and is the same every render.
          .style({ fill: "#FFFFFF", opacity: 0.6 + 0.4 * Animation.random(index, frame) }),
      ),
    )
  },
})
```

`Animation.random(seed, ...keys)` returns a number in [0, 1). The stars use the star's index and a key per property, so each star gets its own place and size, and they stay put from frame to frame.

The flicker uses `Video.frame(now)`, the number of the frame being drawn, counted from the shot's first. It's for what belongs to one frame, such as this flicker or a frame counter. A motion written with it would change speed with the frame rate: write motion in seconds.

## Smooth randomness

```ts
import { Animation, Video } from "corte-video"

export const Handheld = Video.view({
  name: "Handheld",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // A hit a second and a half in, and a shake that dies away in the 0.7 seconds after it.
    const dying: Video.Window = { start: "1.5 seconds", length: "0.7 seconds" }
    const shake = Video.within(now, dying) ? 6 * (1 - Animation.progress(now, dying)) : 0
    // The picture moves, and is a twentieth bigger than the frame, so its edges never show.
    return h.rect.geometry({ width: "fill", height: "fill" }).style({
      fill: "#22203A",
      translate: {
        x: 12 * Animation.noise(0.75 * now.age, 1) + shake * Animation.noise(15 * now.age, 3),
        y: 8 * Animation.noise(0.75 * now.age, 2) + shake * Animation.noise(15 * now.age, 4),
      },
      transform: { scale: 1.05 },
    })
  },
})
```

`Animation.noise(t, seed)` is a value in [-1, 1) that eases between random values at whole numbers of `t`. Multiply time to set how often it changes its mind: `Animation.noise(2 * now.age, seed)` does so twice a second. A hand-held camera drifts by slow noise. A shake adds faster noise that dies away, as above. Give each axis its own seed, or x and y move together.
