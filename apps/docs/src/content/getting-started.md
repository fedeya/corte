---
title: Getting started
summary: Install corte, write a film, preview it live and render your first MP4.
order: 1
---

> **Public alpha.** Expect breaking API changes as the design takes shape. If you build with corte
> now, pin an exact version and plan to update your films when you upgrade.
>
> Coming from 0.1.2? [Upgrading to 0.2](/docs/upgrading-to-0-2) lists what changed and what to write instead.

corte turns a TypeScript file into a video. You draw each frame with Effect UI views, and you edit the film as an Effect program: shots one after another, sounds and voices placed in time. Every frame is a pure function of its moment, so any frame can be rendered on its own, in any order. [Features](/features) shows everything it does.

## Start a project

With Bun installed, create a project and open its live preview:

```sh
bunx --package corte-video corte new my-film
cd my-film
bun run preview
```

One install of `corte-video` gives you the `corte` command and every [public module](https://github.com/fedeya/corte/blob/main/PACKAGES.md). Films can import `{ Film, Video }` from `corte-video` and editable recipes like `{ Look, Typography }` from `corte-video/kit`. Tools that need just one module can load it directly with `import * as Film from "corte-video/Film"`.

`new` creates a directory, installs the dependencies and the `corte` skill for coding agents, and writes a `Film.ts` with one animated shot. The preview redraws when you save `Film.ts` or anything it imports. Run `bun run check` to type-check your changes.

For a film of several shots, start from `corte new my-film --template film` instead: four placeholder shots on a tempo map, each with a script that says its lines and returns the moments its picture keys to, a narrator, a score that plays on the film's beat, captions, and an animatic of key poses over the soundtrack. Its narrator speaks once you download the voice, `bunx corte install speech kokoro`.

corte runs on macOS, on Linux with glibc 2.28 or later and on Windows, on x64 and ARM64: its 3D renderer and its Skia rasterizer come built for each, and your package manager installs the ones for your machine. 3D draws with Metal on macOS, Vulkan on Linux, and Direct3D 12 or Vulkan on Windows; a Linux server without a GPU draws it with Mesa's software driver (`apt install mesa-vulkan-drivers`). `corte doctor` says what your machine has.

To export `film.mp4`, install FFmpeg with libx264 (`brew install ffmpeg` on macOS, `apt install ffmpeg` on Debian and Ubuntu, or `winget install Gyan.FFmpeg` on Windows) and run `bun run render`.

## A title card from scratch

Try writing a second film in the same project. Save this as `Title.ts`:

```ts
import { Animation, Easing, Film, GoogleFonts, Video } from "corte-video"

const TitleFont = GoogleFonts.Inter()

const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    // In the shot's first 0.6 seconds the disc grows to its size, a little past it and back.
    const pop = Animation.progress(h.reads.time, { length: "0.6 seconds" }, { easing: Easing.backOut })
    return h.group
      .overlap({ align: "center" })
      .style({ fill: "#141222" })
      .children(
        h.ellipse.geometry({ width: 440 * pop, height: 440 * pop }).style({ fill: "#5B3DD5" }),
        h.label.style({ fontSize: 72, fill: "#FFFAED" }).children("HELLO, WORLD."),
      )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    defaultFont: TitleFont,
    timeline: () => Film.shot(Title, { length: "3 seconds" }),
  }),
)
```

Three pieces:

- `Video.view` defines a view. It reads its moment from `Video.Time` and returns what to draw: a group that fills the frame, paints it, and puts each of its children in its middle.
- `Film.make` makes a film from a timeline. This one has a single shot, three seconds of `Title`. If something later needs to happen during the shot, add its program before the options.
- `Film.entry` marks the module's default export as the film the `corte` command runs. It also checks, at compile time, that the film doesn't need a service nobody provides.

The film chooses Inter as its default with `defaultFont: TitleFont`. corte downloads the font once into its cache and uses it as the default for this film.

`Easing.backOut` runs a little past 1 before it settles, and that's fine: corte clamps values like a negative radius or an opacity of 1.04 when it checks the frame.

## Preview it

```sh
bunx corte preview Title.ts
```

This opens a page with the picture, a scrubber, the shots and the sound. It uses the same rasterizer as the export, and redraws when you save the file or anything it imports.

## Render it

```sh
bunx corte render Title.ts --output title.mp4
bunx corte frame Title.ts --at 45 --output frame.png
bunx corte strip Title.ts --frames 0,15,30,60 --output sheet.png
```

- `render` writes MP4, MOV, WebM or GIF, picked by the output's extension.
- `frame` renders one frame, without rendering the ones before it. `--at` takes a frame (`45`), seconds (`1.5s`) or a timecode (`00:00:01:15`).
- `strip` lays several frames out as one contact sheet.

:::Callout{tone="tip"}
Run `strip` after every change. A sheet of eight frames shows timing problems faster than watching a full render.
:::

## With a coding agent

If you started with `new`, your project already has the `corte` skill. Add the experimental director with `bunx corte install skill -s corte-director -y`.

In an existing project, run:

```sh
bunx corte install skill
```

It asks which skills to install, whether in this project or in your home folder for every project, and for which agents, with the ones it finds on your machine already chosen. Each skill is copied once into `.agents/skills`, which most agents read, and linked from the folder of each agent that reads another one, such as `.claude/skills` for Claude Code. Flags say the same without asking: `corte install skill -a claude-code -a codex --global -y`. There are two skills:

- `corte` knows how a film is written. It starts from a template and opens guides on staging motion, lighting 3D scenes or mixing sound as needed. Run `corte docs` to browse the installed API, `corte docs Space.H` to list 3D builders or `corte docs Space.H --full` to compare them. The skill checks frames with `strip` and `check`, measures the mix and renders.
- `corte-director` is experimental. It takes an idea to a film the way a small studio would: several directors each propose a different film and prove it with a short pilot made in corte, a screening room plays the pilots side by side (blind first) for you to choose, and the chosen one grows through story reels and cuts, with `corte` doing the building. It stops for you to choose a pilot, approve the story reel and watch the result, or, if you say "just make it", chooses on its own and shows you what it weighed.

Then ask your agent for a video, for example "use the corte skill to make a 30-second sketch about our launch", or "use corte-director to show me three pilots for a film about our launch".

## Where next

- [Features](/features): everything corte does, by department, and the commands that check it.
- [Films](/docs/films): views, the moment, the timeline, shots, transitions and the beat.
- [Drawing](/docs/drawing): shapes, fills, effects, layers, images and video.
- [Pixels and 3D](/docs/pixels-and-3d): pixels from code, shaders and 3D worlds.
- [Text and layout](/docs/text-and-layout): fonts, wrapping, badges, rows, columns and grids.
- [Animation](/docs/animation): windows, easing, interpolation, overshoot and randomness.
- [Audio and captions](/docs/audio-and-captions): sounds, voices, mixing and subtitles.
- [Rendering](/docs/rendering): the CLI, formats, Skia and rendering from your own program.
- [Upgrading to 0.2](/docs/upgrading-to-0-2): what 0.2.0 adds, and how to move a 0.1.2 film to it.
