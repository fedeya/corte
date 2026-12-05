---
title: Getting started
summary: Install corte, write a composition, preview it live and render your first MP4.
order: 1
---

corte turns TypeScript into video. A video is a composition: a spec (size, frame rate, length), the fonts, images and clips it uses, and a way to draw the picture at any frame. You draw it with Effect UI components, and every frame is a pure function of its frame number.

## Install

corte runs on Bun, which loads your compositions as TypeScript, and encodes through FFmpeg.

```sh
bun add corte effect @effect/platform-bun
brew install ffmpeg   # or apt install ffmpeg: it needs libx264, and libvpx for WebM
```

`bun add corte` brings the library, the `corte` command and the Skia backend, whose native part installs only on machines it was built for. `effect` and `@effect/platform-bun` are corte's peers: your compositions import them, and corte uses the same copy.

## A first composition

A composition module exports a `Composition` as its default. `Video.view` defines a component, and `Film.composition` makes a film from its timeline: here, one shot of it, three seconds long. The component reads the frame it is at from `Video.Time`:

```ts
import { Effect } from "effect"
import { Animation, Composition, Film, Video } from "corte"

const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame, fps } = h.reads.time
    const pop = Animation.spring({ frame, fps, damping: 10 })
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width: 1280, height: 720 }).style({ fill: "#141222" }),
      h.ellipse.geometry({ cx: 640, cy: 360, rx: 220 * pop, ry: 220 * pop }).style({ fill: "#5B3DD5" }),
      h.label.geometry({ x: 640, y: 384 }).style({ fontSize: 72, fill: "#FFFAED", anchor: "middle" }).children("HELLO, WORLD."),
    )
  },
})

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    assets: {},
    timeline: () => Film.shot(Title, Effect.void, { length: "3 seconds" }),
  }),
)
```

The timeline is where the film grows: another `Film.shot` after this one, a sound with `Sound.play`, a line with a voice, each placed in film time. `Composition.entry` marks the film's entry, and checks that it needs nothing besides what `corte` provides, so a service it needs and nobody provides is a type error here, not a failure when it renders.

`assets` lists what a composition draws with: fonts, images and videos, each a value with a name you choose. This one declares none, so its text is set in Google's Inter, which corte downloads once into its cache. corte never reads system fonts, so a render looks the same on every machine; to pick a face, declare it, `fonts: [GoogleFonts.Inter({ weight: 600 })]`.

Values that animation pushes past their range are fine. The spring above starts at a scale of 0 and overshoots 1; an easing can take an opacity to 1.04. corte clamps them when it checks the frame.

## Preview it

```sh
corte preview Title.ts
```

`preview` opens a page with the picture, a scrubber, the scenes, and the audio. Frames come from the same rasterizer as the export, so what you see is what renders. Save the composition, or any module it imports, and the page redraws.

## Render it

```sh
corte render Title.ts --output title.mp4
corte frame Title.ts --at 45 --output frame.png
corte strip Title.ts --frames 0,15,30,60 --output sheet.png
```

`render` writes MP4, and MOV, WebM or GIF by the file's extension. `frame` renders one frame without playing the ones before it: every frame is a function, so seeking is free. A position is a frame, `--at 45`, or a moment, in seconds, `--at 1.5s`, or as a timecode, `--at 00:00:01:15`; a moment becomes the frame it falls in at the film's rate, and the answer names both: `frame 45 (00:00:01:15)`. `strip` lays chosen frames out as a contact sheet, which is the fastest way to review motion from a terminal, or for an agent to check its own work.

:::Callout{tone="tip"}
Keep `corte preview` open while you work, or run `strip` after every change. A sheet of eight frames tells you more about timing than a full render, in a fraction of the time.
:::

## With a coding agent

```sh
corte install skill
```

`install skill` puts corte's skill in your project, in `.agents/skills/corte` where most coding agents look, linked from `.claude/skills/corte` for Claude Code. Ask the agent for a video ("use the corte skill to make a 30-second sketch about our launch"), and it works like a small studio: writers pitch ideas that a judge checks against the rules of that kind of video, then it writes a timed script, designs the look and the sound, builds each shot, looks at its own frames with `strip`, and renders. It stops for you three times: to pick one of three films, to watch the animatic, and to listen to the result.

## Where next

- Compositions and films: views, the moment, films from a timeline, transitions, voices and typed errors.
- Drawing: shapes, fills, effects, images and video clips.
- Text and layout: lines, wrapping, boxes, badges and stacks.
- Animation: easing, interpolation, springs and typing.
- Audio and captions: voice, music, ducking and burned-in subtitles.
- Rendering: formats, backends, the preview server and rendering from your own Effect program.
