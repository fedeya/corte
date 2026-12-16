---
title: Keeping time with the beat
summary: Wait on bars and beats in the timeline, change the tempo, and make a view pulse on the beat.
order: 5
---

Give a film a tempo and its edit can follow the music: shots cut on the bar, sounds land on the beat, and views pulse with it. Change the tempo and everything moves with it.

## Waiting on the grid

Provide a tempo with `Tempo.layer({ bpm })`, and the timeline can wait on its grid:

```ts
import { Effect, Stream } from "effect"
import { Film, Sound, Tempo, Video } from "corte-video"
import { Foley } from "corte-video/kit"

const Floor = Video.view({
  name: "Floor",
  view: (h) => h.group.style({ fill: "#141222" }),
})

// Sixteen beats, at whatever the tempo is when each comes, then hold to the next beat.
const groove = Tempo.lines("beat", { orNow: true }).pipe(
  Stream.take(16),
  Stream.runForEach((line) => Sound.play(line.beat === 0 ? Foley.impact() : Foley.click())),
  Effect.andThen(Tempo.next("beat")),
)

// Three seconds in, the tempo goes up: the clicks that follow come faster.
const faster = Effect.andThen(Effect.sleep("3 seconds"), Tempo.set({ bpm: 140 }))

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () => Film.shot(Floor, Effect.all([groove, faster], { concurrency: 2 })),
}).pipe(Film.provide(Tempo.layer({ bpm: 96 })), Film.entry)
```

- `Tempo.next("bar")` waits for the next bar line.
- `Tempo.lines("beat")` is a `Stream` of every beat line as the timeline reaches it.
- `Tempo.beats(n)` and `Tempo.bars(n)` are lengths, for a shot's `length` or a sleep.
- `Tempo.set({ bpm: 140 })` changes the tempo from that moment on.

To play something on every beat, use `Tempo.lines`, not a sleep of one beat in a loop. The loop drifts when the tempo changes; the grid doesn't.

## A view on the beat

A view keeps time with the beat by reading the cut. `Cut.beat(cut, moment)` says which beat and bar the moment is on, and its `phase`, how far through the beat:

```ts
import { Option } from "effect"
import { Cut, Video } from "corte-video"

export const Pulse = Video.view({
  name: "Pulse",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const swell = Option.match(Cut.beat(h.reads.cut, h.reads.time.at), {
      onNone: () => 0,
      onSome: ({ beat, phase }) => (beat === 0 ? 1 : 0.5) * (1 - phase) ** 4,
    })
    return h.ellipse
      .geometry({ align: "center", width: 240 + 80 * swell, height: 240 + 80 * swell })
      .style({ fill: "#5B3DD5" })
  },
})
```

Nothing in the view knows the tempo, so every pulse follows a change to it. `Cut.beat` gives nothing in a film without a tempo. A beat's phase is 0 on the frame its line is heard in, so a pulse peaks on that frame.
