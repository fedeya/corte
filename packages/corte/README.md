# corte

*corte* (/ˈkor.te/, Spanish for "cut"): TypeScript in. MP4 out.

Compose video as [Effect UI](https://github.com/Effect-TS/ui) components, where every frame is a pure
function of its frame number, preview it live, and render it natively to MP4, MOV, WebM or GIF:
no browser, no Chromium.

```sh
bun add corte
corte preview ./Trailer.ts
corte render ./Trailer.ts --output trailer.mp4
```

Every module is a namespace of `"corte"`, as in Effect, and also its own entry point:

```ts
import { Animation, Composition, Movie, Resvg, Scene, Sequence, Skia, Video, VideoUI } from "corte"
import { spring } from "corte/Animation"
```

- Authoring: `Video` (the Effect UI vocabulary and `Video.view`), `VideoUI`, `Scene`,
  `Composition`, `Sequence`, `Animation`, `Audio`, `Sound`, `Speech`, `Captions`, `Replay`.
- Rendering: `Movie.render` and the `Encoder` service, `Resvg` and `Skia` behind the same
  `Rasterizer` service, `Assets`, `Svg`, `Strip`, `Output`. Skia's native addon comes in an
  optional, per-platform package (macOS ARM64 for now) that your package manager installs only
  where it runs.
- The `corte` command: `preview`, `render`, `frame`, `strip`, `timeline`, `inspect`, `captions`
  and `install`. It runs on Bun, which loads your TypeScript compositions as they are.
- Voices: `Speech.say` lines are said on your machine by a model that `corte install speech`
  downloads once: Supertonic 3 (31 languages, OpenRAIL-M, which asks you to say the voice is
  machine-generated), Kokoro or Kitten (English, Apache-2.0). They run on `onnxruntime-node`, and
  Kokoro and Kitten on `phonemizer` too: optional peers, which only projects that speak install.

With a coding agent: `corte install skill` adds corte's skill to your project (in `.agents/skills`,
linked for Claude Code). Ask the agent for a video and it runs a writers' room on the idea, writes a
timed script, designs the look and sound, builds every shot, checks its own frames and renders.

Rendering needs FFmpeg on your `PATH`, with libx264 for MP4 and libvpx for WebM.

MIT licensed.
