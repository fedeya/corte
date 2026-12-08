# corte

*corte* (/ˈkor.te/, Spanish for "cut"): a film studio for your coding agent.

> **Public alpha.** Expect breaking API changes as the design takes shape. If you build with corte
> now, pin an exact version and plan to update your films when you upgrade.

A video library made to be used by coding agents. Picture, 3D, voices, music and captions are all
TypeScript, a film is one file, and every step prints something an agent can read, so it checks
its own frames and its own mix before you watch. Rendered natively to MP4, MOV, WebM or GIF: no
browser, no Chromium.

```sh
bunx --package corte-video corte new my-film
cd my-film
bun run preview
```

`new` installs the `corte` skill in the project. Ask your coding agent for a video and it
builds every shot, checks its own frames and renders. The experimental `corte-director` skill
screens competing pilots and develops the one you choose. Add it with
`bunx corte install skill -s corte-director -y`. Or drive it yourself:

```sh
corte preview ./Film.ts
corte render ./Film.ts --output film.mp4
```

Every module is a namespace of `"corte-video"`, as in Effect, and also its own entry point:

```ts
import { Animation, Composition, Film, Movie, Scene, Skia, Video, VideoUI } from "corte-video"
import { spring } from "corte-video/Animation"
```

- Authoring: `Video` (the Effect UI vocabulary and `Video.view`), `VideoUI`, `Scene`,
  `Composition`, `Film`, `Moment`, `Tempo`, `Cut`, `Mix`, `Animation`, `Sound`, `Speech`,
  `Captions`, `Replay`, and the catalogs `Foley`, `Futz` and `Look`.
- Rendering: `Movie.render` and the `Encoder` service, `Skia` behind the
  `Rasterizer` service, `Assets`. Skia's native addon comes in an
  optional, per-platform package (macOS, Linux with glibc and Windows, on x64 and ARM64) that
  your package manager installs only where it runs.
- The `corte` command: `new`, `preview`, `render`, `frame`, `strip`, `timeline`, `inspect`, `captions`
  and `install`. It runs on Bun, which loads your TypeScript compositions as they are.
- Voices: a film's lines are said on your machine by a model that `corte install speech`
  downloads once: Supertonic 3 (31 languages, OpenRAIL-M, which asks you to say the voice is
  machine-generated), Kokoro or Kitten (English, Apache-2.0), or Chatterbox (19 languages, MIT),
  which acts a line from flat to a shout and copies a voice from a recording. They run on
  `onnxruntime-node`, Kokoro and Kitten on `phonemizer` too, and Chatterbox on
  `@huggingface/tokenizers`: optional peers, which only projects that speak install.

Rendering needs FFmpeg on your `PATH`, with libx264 for MP4 and libvpx for WebM.

Guides, examples and the API reference are at [corte.fedeya.sh](https://corte.fedeya.sh); an agent
reads them all from [corte.fedeya.sh/llms.txt](https://corte.fedeya.sh/llms.txt).

MIT licensed.
