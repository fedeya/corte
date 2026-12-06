---
title: Getting started
summary: Install corte, write a film, preview it live and render your first MP4.
order: 1
---

corte turns a TypeScript file into a video. You draw each frame with Effect UI views, and you edit the film as an Effect program: shots one after another, sounds and voices placed in time. Every frame is a pure function of its moment, so any frame can be rendered on its own, in any order.

## Install

corte runs on Bun and encodes with FFmpeg.

```sh
bun add corte@npm:corte-video effect @effect/platform-bun
brew install ffmpeg   # or apt install ffmpeg, or winget install Gyan.FFmpeg
```

corte is on npm as `corte-video` for now; `corte@npm:` installs it under the name `corte`, which is what your films import and what the command is called.

`effect` and `@effect/platform-bun` are peer dependencies: your films import them, and corte uses the same copy. FFmpeg needs libx264 for MP4, and libvpx for WebM.

corte runs on macOS, on Linux with glibc 2.30 or later and on Windows, on x64 and ARM64: its 3D renderer and its Skia rasterizer come built for each, and your package manager installs the ones for your machine. 3D draws with Metal on macOS, Vulkan on Linux, and Direct3D 12 or Vulkan on Windows; a Linux server without a GPU draws it with Mesa's software driver (`apt install mesa-vulkan-drivers`). `corte doctor` says what your machine has.

## A first film

Save this as `Title.ts`:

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
      h.label
        .geometry({ x: 640, y: 384 })
        .style({ fontSize: 72, fill: "#FFFAED", anchor: "middle" })
        .children("HELLO, WORLD."),
    )
  },
})

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Title, Effect.void, { length: "3 seconds" }),
  }),
)
```

Three pieces:

- `Video.view` defines a view. It reads the current frame from `Video.Time` and returns the shapes to draw.
- `Film.composition` makes a film from a timeline. This one has a single shot, three seconds of `Title`.
- `Composition.entry` marks the module's default export as the film the `corte` command runs. It also checks, at compile time, that the film doesn't need a service nobody provides.

The film declares no `assets`, the fonts, images, videos and sounds it uses, so its text is set in Inter, which corte downloads once into its cache. corte never reads system fonts, so a render looks the same on every machine.

The spring overshoots 1 before it settles, and that's fine: corte clamps values like a negative radius or an opacity of 1.04 when it checks the frame.

## Preview it

```sh
corte preview Title.ts
```

This opens a page with the picture, a scrubber, the shots and the sound. It uses the same rasterizer as the export, and redraws when you save the file or anything it imports.

## Render it

```sh
corte render Title.ts --output title.mp4
corte frame Title.ts --at 45 --output frame.png
corte strip Title.ts --frames 0,15,30,60 --output sheet.png
```

- `render` writes MP4, MOV, WebM or GIF, picked by the output's extension.
- `frame` renders one frame, without rendering the ones before it. `--at` takes a frame (`45`), seconds (`1.5s`) or a timecode (`00:00:01:15`).
- `strip` lays several frames out as one contact sheet.

:::Callout{tone="tip"}
Run `strip` after every change. A sheet of eight frames shows timing problems faster than watching a full render.
:::

## With a coding agent

```sh
corte install skill
```

It asks which skills to install, whether in this project or in your home folder for every project, and for which agents, with the ones it finds on your machine already chosen. Each skill is copied once into `.agents/skills`, which most agents read, and linked from the folder of each agent that reads another one, such as `.claude/skills` for Claude Code. Flags say the same without asking: `corte install skill -a claude-code -a codex --global -y`. There are two skills:

- `corte` knows the library. It starts a film from a template, builds each shot, checks its own frames with `strip` and `check`, measures the mix, and renders.
- `corte-director` is experimental. It takes an idea to a film: it pitches ideas, writes a script, picks a look with you from style frames, and hands the build to `corte`. It stops to ask you to pick an idea, a look, the animatic, and to listen to the result.

Then ask your agent for a video, for example "use the corte skill to make a 30-second sketch about our launch", or "use corte-director to pitch me three films about our launch".

## Where next

- [Films](/docs/compositions): views, the moment, the timeline, shots, transitions and the beat.
- [Drawing](/docs/drawing): shapes, fills, effects, layers, images and video.
- [Pixels and 3D](/docs/pixels-and-3d): pixels from code, shaders and 3D worlds.
- [Text and layout](/docs/text-and-layout): fonts, wrapping, badges and stacks.
- [Animation](/docs/animation): easing, interpolation, springs and randomness.
- [Audio and captions](/docs/audio-and-captions): sounds, voices, mixing and subtitles.
- [Rendering](/docs/rendering): the CLI, formats, backends and rendering from your own program.
