---
title: Errors
summary: Tell why a render failed and handle one cause of failure in your own program.
order: 5
---

A render that fails says why, both at the command line and in a program. Reach for this guide when a render stops, or when a program should handle one kind of failure itself.

## Matching a reason

```ts
import { Console, Effect } from "effect"
import { Film, Movie } from "corte-video"

export const render = (prepared: Film.Prepared<never>) =>
  Movie.render(prepared, { output: "out/film.mp4" }).pipe(
    Effect.catchReason("EncoderError", "FfmpegUnavailableError", () =>
      Console.error("FFmpeg isn't installed: run corte doctor to see how to get it"),
    ),
  )
```

Errors keep their tags, and each carries a `reason` that says what went wrong. `Effect.catchReason` matches one reason and lets the others through. A printed error shows the whole chain of reasons, down to the file that was missing.

| Error | Means |
|---|---|
| `Film.FrameError` | A frame, shot or nest the film doesn't have, a frame outside the shot it's counted in, or a nest drawn inside itself. A frame out of range has the reason `FrameOutOfRangeError` |
| `Movie.EncoderError` | The movie couldn't be written: a format corte doesn't write, an encoder option the format doesn't take, odd dimensions for MP4 or WebM, FFmpeg missing, or FFmpeg failing, with the end of its log in `FfmpegFailedError` |
| `Movie.RenderError` | A render process failed, or an incremental render has a rasterizer with no `Rasterizer.Device` to key its cache |
| `Rasterizer.DrawError` | A frame couldn't be drawn: Skia failed, an asset is missing, text has no font, a source of pixels failed, or a node can't be laid out |
| `Movie.OpenError` | `Movie.open` couldn't load the module, or it doesn't export a film entry |

A film's own errors stay in the render's error type too, next to these. The errors of laying out a film, such as two shots with the same key, are in [Stills, inspection and errors](/docs/films/stills-and-errors).

## At the command line

With `--json`, a command that fails prints `ok: false` with a `code`, a `message` and, when there is one, `next`: a command to run to fix it. Invalid arguments give `invalid_invocation`. When FFmpeg or a GPU is missing, `corte doctor` says what this machine lacks and how to install it.
