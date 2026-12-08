<p align="center">
  <a href="https://corte.fedeya.sh">
    <img src="apps/docs/public/brand/clac-seal.svg" width="200" alt="Clac, the clapperboard of Corte Pictures" />
  </a>
</p>

<h1 align="center">corte</h1>

<p align="center">
  <b>Give your coding agent a film studio.</b><br />
  Picture, 3D, voices, music and captions in TypeScript, checked by the agent that wrote them.
</p>

<p align="center">
  <a href="https://corte.fedeya.sh">Website</a> ·
  <a href="https://corte.fedeya.sh/docs/getting-started">Getting started</a> ·
  <a href="https://corte.fedeya.sh/api/film">API reference</a>
</p>

---

> **Public alpha.** Expect breaking API changes as the design takes shape. If you build with corte
> now, pin an exact version and plan to update your films when you upgrade.

A film is one TypeScript file, so an agent writes it, diffs it and fixes it like any other code.
An agent can't watch a render or hear a mix, so every step prints something it can read: one
frame, a contact sheet, the timeline, how each line sits over the music.

```sh
bunx --package corte-video corte new my-film
cd my-film
```

`new` installs the `corte` skill in the project. Ask your agent for a film: _"use the corte
skill to make a 30-second sketch about our launch"_. It builds every shot, checks its own
frames and mix, and renders. The optional `corte-director` skill (experimental) has three
directors each prove a different film in a short playable pilot, screens them side by side
for you to choose, and develops the chosen one.

corte runs on [Bun](https://bun.sh) 1.4.3 or later, which loads a film's TypeScript as it is, and
renders through [FFmpeg](https://ffmpeg.org), on your `PATH` with libx264 for MP4 and libvpx for
WebM. `corte doctor` says what your machine has and how to get what's missing.

## A film

Every frame is an [Effect UI](https://github.com/Effect-TS/effect/tree/main/packages/effect/src/ui)
view, a pure function of its moment; the timeline is an Effect program in film time.

```ts
import { Animation, Composition, Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const pop = Animation.spring({ frame: now.frame, fps: now.fps, delay: 6, damping: 12 })
    return h.group(
      h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#141222" }),
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 72, fill: "#FFFAED", transform: { scale: pop } })
        .children("HELLO, WORLD."),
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

```sh
corte preview Title.ts                      # live preview, redraws on save
corte render Title.ts --output title.mp4    # or .mov, .webm, .gif
```

No browser, no Chromium: frames are drawn with Skia and streamed to FFmpeg, on macOS, Linux
and Windows, x64 and ARM64.

## What's in it

- **Drawing and layout**: shapes, text from the fonts' own metrics, text on a curve, masks, blur,
  shadows, blend modes, pixelated and dithered layers.
- **3D**: meshes, tubes swept along a path, OBJ/glTF/GLB models with skeletons, materials from chalk to glass, toon
  shading, shadows, fog and bloom, drawn on the GPU.
- **Media**: images and video clips, and pixel sources drawn from code.
- **Animation**: easing, tracks, springs, typewriter text, seeded noise.
- **Sound**: clips placed in film time, music ducked under voice, synthesized foley, filters
  such as a radio or a hall.
- **Voices and captions**: lines said on your machine by a model `corte install speech` downloads
  once (Supertonic, Kokoro, Kitten, or Chatterbox, which acts a line from flat to a shout and
  copies a voice from a recording), or by ElevenLabs; captions timed from the voice, burned in or
  exported as SRT/VTT.
- **Checks without eyes or ears**: `corte frame`, `corte strip`, `corte listen`, `corte rhythm`
  and friends print what a frame shows, how a mix sounds and how a film is paced.

## Modules and commands

Every module is a namespace of `corte-video`, as in Effect, and also its own entry point:

```ts
import { Animation, Film, Scene, Video } from "corte-video"
import { spring } from "corte-video/Animation"
```

- **Authoring**: `Video` (the Effect UI vocabulary and `Video.view`), `VideoUI`, `Scene`,
  `Composition`, `Film`, `Moment`, `Tempo`, `Cut`, `Mix`, `Animation`, `Pixels`, `Footage`,
  `Space`, `Sound`, `Speech`, `ElevenLabs`, `Captions`, `Replay`, and the catalogs `Foley`, `Futz`,
  `Look` and `GoogleFonts`.
- **Rendering**: `Movie.render` and its `Encoder`, the `Rasterizer` that draws with Skia, and
  `Assets`. Skia and the 3D renderer come in packages built for each platform (macOS, Linux with
  glibc and Windows, on x64 and ARM64), which your package manager installs only where they run.
- **The `corte` command**: to look at a film, `frame`, `strip`, `inspect`, `motion`, `timeline`,
  `listen`, `rhythm` and `find`; to check it, `check` and `snapshot`; to deliver it, `render`,
  `captions` and `preview`; to set up, `new`, `generate`, `install` and `doctor`. Each answers
  with `--json` too.
- **Voices' licenses**: Supertonic 3 speaks 31 languages under OpenRAIL-M, which asks you to say
  the voice is machine-generated; Kokoro and Kitten speak English under Apache-2.0; Chatterbox
  speaks 19 languages under MIT. They run on optional peer dependencies (`onnxruntime-node`, and
  `phonemizer` or `@huggingface/tokenizers`), which only projects that speak install.

The guides, the examples and the API reference are at [corte.fedeya.sh](https://corte.fedeya.sh),
and an agent reads them all from [corte.fedeya.sh/llms.txt](https://corte.fedeya.sh/llms.txt).

## Examples

- [`examples/pelota`](examples/pelota/Pelota.ts): the smallest film made from a timeline. A ball,
  a narrator, a thud.
- [`examples/cuadro`](examples/cuadro/Cuadro.ts): a history of the moving picture in 86 seconds,
  each era drawn with what corte has for it.
- [`examples/turbina`](examples/turbina/Turbina.ts): a nature documentary about Spot the cow, and
  the morning she ate a missing texture.
- [`examples/rollo`](examples/rollo): the cartoon on the website, starring Clac.

In a clone of this repository, after `bun install`:

```sh
bun run corte render examples/cuadro/Cuadro.ts --output out/cuadro.mp4
```

## Developing

A Bun workspace: `packages/core`, `packages/cli` and `packages/skia` are bundled into the one
published package, `packages/corte`. [`AGENTS.md`](AGENTS.md) has the conventions.

```sh
bun install --frozen-lockfile
bun run check     # types and the API reference
bun run test      # needs FFmpeg on PATH
bun run docs      # the website
```

A change that users will notice gets a changeset (`bunx changeset`). On main, the
[Release](.github/workflows/release.yml) workflow keeps a "Version packages" pull request open
while changesets are pending; merging it drafts the version's release on GitHub. Publishing that
release, which only the repository's admins can do, builds the native addons on every platform and
publishes every package to npm through trusted publishing. From a Mac, `bun run release` publishes
whatever npm doesn't have yet, given every platform's addons, asking for npm's second factor in the
browser.

## License

[MIT](LICENSE). Inter and JetBrains Mono, in the examples, are under the SIL Open Font License.

<p align="center"><sub><i>corte</i> is Spanish for "cut". Clac knows.</sub></p>
