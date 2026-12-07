# corte

*corte* (/ˈkor.te/, Spanish for "cut"): a film studio for your coding agent.

A video library made to be used by coding agents. Picture, 3D, voices, music and captions are all
TypeScript, a film is one file, and every step prints something an agent can read, so it checks
its own frames and its own mix before you watch. Rendered natively to MP4, MOV, WebM or GIF: no
browser, no Chromium.

```sh
bunx --package corte-video corte new my-film
cd my-film
bun run preview
```

Use `bunx corte install skill` to give your coding agent corte's skills.
Ask the agent for a video and it builds every shot, checks its own frames and renders; with the
experimental `corte-director` skill it first has several directors each prove a different film
in a short pilot, screens them for you to choose, and develops the chosen one. Or drive it yourself:

```sh
corte preview ./Film.ts
corte render ./Film.ts --output film.mp4
```

Every module is a namespace of `"corte-video"`, as in Effect, and also its own entry point:

```ts
import { Animation, Composition, Film, Movie, Resvg, Scene, Skia, Video, VideoUI } from "corte-video"
import { spring } from "corte-video/Animation"
```

- Authoring: `Video` (the Effect UI vocabulary and `Video.view`), `VideoUI`, `Scene`,
  `Composition`, `Film`, `Moment`, `Tempo`, `Cut`, `Mix`, `Animation`, `Sound`, `Speech`,
  `Captions`, `Replay`, and the catalogs `Foley` and `Futz`.
- Rendering: `Movie.render` and the `Encoder` service, `Resvg` and `Skia` behind the same
  `Rasterizer` service, `Assets`. Skia's native addon comes in an
  optional, per-platform package (macOS ARM64 for now) that your package manager installs only
  where it runs.
- The `corte` command: `new`, `preview`, `render`, `frame`, `strip`, `timeline`, `inspect`, `captions`
  and `install`. It runs on Bun, which loads your TypeScript compositions as they are.
- Voices: a film's lines are said on your machine by a model that `corte install speech`
  downloads once: Supertonic 3 (31 languages, OpenRAIL-M, which asks you to say the voice is
  machine-generated), Kokoro or Kitten (English, Apache-2.0). They run on `onnxruntime-node`, and
  Kokoro and Kitten on `phonemizer` too: optional peers, which only projects that speak install.

Rendering needs FFmpeg on your `PATH`, with libx264 for MP4 and libvpx for WebM.

MIT licensed.
