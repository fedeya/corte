<p align="center">
  <a href="https://corte.film">
    <img src="apps/docs/public/brand/clac-seal.svg" width="200" alt="Clac, the clapperboard of Corte Pictures" />
  </a>
</p>

<h1 align="center">corte</h1>

<p align="center">
  <b>Give your coding agent a film studio.</b><br />
  Picture, 3D, voices, music and captions in TypeScript, checked by the agent that wrote them.
</p>

<p align="center">
  <a href="https://corte.film">Website</a> ·
  <a href="https://corte.film/docs/getting-started">Getting started</a> ·
  <a href="https://corte.film/api/film">API reference</a> ·
  <a href="https://corte.film/llms.txt">Docs for agents</a>
</p>

---

> **Public alpha.** Expect breaking API changes as the design takes shape. If you build with corte
> now, pin an exact version and plan to update your films when you upgrade.
>
> Coming from 0.1.2? [Upgrading to 0.2](https://corte.film/docs/upgrading-to-0-2) lists what changed and what to write instead.

A film is one TypeScript file. Check the picture with `corte strip` and the mix with `corte listen`.

```sh
bunx --package corte-video corte new my-film
cd my-film
```

`new` installs the `corte` skill. Try asking your agent: _"Use the corte skill to make a
30-second sketch about our launch."_ For competing pilots, see the experimental
[`corte-director` skill](skills/corte-director/SKILL.md).

Requires [Bun](https://bun.sh) 1.4.3 or later and [FFmpeg](https://ffmpeg.org) on your `PATH`.
`corte doctor` checks your setup.

## A film

Every frame is an [Effect UI](https://github.com/Effect-TS/effect/tree/main/packages/effect/src/ui)
view, a pure function of its moment; the timeline is an Effect program in film time.

```ts
import { Animation, Easing, Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const pop = Animation.progress(now, { start: "0.2 seconds", length: "0.6 seconds" }, { easing: Easing.backOut })
    return h.group(
      h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#141222" }),
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 72, fill: "#FFFAED", transform: { scale: pop } })
        .children("HELLO, WORLD."),
    )
  },
})

export default Film.entry(
  Film.make({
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
- **Animation**: easing, tracks, overshoot, seeded noise, all timed in seconds.
- **Sound**: clips placed in film time, sidechain compression, synthesized foley, filters
  such as a radio or a hall.
- **Voices and captions**: lines said on your machine by a model `corte install speech` downloads
  once (Supertonic, Kokoro, Kitten, or Chatterbox, which acts a line from flat to a shout and
  copies a voice from a recording), or by ElevenLabs; captions timed from the voice, burned in or
  exported as SRT/VTT.
- **Checks without eyes or ears**: `corte frame`, `corte strip`, `corte listen`, `corte rhythm`
  and friends print what a frame shows, how a mix sounds and how a film is paced.

## Examples

- [`examples/pelota`](examples/pelota/Pelota.ts): the smallest film made from a timeline. A ball,
  a narrator, a thud.
- [`examples/cuadro`](examples/cuadro/Cuadro.ts): a history of the moving picture in 86 seconds,
  each era drawn with what corte has for it.
- [`examples/turbina`](examples/turbina/Turbina.ts): a nature documentary about Spot the cow, and
  the morning she ate a missing texture.
- [`examples/rollo`](examples/rollo): the cartoon on the website, starring Clac.

In a clone of this repository, build the renderer for your machine first. That needs
[Rust](https://rustup.rs) 1.96 or later:

```sh
bun install --frozen-lockfile
bun run build:native
bun run corte render examples/cuadro/Cuadro.ts --output out/cuadro.mp4
```

`bun run examples` renders every example into `out/examples`, with an `index.html` to watch them
in. The [Examples page](https://corte.film/features/examples) lists them all, and plays them under
`bun run docs` once they're rendered.

## Developing

The Bun workspace bundles `packages/core`, [`packages/kit`](packages/kit), `packages/cli` and `packages/skia` into one
published package, `packages/corte`. [`AGENTS.md`](AGENTS.md) has the conventions, and
[`DESIGN.md`](DESIGN.md) the decisions the API rests on and what each one cost.

```sh
bun install --frozen-lockfile
bun run build:native  # renderer for this machine, needs Rust 1.96 or later
bun run check     # types and the API reference
bun run test      # needs FFmpeg on PATH
bun run docs      # the website
```

To try an unpublished build, run `bun run build` and then `bun run corte new ../my-film`
from this checkout. The project keeps a snapshot of the library and this machine's renderer
as two local archives. Keep both with the project when reinstalling on the same platform.

For user-facing changes, add a changeset (`bunx changeset`). See [Releasing corte](.changeset/README.md).

## License

[MIT](LICENSE). Inter and JetBrains Mono, in the examples, are under the SIL Open Font License.

<p align="center"><sub><i>corte</i> is Spanish for "cut". Clac knows.</sub></p>
