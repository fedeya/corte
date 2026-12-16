---
title: A picture that follows the sound
summary: Make a view read what the film plays, its level, spectrum, waveform and hits, for visualizers, swelling shapes and mouths that move with a voice.
order: 4
---

The picture can read the sound the film plays: a visualizer, a ring that swells with the bass, a mouth that opens with a voice.

## Listening and reading

```ts
import { Effect, Option, Schema } from "effect"
import { Cut, Film, Mix, Sound, Video } from "corte-video"

const Drums = Mix.group("Drums", { role: "music" })
const kick = Sound.synth("kick", {
  length: "0.3 seconds",
  role: "music",
  render: (age) =>
    0.9 * Math.sin(2 * Math.PI * (50 * age + (4 * (1 - Math.exp(-age * 30))))) * Math.exp(-age * 14),
})
const hat = Sound.synth("hat", {
  length: "0.05 seconds",
  role: "music",
  render: (age, noise) => 0.3 * noise() * Math.exp(-age * 80),
})

const Pulse = Video.view({
  name: "Pulse",
  props: Schema.Struct({ bass: Mix.Listening, music: Mix.Listening }),
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const { bass, music } = h.props
    const now = h.reads.time
    // How loud the lows are in this frame, from 0 at their quiet to 1 at their loud, as a radius.
    const swell = Option.getOrElse(Cut.level(h.reads.cut, bass, now.at, { relative: true }), () => 0)
    const r = 80 + 160 * swell
    // White for a tenth of a second from each kick.
    const flash = Option.exists(Cut.onset(h.reads.cut, bass, now.at), (on) =>
      Video.within(now, { start: on.from, length: "0.1 seconds" }),
    )
    // The music's spectrum in 16 bars, low first, each from 0 to 1.
    const bands = Option.getOrElse(
      Cut.spectrum(h.reads.cut, music, now.at, { bands: 16, relative: true }),
      () => [],
    )
    return h.group
      .overlap({ align: "center" })
      .geometry({ width: "fill", height: "fill" })
      .style({ fill: "#111111" })
      .children(
        h.ellipse
          .geometry({ width: 2 * r, height: 2 * r })
          .style(flash ? { fill: "#FFFFFF" } : { stroke: { width: 8, paint: "#FFFFFF" } }),
        h.group
          .row({ gap: 6, align: "end" })
          .geometry({ height: 200, align: { x: "center", y: "end" } })
          .children(
            ...bands.map((band) =>
              h.rect
                .geometry({ width: 20, height: 2 + 198 * band })
                .style({ fill: "#99EEFF" }),
            ),
          ),
      )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Film.shot(
        Pulse,
        Effect.gen(function* () {
          const bass = yield* Mix.listen(Drums, { hz: { from: 30, to: 150 } }) // the low end of the drums
          const music = yield* Mix.listen("music")
          for (let beat = 0; beat < 8; beat++) {
            if (beat % 2 === 0) yield* Sound.play(kick, { through: Drums })
            yield* Effect.sleep("0.25 seconds")
            yield* Sound.play(hat, { through: Drums })
            yield* Effect.sleep("0.25 seconds")
          }
          return { bass, music }
        }),
      ),
  }),
)
```

In the timeline, `Mix.listen` says what to listen to, even before any sound starts. The shot returns the `Mix.Listening` it gives in its props, and the view reads it from the cut at the moment.

## What to listen to

`Mix.listen` takes what `Mix.fade` takes, or a placement:

- `"master"`: the whole soundtrack, after the master's changes and limiter, before a render's loudness.
- A role, such as `"music"`: every sound of that role.
- A group, such as `Drums`: what goes through it, so a bass line elsewhere in the music leaves it alone.
- A voice class, such as `Narrator`: every line it says.
- What `Sound.play`, `Sound.loop` or `Footage.play` returned: just that sound or clip.

All but the master play as if alone, with their own processing and their role's changes, so the music alone shows its dip under a line without the line. `hz` hears only a range: a kick is `{ from: 30, to: 150 }`. Inside a [nest](/docs/films/nests), listen to its groups and voices from within it; the film around it hears the nest only through its clip, roles or master.

## What a view reads

Each reader returns an `Option`, none for a listening the cut doesn't have:

| Reader | Returns |
|---|---|
| `Cut.level(cut, listening, at, { relative })` | How loud it is in the moment's frame, in dBFS, or from 0 to 1 with `relative: true` |
| `Cut.spectrum(cut, listening, at, { bands, relative })` | 1 to 64 bands spaced evenly in pitch, low first, in dBFS, or from 0 to 1 with `relative` |
| `Cut.waveform(cut, listening, at, { over, points })` | The stretch of length `over` that ends with the moment's frame, in `points` slices of `{ min, max }` from -1 to 1, oldest first |
| `Cut.onset(cut, listening, at)` | The last hit and the next, `{ from, to }`, as `Cut.beat` reads a beat; no `to` after the last |

`relative` reads 0 at the sound's quiet and 1 at its loud, its 10th and 90th percentile, so the picture doesn't change when you turn the mix up or down. In dBFS, a full-scale sine reads 0 and silence -120. For a view that reads dBFS, [`corte listen`](/docs/sound/listening#what-the-film-listens-to) prints each listening's quiet and loud, to pick an `Animation.interpolate` range from.

The film analyses only what it listens to, once, when it's prepared, and a frame drawn alone reads the same numbers as the render.
