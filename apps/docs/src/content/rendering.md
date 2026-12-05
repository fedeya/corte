---
title: Rendering
summary: The CLI, the live preview, movie formats, the resvg and Skia backends, and rendering from your own Effect program.
order: 7
---

## The command line

| Command | Does |
|---|---|
| `corte preview` | Serves a live preview that redraws when you save |
| `corte render` | Renders the composition, or one `--scene`, to MP4, MOV, WebM or GIF |
| `corte frame` | Renders one frame to PNG |
| `corte strip` | Lays out chosen `--frames` as a PNG contact sheet |
| `corte timeline` | Lists shots and their frame ranges |
| `corte inspect` | Prints the scene IR of a frame |
| `corte check` | Builds and lays out every frame without drawing it, and names each font, image, video or source a frame draws that the assets don't declare, each frame that fails, each node resvg couldn't draw, and text or a stack with a size that doesn't fit its box; it exits with an error when it finds one. It also warns of footage heard that no frame draws, or drawn on after its sound was stopped, and of text whose lines hold still past the frame's edge, past the edge of the texture a source draws it from, or with `--safe-area` past margins at the edges: one share of the frame for every edge, `0.05`, or four, top, right, bottom and left, `0.15,0.18,0.35,0.11` for what TikTok, Reels and Shorts leave clear at 9:16. Text that moves across an edge, as an entrance does, isn't reported. And it warns of characters a text's font has no glyph for, which draw as an empty box or nothing, and of an SVG image whose text asks for a font family the film doesn't declare, drawn in the default font instead. Each finding has a stable `code`, its node, its text, its shot, its frames and its box in the frame's pixels |
| `corte captions` | Writes the captions as SRT or VTT |
| `corte listen` | Measures the mix: its loudness, how far each voice stands over the music, and, with a model that hears, the words |
| `corte generate image` | Asks a generator (OpenAI, Gemini, a ChatGPT plan through Codex, or a program of yours) for a picture, cut to the size you'll use, kept and credited; `generate images` makes a JSON plan of many |
| `corte doctor` | Says what the machine can do with corte, and how to get what's missing |
| `corte install` | Downloads speech models once (`speech`), the model behind `corte listen` (`hearing`), or adds corte's skill for coding agents to the project (`skill`) |

Every command takes `--json`: it answers with one JSON object on stdout, `ok` and what it made, or `ok: false` with a `code`, the `message` and, when there is one, `next`, a command that fixes it. Progress goes to stderr. It's how an agent, or a script, reads corte.

`render` builds and rasterizes one frame per core at a time. `--concurrency` changes that; frames still reach FFmpeg in order, and the output is identical to a render one frame at a time. `--backend skia-cpu` picks Skia for `render`, `frame`, `strip` and `preview` alike.

Every command that takes a film also takes `--nest <name>`, to work on one nest a film lays out with `Film.nest`, at its size and in its own time, its shots as scenes: `corte timeline Film.ts` lists a film's nests, and `corte frame Film.ts --nest replay --scene goal --at 0.5s` draws one of a nest's shots.

`--range 120:480` renders only those frames, from 120 up to 480, of the composition or of the `--scene`, and `--silent` leaves the sound out. Its ends can be moments too, in seconds or as timecodes: `--range 4s:16s`.

A frame's rasterizing runs on threads of its own, but everything built in TypeScript, the views and any source of pixels that draws in code, runs on the one thread of its process. When that's what takes the time, `--processes 4` splits the frames among four processes, each with a thread of its own: it mixes the soundtrack once, saying any lines not yet said, renders each share without sound, and joins the parts without encoding them again, with the sound under them. Each process builds frames on as many cores as are its share, or `--concurrency`. A GIF renders in one process, since its palette comes from every frame.

```sh
corte render Film.ts --output film.mp4 --backend skia-cpu --processes 4
```

## Preview

```sh
corte preview Trailer.ts --port 3210
```

The page shows the picture, a scrubber, the scenes as a strip you can click, and plays the sound in sync. Space plays and pauses, the arrow keys step a frame (a second with shift), and half resolution keeps playback smooth. Frames come from the export's own rasterizer, so the preview is the render. The server runs under `bun --watch`: save the composition or anything it imports and the page redraws; if the composition fails to load, the page shows why until you fix it.

## Formats

The output's extension picks the format:

| Extension | Video | Sound | Transparency |
|---|---|---|---|
| `.mp4` | H.264, `yuv420p` | AAC | No: drawn over black |
| `.mov` | ProRes 4444 | AAC | Yes |
| `.webm` | VP9 | Opus | Yes |
| `.gif` | GIF, with a palette from all frames | None | No |

MOV and WebM keep what the composition leaves transparent, for overlays and lower thirds to place in an editor.

MP4, MOV and WebM take BT.709's matrix and primaries in the limited range, with sRGB's transfer curve, and say so in the file, so a player, a browser or an editor shows the colours the composition drew.

## Backends

resvg is the default rasterizer and runs everywhere resvg-js does. Skia (`--backend skia-cpu`, macOS ARM64 for now) decodes images and video frames once instead of on every frame and draws several frames at once on worker threads; on the launch trailer's image-heavy scene it renders in two thirds of resvg's time with an eighth of its CPU. Both draw the same scene IR. resvg draws a group with an opacity, a blend, a clip, a mask or a filter on pixels of its own, and can't draw one that lands more than twice the frame's size from the pixels it joins, such as a shadow cast from far outside the frame: corte moves such groups into reach, and a frame where it can't fails with `Svg.OutOfReachError`, which names the node, rather than abort. Skia has no such limit.

## From an Effect program

`Movie.render` takes a prepared composition and asks for two services: a `Rasterizer` and an `Encoder`. Provide them as layers, or swap either for your own in a test.

```ts
import { Composition, Movie, Resvg } from "corte"
import { Effect } from "effect"
import trailer from "./Trailer.ts"

const program = Effect.gen(function* () {
  const prepared = yield* Composition.prepare(trailer)
  return yield* Movie.render(prepared, { output: "trailer.mp4" }).pipe(
    Effect.provide([Resvg.layer, Movie.Encoder.layer]),
  )
})
```

`Movie.render` is `Movie.frames`, a `Stream` of the frames drawn in order, run into `Movie.sink`, which writes them with the film's sound under them. Take them apart to watch or change the frames on their way, such as for a progress bar:

```ts
yield* Movie.frames(prepared).pipe(
  Stream.tap(({ index, count }) => Console.log(`Frame ${index + 1} of ${count}`)),
  Stream.run(Movie.sink(prepared, { output: "trailer.mp4" })),
)
```

Give both the same `scene` and `span`, and `Movie.frames` `transparent: true` for a MOV or a WebM, which keep what nothing draws on transparent: the sink checks each frame and says which one it didn't expect.

`Skia.layer` in place of `Resvg.layer` picks the Skia backend. `Composition.prepare` loads the composition's fonts, images and videos once, and gets its sources of pixels ready, as `prepared.assets`. A composition whose sources draw on the GPU, a `Space` world or a `Pixels.shader`, says so in its type, `Composition<E, Pixels.Gpu>`, and `prepare` needs `Pixels.Gpu`: provide `Pixels.Gpu.layer` beside the platform's layers, as `corte` itself does, or give the film its own with `Composition.provide`. It opens the GPU only when a source first asks for it. A `Rasterizer` turns the assets into a canvas that draws frames to RGBA or PNG:

```ts
const rasterizer = yield* Rasterizer.Rasterizer
const canvas = yield* rasterizer.prepare(prepared.assets)
const png = yield* canvas.png(yield* prepared.sceneAt(Composition.FrameIndex.make(45)))
```

`Movie.soundtrack` writes the mixed sound alone, as a WAV. Both take a `scene` and a `span` of frames, and `Movie.render` takes `audio: false` for a picture without sound. `Movie.join` puts consecutive parts back together without encoding them again, with a soundtrack under them, which is what `--processes` does with its parts:

```ts
const parts = yield* Effect.forEach(spans, (span, index) =>
  Movie.render(prepared, { output: `part-${index}.mp4`, span, audio: false }).pipe(Effect.as(`part-${index}.mp4`)))
yield* Movie.soundtrack(prepared, { output: "sound.wav" })
yield* Movie.join([first, ...rest], { output: "film.mp4", soundtrack: "sound.wav" })
```

Every module is a namespace of `"corte"`, as in Effect, and also its own entry point: `import { Movie } from "corte"` and `import * as Movie from "corte/Movie"` are the same module.

## Errors

Errors keep their tags and say why in a `reason` you can match with `Effect.catchReason`: a frame out of range is a `FrameError` with a `FrameOutOfRangeError` reason, an FFmpeg failure an `EncoderError` with `FfmpegFailedError` and the end of its log, and a frame that fails keeps its own error, typed. Nothing turns into an FFmpeg failure on the way out. Each error with a reason has that reason as its `cause`, so a printed error shows the whole chain, down to the file that was missing; under `--json`, the command answers with the reason too.
