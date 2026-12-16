---
title: Sounds
summary: Play and loop sounds in the timeline, time the picture to them, and get them from Foley's effects, your own synthesis or a file.
order: 1
---

A sound plays from wherever the timeline is: a whoosh on a cut, a score under the film, a track whose drop the picture cuts on.

## Playing a sound

```ts
import { Effect } from "effect"
import { Film, Sound, Video } from "corte-video"
import { Foley } from "corte-video/kit"

const pad = Sound.synth("pad", {
  length: "2.5 seconds",
  role: "music",
  render: (age) => 0.1 * Math.sin((Math.PI * age) / 2.5) ** 2 * Math.sin(2 * Math.PI * 220 * age),
})

const Logo = Video.view({
  name: "Logo",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 96, fill: "#FFFFFF" })
      .children("corte"),
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        yield* Sound.loop(pad, { gain: 0.6 }) // under the whole film
        yield* Film.shot(
          Logo,
          Effect.gen(function* () {
            yield* Effect.sleep("1 second")
            yield* Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" }) // its peak lands now
            yield* Sound.play(Foley.impact(), { gain: 0.8 })
            yield* Effect.sleep("2 seconds")
          }),
        )
      }),
  }),
)
```

`Sound.play` starts a sound at the current moment and goes on at once, so the sound overlaps what follows, past its shot's end if it gets there. `Sound.loop` repeats it until the Scope it started in closes: inside a shot, until the cut; outside every shot, until the film ends. Both take:

| Option | What it does |
|---|---|
| `sync` | Which point of the sound lands on the current moment: its start (the default), `"end"`, or a point it names, such as a whoosh's `"peak"` |
| `offset` | Shifts it; negative for a sound that leads into a cut |
| `from`, `to` | Play only a section of the source, as `Footage.play` does |
| `length` | Use instead of `to` to keep its duration in the film steady when `rate` changes |
| `rate` | Faster or slower, its pitch following, as a tape's: 2 is twice as fast and an octave up |
| `role` | Sends it out as another role than its own: a chime that is music in this scene |
| `gain`, `pan`, `fadeIn`, `fadeOut`, `filters`, `through` | Where it sits in the mix: see [Placing a sound in the mix](/docs/sound/mix#placing-a-sound-in-the-mix) |

`from` and `to` count in the source: at `rate: 2`, `{ from: "2 seconds", to: "6 seconds" }` plays for two seconds. The section is what `"start"` and `"end"` mean for `sync` and envelopes.

## Timing the picture to a sound

`Sound.play` returns where it placed the sound: its `start` and `end`, `at(point)` for a point it names, and `stop`. `yield* Film.until(track.at("drop"))` cuts on the drop, as under [Sound files](#sound-files). If something else may stop the sound, wait with `ended` instead, which returns where it really ended.

`yield* track.onsets({ hz })` lists where the sound's own hits fall, to cut on them; `hz: { from: 30, to: 150 }` finds a kick's.

## Sound effects

`Foley` synthesizes effects and `Futz` puts them through a device or into a space. Both are editable recipes in `corte-video/kit`. The [station ID](https://github.com/fedeya/corte/blob/main/examples/kit/Station.ts) plays a chime through a radio and holds the picture until the chime ends.

| Kind | Effects |
|---|---|
| Air | `whoosh`, `riser` |
| Hits | `impact`, `chop`, `clack` |
| Clicks | `click`, `pop`, `snip` |
| Metal | `kaching`, `shing` |
| Tones | `chime`, `sweep` |
| Electric | `zap`, `powerDown` |

Each is a `Sound.make`. To change one, copy its [recipe](https://github.com/fedeya/corte/blob/main/packages/kit/src/foley.ts) and import `Sound` from `corte-video`.

## Making sounds

`Sound.synth` defines a sound one sample at a time: `render(age, noise)` returns the sample at `age` seconds. `Sound.make` defines a family that differs by its arguments, such as a tick at each pitch; the same arguments always give the same sound.

```ts
import { Schema } from "effect"
import { Sound } from "corte-video"

/** A thud whose hit point, 15 ms in, is what lines up with an impact on screen. */
export const thud = Sound.synth("thud", {
  length: "0.5 seconds",
  points: { hit: "15 millis" },
  render: (age, noise) =>
    age < 0.015 ? 0 : (Math.sin(2 * Math.PI * 70 * age) + 0.3 * noise()) * Math.exp(-(age - 0.015) * 11),
})

/** A tick at any pitch. */
export const tick = Sound.make("tick", { args: { hertz: Schema.Finite } }, ({ hertz }) => ({
  length: "0.08 seconds",
  render: (age) => Math.sin(2 * Math.PI * hertz * age) * Math.exp(-age * 60),
}))
```

`points` names moments that `sync`, `at` and envelopes use by name, so they stay right when you revise the sound.

For a score, or an instrument that keeps state between samples, `Sound.generate` fills one or two zeroed channels with values from -1 to 1, once, the first time the mix or a picture reads them.

```ts
import { Sound } from "corte-video"

export const score = Sound.generate("score", {
  length: "5 seconds",
  role: "music",
  channels: 2,
  render: ([left, right], rate) => {
    for (let i = 0; i < left.length; i++) {
      const t = i / rate
      left[i] = 0.2 * Math.sin(2 * Math.PI * 220 * t) * Math.exp(-t)
      right[i] = 0.2 * Math.sin(2 * Math.PI * 330 * t) * Math.exp(-t)
    }
  },
})
```

Keep the work of making the score inside `render`, and keep it deterministic. A `Sound.make` family can return these options too. `Sound.fromSamples(name, { sampleRate, channels })` wraps samples you already computed. Samples run at 48 kHz unless you set a rate, and a length rounds to the nearest sample.

:::Callout{tone="warning"}
corte finds a sound by its name: make each one once, as a value, not inside a loop.
:::

## Sound files

`Assets.sound(name, file, { role, points })` declares anything FFmpeg reads. Pass it straight to `Sound.play` or `Sound.loop`; the film decodes it when the timeline first needs its length.

```ts
import { Effect } from "effect"
import { Assets, Film, Sound, Video } from "corte-video"

const Track = Assets.sound("Track", new URL("./track.mp3", import.meta.url), {
  role: "music",
  points: { drop: "12.4 seconds" },
})

const Intro = Video.view({
  name: "Intro",
  view: (h) => h.group.style({ fill: "#141222" }),
})
const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 96, fill: "#FFFFFF" })
      .children("DROP"),
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        const track = yield* Sound.play(Track, { gain: 0.5 })
        yield* Film.shot(Intro, Film.until(track.at("drop"))) // cut on the drop
        yield* Film.shot(Title, Effect.sleep("4 seconds"))
      }),
  }),
)
```

For a video's own sound, use `Footage.play`, which keeps picture and sound together: see [Images and video](/docs/drawing/images-and-video).
