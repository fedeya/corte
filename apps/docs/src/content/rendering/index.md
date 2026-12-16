---
title: Rendering
summary: Preview a film, check it, render it to a movie, and do the same from your own program.
order: 9
---

A film is a TypeScript file, and the `corte` command does everything else with it: it previews the film while you edit, checks every frame without drawing it, renders the movie and measures what it made. Every command can answer in JSON, so a coding agent can run the same loop and read the result.

```sh
corte preview Film.ts
corte check Film.ts
corte render Film.ts --output out/film.mp4
```

Each frame is drawn by Skia, on the GPU where it can, and encoded by FFmpeg. A program of your own can do all of it too, through `Movie`, with the same options as the command.
