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
| `corte captions` | Writes the captions as SRT or VTT |

`render` builds and rasterizes one frame per core at a time. `--concurrency` changes that; frames still reach FFmpeg in order, and the output is identical to a render one frame at a time. `--backend skia-cpu` picks Skia for `render`, `frame`, `strip` and `preview` alike.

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

## Backends

resvg is the default rasterizer and runs everywhere resvg-js does. Skia (`--backend skia-cpu`, macOS ARM64 for now) decodes images and video frames once instead of on every frame and draws several frames at once on worker threads; on the launch trailer's image-heavy scene it renders in two thirds of resvg's time with an eighth of its CPU. Both draw the same scene IR.

## From an Effect program

`Movie.render` takes a prepared composition and asks for two services: a `Rasterizer` and an `Encoder`. Provide them as layers, or swap either for your own in a test.

```ts
import { Composition, Movie, Resvg } from "corte"
import { Effect } from "effect"
import trailer from "./Trailer.ts"

const program = Effect.gen(function* () {
  const prepared = yield* Composition.prepare(trailer, undefined)
  return yield* Movie.render({ prepared, output: "trailer.mp4", onProgress: () => Effect.void }).pipe(
    Effect.provide([Resvg.layer, Movie.Encoder.layer]),
  )
})
```

`Skia.layer` in place of `Resvg.layer` picks the Skia backend. `Composition.prepare` loads the composition's fonts, images and videos once, as `prepared.assets`; a `Rasterizer` turns them into a canvas that draws frames to RGBA or PNG:

```ts
const rasterizer = yield* Rasterizer.Rasterizer
const canvas = yield* rasterizer.prepare(prepared.assets)
const png = yield* canvas.png(yield* prepared.sceneAt(Composition.FrameIndex.make(45)))
```

`Movie.soundtrack` writes the mixed sound alone, as a WAV.

Every module is a namespace of `"corte"`, as in Effect, and also its own entry point: `import { Movie } from "corte"` and `import * as Movie from "corte/Movie"` are the same module.

## Errors

Errors keep their tags and say why in a `reason` you can match with `Effect.catchReason`: a frame out of range is a `FrameError` with an `OutOfRange` reason, an FFmpeg failure an `EncoderError` with `FfmpegFailed` and the end of its log, a shot that fails a `SceneError` whose `cause` is the shot's own error, typed. Nothing turns into an FFmpeg failure on the way out.
