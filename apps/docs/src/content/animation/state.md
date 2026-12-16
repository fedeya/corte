---
title: State that carries from step to step
summary: Step a rope, a flock or a chain of springs at a fixed rate in the timeline, and read it from any frame in any order.
order: 4
---

Some motion has to remember how it got where it is: a rope, a flock, a chain of springs. It can't be worked out from the time alone. `Animation.simulate` steps such a state at a fixed rate, in the timeline, and records the numbers each step writes. A view reads them at its moment with `Animation.sample`, so any frame still renders on its own, in any order, on any thread.

## A simulation

```ts
import { Animation, Film, Video } from "corte-video"
import { Effect } from "effect"

// Ten beads on a string, pinned at the left and dropped from straight out.
const beads = 10
const rope = Animation.simulate({
  rate: 240,
  length: "5 seconds",
  values: beads * 2,
  start: () => Effect.sync(() => {
    const now = Float64Array.from({ length: beads * 2 }, (_, i) => (i % 2 === 0 ? (i / 2) * 40 : 0))
    const before = Float64Array.from(now)
    return {
      write: (into) => into.set(now),
      advance: (seconds) => {
        // Verlet: each bead keeps its speed and falls; then each link is pulled back to 40 apart.
        for (let i = 2; i < now.length; i += 2) {
          const [x, y] = [now[i] ?? 0, now[i + 1] ?? 0]
          now[i] = 2 * x - (before[i] ?? 0)
          now[i + 1] = 2 * y - (before[i + 1] ?? 0) + 900 * seconds * seconds
          before[i] = x
          before[i + 1] = y
        }
        for (let pass = 0; pass < 20; pass++) {
          for (let i = 2; i < now.length; i += 2) {
            const dx = (now[i] ?? 0) - (now[i - 2] ?? 0)
            const dy = (now[i + 1] ?? 0) - (now[i - 1] ?? 0)
            const pull = (Math.hypot(dx, dy) - 40) / Math.hypot(dx, dy) / (i === 2 ? 1 : 2)
            now[i] = (now[i] ?? 0) - dx * pull
            now[i + 1] = (now[i + 1] ?? 0) - dy * pull
            if (i > 2) {
              now[i - 2] = (now[i - 2] ?? 0) + dx * pull
              now[i - 1] = (now[i - 1] ?? 0) + dy * pull
            }
          }
        }
      },
    }
  }),
})

const Rope = (swing: Animation.Simulation) =>
  Video.view({
    name: "Rope",
    reads: { time: Video.Time },
    view: (h) => {
      const at = Animation.sample(swing, h.reads.time)
      return h.group.style({ fill: "#F4EFE6" }).children(
        ...Array.from({ length: beads }, (_, i) =>
          h.ellipse
            .geometry({ at: { x: 600 + (at[i * 2] ?? 0), y: 200 + (at[i * 2 + 1] ?? 0) }, width: 16, height: 16 })
            .style({ fill: "#202020" }),
        ),
      )
    },
  })

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        const swing = yield* rope
        yield* Film.shot(Rope(swing), { length: "5 seconds" })
      }),
  }),
)
```

A simulation has three parts:

- `rate` steps a second, `length` how long it runs and `values` how many numbers each step records.
- `start` makes a fresh state. It's given the moment the simulation starts at: where the timeline is when it runs it, as for a sound played there. To start it later, wait in the timeline first.
- The state's `advance(seconds)` moves it one step, and `write(into)` copies its numbers into the record.

Yielding the simulation in the timeline runs it and returns the record. Pass it to the view that draws it. `Animation.sample(simulation, now)` reads the two steps either side of the moment, in a straight line between them. Frame 500 reads the same drawn alone, after frame 900 or on another thread. A moment between frames, under a shutter or in slow motion, reads between steps.

## Writing a stepper

- Keep the state the stepper's own. Make it fresh in `start`, and never share it with another simulation.
- Take anything random from `Animation.random(seed, ...)`, so every run is the same. See [Randomness](/docs/animation/randomness).
- Write numbers that read right on a straight line between steps. An angle should keep turning past 360 rather than wrap round to 0.
- A step that writes a number that isn't finite fails the simulation with `Animation.SimulationError`, which names the step.

Bodies that fall, hit and stack are already simulated by [Physics](/docs/3d/physics). For state stepped on the GPU, see [Computing on the GPU](/docs/3d/gpu).

## Limits

The record costs `values` 32-bit numbers a step. A minute at 240 steps a second with 20 values is 1.1 MB.
