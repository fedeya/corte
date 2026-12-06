# corte

*corte* (/ˈkor.te/, Spanish for "cut"): a film studio for your coding agent.

**Picture, 3D, voices, music and captions in TypeScript. Checked by the agent that wrote them. Rendered natively.**

corte is a video library made to be used by coding agents. A film is one TypeScript file, so an
agent writes it, diffs it and fixes it like any other code, and everything a film needs is in the
library: it doesn't only draw the picture. An agent can't watch a render or hear a mix, so every
step prints something it can read: one frame, a contact sheet, the timeline, how each line sits
over the music.

```sh
bun add corte@npm:corte-video
bunx corte install skill    # corte's skill, for the coding agent in this project
```

Then ask for a film ("use the corte skill to make a 30-second sketch about our launch"). The skill
works like a small studio: it pitches three films and you pick one, writes a timed script, designs
the look and the sound, builds every shot, checks its own frames and mix, and renders.

Underneath, you compose video as [Effect UI](https://github.com/Effect-TS/effect/tree/main/packages/effect/src/ui) components, where
every frame is a pure function of its frame number, preview it live, and render it to MP4, MOV,
WebM or GIF with resvg or Skia and FFmpeg: no browser, no Chromium. Effect is there because it
suits agents: what can fail and what a film needs are in the types, so the type checker catches a
mistake before a render does.

```ts
import { Effect } from "effect"
import { Animation, Composition, Film, Video } from "corte"

const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame, fps } = h.reads.time
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width: 1280, height: 720 }).style({ fill: "#141222" }),
      h.label.geometry({ x: 640, y: 384 })
        .style({ fontSize: 72 * Animation.spring({ frame, fps }), fill: "#FFFAED", anchor: "middle" })
        .children("HELLO, WORLD."),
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

```sh
corte preview Title.ts                      # live preview, redraws on save
corte render Title.ts --output title.mp4    # or .mov, .webm, .gif
```

The [docs site](apps/docs) has the guides and the API reference.

## What's in it

- **Composing.** `Video.view` components on a small vocabulary (`h.group`, `h.stack`, `h.layer`,
  `h.rect`, `h.ellipse`, `h.path`, `h.label`, `h.span`, `h.image`, `h.video`, `h.mask`),
  and `Film.composition` for a film made from its timeline, one view alone a film of one shot:
  shots one after another, the sounds and lines they play, and transitions centred on
  each cut.
- **Text and layout** from the fonts' own metrics: anchors, lines, wrapping, boxes, badges and
  stacks, with no measuring in the view, and text along any curve. Fonts are faces under keys you
  choose.
- **Effects**: gradients, dashed strokes, blur, drop shadows, blend modes, masks, path clips, and
  color adjustments (saturation, brightness, contrast, hue). Groups move, scale, stretch, slant and
  turn, or take any affine matrix. Shots cut, fade, wipe, slide, open in an iris, slice in two or
  zoom.
- **Layers**: a group drawn to pixels of its own first, at a lower resolution and scaled back up
  smooth or as big square pixels, then dithered to a palette or given grain, the same on resvg and
  Skia, while the rest of the frame stays sharp.
- **Media**: PNG, JPEG, WebP and GIF images, and video clips decoded with FFmpeg, scaled smoothly
  or pixelated.
- **Pixels and 3D**: sources that draw pixels from code, as pure functions of their params, and 3D
  worlds drawn by one of them on the GPU: boxes sharp or rounded, planes, spheres, lathed and
  extruded meshes, text made solid from a font, parts combined into one, models read from OBJ,
  glTF and GLB files with their textures, skeletons and animations, nested groups, textures made
  in code, read from images or drawn from scenes every frame, materials from chalk to chrome and
  glass, toon shading and outlines, a sun that casts soft shadows, colored lamps and spots, a
  drawn sky, ambient occlusion, low fog, bloom, rays of light, focus and motion blur, and
  `Space.project` for labels that follow 3D things.
- **Animation**: easing, tracks of points each eased its own way, physical springs, typewriter text,
  and random numbers and smooth noise that are the same on every render.
  Values that animation pushes past their range are clamped, not rejected.
- **Sound**: clips placed by frame, music ducked under voice, a limiter, generated WAVs, and
  captions timed from the voice and burned in once over the whole picture, or exported as SRT/VTT.
- **Voices**: lines said by AI models on your machine, installed once with `corte install speech`:
  Supertonic 3 in 31 languages, Kokoro and Kitten in English. Takes are cached, captioned with
  their speaker, and can follow one another with no frames counted.
- **Sound effects and filters**: whooshes, impacts, clicks and chimes synthesized in TypeScript,
  and per-clip filters such as a megaphone, a radio, a telephone or a hall.
- **Rendering**: resvg, or Skia, which decodes images once and draws several frames at once.
  Both run on macOS, Linux and Windows, on x64 and ARM64. Frames reach FFmpeg in order through stdin, with no files in between.
- **Effect all the way**: services and layers for the rasterizer, the encoder and the assets,
  Schema at every boundary, scopes for every process and temporary file, and errors whose
  `reason` you match with `Effect.catchReason`.

## The repository

A Bun workspace. The code lives in private packages that [tsdown](packages/corte/tsdown.config.ts)
bundles into the one published package, `corte`. As in Effect, every module is a namespace of
`"corte"` and its own entry point: `import { Movie, Scene } from "corte"` or
`import * as Movie from "corte/Movie"`.

| Package | What it is | Published |
|---|---|---|
| [`packages/core`](packages/core) (`@corte/core`) | The library: the scene IR, compositions and films, the Effect UI vocabulary, layout, animation, captions, assets and rendering. | Inside `corte` |
| [`packages/cli`](packages/cli) (`@corte/cli`) | The `corte` command, the preview server included. Runs on Bun. | Inside `corte` |
| [`packages/skia`](packages/skia) (`@corte/skia`) | The Skia rasterizer and its Rust addon. | Inside `corte` |
| [`packages/corte`](packages/corte) (`corte`) | The published facade: re-exports the internal packages, bundled with their types. | Yes |
| [`packages/space-native`](packages/space-native) | The 3D renderer behind `Space`: Rust, wgpu and WGSL shaders, built as a Node addon. | Inside its platform packages |
| [`packages/natives`](packages/natives) | The two addons built for each platform, `corte-skia-<platform>` and `corte-space-<platform>`: optional dependencies, installed only where they run. Written by `bun scripts/natives.ts sync` from the table in [`scripts/packages.ts`](scripts/packages.ts). | Yes, with `corte` |
| [`apps/docs`](apps/docs) | The docs site, an Effect UI app prerendered to static HTML and deployed to Vercel. | No |

`examples/`, `tests/` and `benchmarks/` import `corte` like any user would; in the repo it
resolves to the sources, with no build.

```sh
bun install --frozen-lockfile
bun run check          # types, the API reference, and the docs site's types
bun run test           # vitest, with FFmpeg and ffprobe on PATH
bun run build          # packages/corte/dist and its package.json
bun run pack:check     # every entry point ships, and nothing imports @corte/*
bun run build:skia     # the Skia addon for this machine, with Rust (and libclang and fontconfig on Linux)
bun run build:space    # the 3D renderer for this machine, with Rust
bun run docs           # the docs site, in development
bun run docs:build     # the API reference and the prerendered site in apps/docs/dist
```

A change that users will notice gets a changeset (`bunx changeset`). On main, the
[Release](.github/workflows/release.yml) workflow keeps a "Version packages" pull request open
while changesets are pending; merging it stages the packages on npm through trusted publishing
and tags the release on GitHub. Nothing is public until a maintainer approves each staged package
with 2FA (each package's Staged Packages tab on npmjs.com, or `npm stage approve`), the platform
packages before `corte-video`. By hand, `bun run release` publishes whatever npm doesn't have yet,
asking for npm's second factor in the browser, once every platform's addon is in its package
(a run of the [Natives](.github/workflows/natives.yml) workflow keeps them as artifacts).

## Examples

```sh
bun run corte preview examples/pelota/Pelota.ts
bun run corte strip examples/pelota/Pelota.ts --frames 0,30,60,75,90,105 --output out/pelota.png
bun run corte render examples/cuadro/Cuadro.ts --backend skia-cpu --output out/cuadro.mp4
bun run corte captions examples/cuadro/Cuadro.ts --output out/cuadro.srt
bun run corte render examples/showcase/Showcase.ts --input props.json --output out/showcase.mp4
```

- [`examples/pelota/Pelota.ts`](examples/pelota/Pelota.ts) is the smallest film made from its
  timeline: a ball drops on the beat, a narrator introduces it, it lands with a thud on its hit,
  and a pad loops under all of it.
- [`examples/cuadro/Cuadro.ts`](examples/cuadro/Cuadro.ts) is a brief history of the moving
  picture in 86 seconds, each era drawn with what corte has for it: Muybridge's horse of 1878,
  zoomed out of the real card and galloping as a video clip under grain; the jam that gave Méliès
  the cut, with the film burning in the gate (a pixel source) and a bus turned into a hearse; his
  rocket in the Moon's eye, under a title on a curve; a microphone of 1927 in 3D, with the sound
  on the film; a valley that blooms from gray into color; the Moon, live, on a television of
  1969; the horse again in one bit, on a Game Boy and in an arcade; a demoscene tunnel and its
  sine scroller; the Utah teapot, read from an OBJ file, with labels that follow it; and every era
  at once, since every frame is a function. One tune is played by each era's instruments,
  synthesized in [TypeScript](examples/cuadro/score.ts); Kokoro narrates, Supertonic answers in
  French, English and Spanish, and Kitten is the arcade. The letters at the end are GLB files
  modeled by [`assets/logo/make.py`](examples/cuadro/assets/logo/make.py). In Spanish a "cuadro"
  is a frame of film, and a painting.
  `bun run corte render examples/cuadro/Cuadro.ts --backend skia-cpu --output out/cuadro.mp4`.
- [`examples/turbina/Turbina.ts`](examples/turbina/Turbina.ts) is a nature documentary about
  Spot, the most famous cow in computer graphics, who lives on the Argentine pampa, and the
  morning she ate a missing texture. Its trip is drawn in TypeScript a pixel at a time, so it
  renders fastest in several processes:
  `bun run corte render examples/turbina/Turbina.ts --backend skia-cpu --processes 4 --output out/turbina.mp4`.
- [`examples/features/Features.ts`](examples/features/Features.ts) tours what corte lays out and
  draws on its own: a stack, wrapped text in a box, blur, a shadow, a blend, a mask, a line that
  draws itself, a video clip, and a pixelated layer.
- [`examples/features/Board.ts`](examples/features/Board.ts) draws a chessboard in 3D, in one bit:
  the camera turns a quarter of the way round it, a pawn jumps from e2 to e4 along a dotted arc,
  and a label projected from the world follows it.
- [`examples/features/Caballo.ts`](examples/features/Caballo.ts) plays a chess endgame with models
  read from OBJ files: Spot the cow is the knight, and forks king and rook; the Utah teapot is the
  queen, and pours.
- [`examples/showcase/Showcase.ts`](examples/showcase/Showcase.ts) takes recorded title edits
  from its `--input`, and draws each frame with the title as of that frame.
- [`examples/hello-video`](examples/hello-video) compares Effect UI's
  prerender, a mounted preview and a direct scene DSL in a benchmark.

## How it works

1. **Prepare.** `Composition.prepare` checks the spec, loads the assets once (each font's face
   and metrics, the images, and a probe of each video), runs the composition's `prepare` with the
   `Assets` service, and returns a function from a frame to a scene.
2. **Frame.** A view renders server-side with Effect UI's `prerender` and compiles to the
   [scene IR](packages/core/src/scene.ts), which Schema checks and clamps. A view that throws
   fails with the component, the place and the cause; a Command fails the frame, since the
   export couldn't run it. Captions are drawn over the frame, once.
3. **Raster.** The [SVG writer](packages/core/src/render/svg.ts) lays the text out from the fonts'
   metrics, places stacks, and names each face by family, weight and style. A
   [`Rasterizer`](packages/core/src/render/rasterizer.ts) draws it: [resvg](packages/core/src/render/resvg.ts),
   or [Skia](packages/skia/src/index.ts), whose addon keeps decoded images and a surface per
   worker thread.
4. **Encode.** [`Movie.render`](packages/core/src/render/movie.ts) builds frames with ordered
   concurrency and streams the RGBA to FFmpeg's stdin, which mixes the audio in the same run. The
   output appears only when FFmpeg succeeds; interrupting keeps the previous file.
5. **Preview.** [`corte preview`](packages/cli/src/preview.ts) serves a page, the timeline, the
   mixed sound and every frame through the same rasterizer, under `bun --watch`.

## Benchmarks

On an Apple M5 Max with Bun 1.4.3 and FFmpeg 9.0.2, one frame in flight per core:

| Render | resvg | Skia |
|---|---:|---:|
| Launch trailer, 990 frames at 1920×1080, with sound | 10.5 s | 7.9 s |
| Its raster time, summed over frames | 132.2 s | 18.4 s |
| Peak memory of the Bun process | 1,734 MiB | 896 MiB |
| The `orbit` shot alone, 156 frames over two full-frame images | 2.5 s | 1.7 s |

resvg decodes every image on every frame; Skia decodes them once. FFmpeg's H.264 encode, about
26 s of CPU here, runs alongside on its own threads.

```sh
bun run benchmark:raster          # resvg, Skia CPU and Skia Metal on the showcase's SVG frames
bun benchmarks/encode.ts verify   # interrupted and failed exports release Skia and keep the old file
bun run benchmark                 # Effect UI prerender, a mounted preview, and a direct DSL
```

## License

[MIT](LICENSE). Inter and JetBrains Mono, in the examples, are under the SIL Open Font License.
