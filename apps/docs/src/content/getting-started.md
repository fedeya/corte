---
title: Getting started
summary: Install corte, write a film, preview it live and render your first MP4.
order: 1
---

corte turns a TypeScript file into a video. You draw each frame with Effect UI views, and you edit the film as an Effect program: shots one after another, sounds and voices placed in time. Every frame is a pure function of its moment, so any frame can be rendered on its own, in any order. [Features](/features) shows everything it does.

## Install

corte runs on Bun and encodes with FFmpeg.

```sh
bun add corte-video effect @effect/platform-bun
brew install ffmpeg   # or apt install ffmpeg, or winget install Gyan.FFmpeg
```

corte's package is `corte-video`: your films import from it, and its command is `corte`.

`effect` and `@effect/platform-bun` are peer dependencies: your films import them, and corte uses the same copy. FFmpeg needs libx264 for MP4, and libvpx for WebM.

corte runs on macOS, on Linux with glibc 2.30 or later and on Windows, on x64 and ARM64: its 3D renderer and its Skia rasterizer come built for each, and your package manager installs the ones for your machine. 3D draws with Metal on macOS, Vulkan on Linux, and Direct3D 12 or Vulkan on Windows; a Linux server without a GPU draws it with Mesa's software driver (`apt install mesa-vulkan-drivers`). `corte doctor` says what your machine has.

## A first film

Save this as `Title.ts`:

```ts
import { Animation, Composition, Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame, fps } = h.reads.time
    const pop = Animation.spring({ frame, fps, damping: 10 })
    return h.group
      .overlap({ align: "center" })
      .style({ fill: "#141222" })
      .children(
        h.ellipse.geometry({ width: 440 * pop, height: 440 * pop }).style({ fill: "#5B3DD5" }),
        h.label.style({ fontSize: 72, fill: "#FFFAED" }).children("HELLO, WORLD."),
      )
  },
})

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Title, { length: "3 seconds" }),
  }),
)
```

Three pieces:

- `Video.view` defines a view. It reads the current frame from `Video.Time` and returns what to draw: a group that fills the frame, paints it, and puts each of its children in its middle.
- `Film.composition` makes a film from a timeline. This one has a single shot, three seconds of `Title`. If something later needs to happen during the shot, add its program before the options.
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
- `corte-director` is experimental. It takes an idea to a film the way a small studio would: several directors each propose a different film and prove it with a short pilot made in corte, a screening room plays the pilots side by side (blind first) for you to choose, and the chosen one grows through story reels and cuts, with `corte` doing the building. It stops for you to choose a pilot, approve the story reel and watch the result, or, if you say "just make it", chooses on its own and shows you what it weighed.

Then ask your agent for a video, for example "use the corte skill to make a 30-second sketch about our launch", or "use corte-director to show me three pilots for a film about our launch".

## Where next

- [Features](/features): everything corte does, by department, and the commands that check it.
- [Films](/docs/compositions): views, the moment, the timeline, shots, transitions and the beat.
- [Drawing](/docs/drawing): shapes, fills, effects, layers, images and video.
- [Pixels and 3D](/docs/pixels-and-3d): pixels from code, shaders and 3D worlds.
- [Text and layout](/docs/text-and-layout): fonts, wrapping, badges, rows, columns and grids.
- [Animation](/docs/animation): easing, interpolation, springs and randomness.
- [Audio and captions](/docs/audio-and-captions): sounds, voices, mixing and subtitles.
- [Rendering](/docs/rendering): the CLI, formats, backends and rendering from your own program.
