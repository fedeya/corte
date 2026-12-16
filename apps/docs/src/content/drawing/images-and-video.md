---
title: Images, video and footage
summary: Draw image files and frames of a video, and play a recording's picture and sound in step with Footage.
order: 6
---

Logos, photos and recordings draw like any other node. Footage plays a recording's picture and sound together.

## Images

```ts
import { Effect } from "effect"
import { Assets, Film, Video } from "corte-video"

const Logo = Assets.image("Logo", new URL("./logo.svg", import.meta.url))

const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.image
      .source(Logo)
      .geometry({ align: "center", width: 400, height: 400 })
      .style({ fit: "contain" }),
})

export default Film.entry(
  Film.make({
    video: { width: 1920, height: 1080, fps: 30 },
    timeline: () => Film.shot(Title, Effect.void, { length: "2 seconds" }),
  }),
)
```

Declare each file once with `Assets.image`, under its own name. The film loads it on first use.

- `fit` places the picture in its box: `contain` (whole and centered, the default), `cover` (cropped to fill) or `fill` (stretched).
- `sampling: "pixelated"` scales pixel art up as hard squares.
- `Assets.info(Logo)`, in the timeline, gives its `width` and `height`.

A reusable view takes the file as a prop, so each shot can pick its own. `Assets.VideoFile` does the same for video.

```ts
import { Assets, Video } from "corte-video"
import { Schema } from "effect"

export const Portrait = Video.view({
  name: "Portrait",
  props: Schema.Struct({ photo: Assets.ImageFile }),
  view: (h) => h.image.source(h.props.photo).geometry({ width: 240 }),
})
```

### SVG

An SVG is drawn as vectors, sharp at any size, without its scripts or animations. Its text uses the film's faces unless you list its own: `Assets.image("Logo", url, { fonts: [GoogleFonts.Arimo({ name: "Arial" })] })`. The first is its default, and it can name any by family or alias. `corte check` warns of a face it lacks.

## Video

```ts
import { Assets, Video } from "corte-video"

export const Crowd = Assets.video("Crowd", new URL("./crowd.mp4", import.meta.url))

export const Background = Video.view({
  name: "Background",
  reads: { time: Video.Time },
  view: (h) =>
    h.video
      .source(Crowd)
      .time(h.reads.time.age)
      .geometry({ width: "fill", height: "fill" })
      .style({ fit: "cover" }),
})
```

`Assets.video` declares the file, opened on first use. `.time(seconds)` picks the recording's frame, and past the end the last frame holds. Seeking is cheap: an hour in is as quick as the start. Alpha survives in ProRes 4444, PNG or QuickTime Animation `.mov` and VP9 `.webm`. This draws no sound: for that, use footage.

## Footage: picture and sound together

`Footage.play` places a piece of a recording on the timeline, sound included, and returns a `Footage.Clip`. Pass it to the view as a prop and draw it with `h.video.clip`. Trim and speed live in the clip, so picture and sound can't drift.

```ts
import { Effect, Schema } from "effect"
import { Assets, Film, Footage, Video } from "corte-video"

const Demo = Assets.video("Demo", new URL("./demo.mp4", import.meta.url))

const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip, title: Schema.String }),
  reads: { time: Video.Time },
  view: (h) => {
    const { clip, title } = h.props
    return h.group(
      h.video.clip(clip, h.reads.time).geometry({ width: "fill", height: "fill" }),
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ padding: 80, align: { x: "start", y: "end" } })
        .children(h.label.style({ fontSize: 64, fill: "#FFFFFF" }).children(title)),
    )
  },
})

export const timeline = Effect.gen(function* () {
  yield* Film.shot(
    Screen,
    Effect.gen(function* () {
      const clip = yield* Footage.play(Demo, { from: "2 seconds", to: "5 seconds" })
      yield* Film.until(clip.end)
      return { clip, title: "Sign in" }
    }),
  )
  yield* Film.shot(
    Screen,
    Effect.gen(function* () {
      // Two seconds of the film, four of the recording.
      const clip = yield* Footage.play(Demo, { from: "12 seconds", length: "2 seconds", rate: 2 })
      yield* Film.until(clip.end)
      return { clip, title: "Export" }
    }),
    { key: "export" },
  )
})
```

- `from` and `to` trim it. `length` replaces `to` with how long it plays in the film.
- `rate`, from 0.1 to 10, changes speed, and pitch with it, as tape does. `gain: 0` mutes it.
- `gain`, `role` and `filters` work as in `Sound.play`.
- `clip.at("15.2 seconds")` is the film moment where the recording's 15.2 s plays: `yield* Film.until(clip.at("15.2 seconds"))` times a callout to it, even after a new trim.
- `clip.stop` cuts the sound but not the picture: end the shot there with `yield* clip.ended`.

After `.clip(...)`, `.time(...)` and `.source(...)` don't compile.

## Checking it

`corte check` warns of a clip with sound that no frame draws (`footage_unseen`), and of a picture playing on after its sound stopped (`footage_silent`). Each `Footage.play` is checked on its own, before master effects.
