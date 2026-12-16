---
title: Faster renders
summary: Find where a render spends its time, spread the work over processes, and render a revision by redrawing only what changed.
order: 2
---

Every render says where its time went. Read that before changing anything. Then split the slow part over processes, or, for a revision, reuse what an earlier render drew.

## Where the time went

At a terminal, a render ends with a card: a row per shot with its frames a second, a bar of what a frame cost to build (magenta) and to draw (cyan), and the cores it kept busy, then the slowest frames, the CPU and the memory. `--json` gives the same numbers:

```json
{
  "cores": 18,
  "concurrency": 8,
  "coresBusy": 1.1,
  "peakRssMiB": 1797.5,
  "shots": [
    { "key": "Fractal", "frames": 90, "fps": 1.47, "sceneMsPerFrame": 1.3, "rasterMsPerFrame": 2089.8, "coresBusy": 1.1 }
  ],
  "slowestFrames": [{ "frame": 2812, "shot": "Fractal", "sceneMs": 1.2, "rasterMs": 3894.1 }]
}
```

This shot draws 1.5 frames a second with about one core busy, so it waits on one thread. That's the usual sign of a pixel source drawn in TypeScript, and `--processes` speeds it up.

Each shot's `parts` say what a frame was made of, in milliseconds: each `source` by name (3D and shaders included), a layer's own `filters`, `footage` decoded, and `raster`, Skia's drawing and built-in filters. `prepareParts` say what preparing took. Each of the `slowestFrames` has its `parts` too, and `contents`, a count of what it draws, for `corte frame --at` to look at. A frame's costs include waiting while other frames are in flight, so they add up to more than the render took: compare them with each other.

`bitrateKbps` and `bytes` say what each shot weighs in the file. Grain, noise and fast detail take far more bits than a still title, so when the file is too big, or a platform's bitrate cap would blur it, this names the shot to calm.

`findings` says what the numbers show, each with a `code`, a `message` and a command to run `next`: a slow source that couldn't run on its own thread (`source_on_main_thread`), a shot that waits on one thread (`one_thread`), the slowest frame drawn again alone (`slow_frame`), memory that keeps growing (`memory_grows`) and a long prepare (`preparing`).

## Measuring a frame or a range

```sh
corte render Film.ts --range 120:150 --measure --json
corte frame Film.ts --at 134 --measure --json
```

To find a slow 3D pass, start with a short range. `--measure` draws every selected frame again alone after encoding, which takes extra time outside the render's own. `gpuShots` gives each step of the 3D a median and a 95th percentile in milliseconds. A step is named for the setting that draws it (`focus`, `occlusion`, `shadows`, `antialias`, `shutter`, `passes`, `reflections`…), for what it draws (`solid things`, `clear things`), or for the renderer's own work (`textures`, `composite`, `output`). Turn that setting down and measure again.

`corte frame --measure` does the same for one frame, to compare before and after a change. Its `gpu.worlds` lists each world in the frame with each step's `ms`.

Many transparent layers over the same pixels, such as glass or dense particles, cost time. In `measure.gpu.worlds[].work`, `transparentLayers` divided by `coveredPixels` is how many layers cover a pixel on average, and `peakLayers` the most at any pixel.

## More threads and processes

```sh
corte render Film.ts --output film.mp4 --processes 4
```

`render` picks how many frames to draw at once from the cores, the free memory and the frame size, and reports it as `concurrency`; `--concurrency` (1 to 64) overrides it. A slow pixel source or filter runs on threads of its own, one per frame in flight. `sourcesOnMainThread` names one that couldn't, with the reason.

Views run on one thread per process. When they're the bottleneck, `--processes 4` splits the film among four processes and joins their parts without encoding again. `sceneProcesses` says how many of them built frames. Every process builds frames, with voices prepared once and their takes shared, unless `Film.provide` gives the film something other than voices straight from `Voice.toLayer`. Then the first process builds every frame and the others only encode. A GIF renders in one process, since its palette comes from every frame.

## Comparing two versions

```sh
corte benchmark Film.ts --range 120:150 --silent --runs 3 --profile --json
corte benchmark Film.ts --range 120:150 --against ../before/packages/cli/src/cli.ts --baseline-film ../before/Film.ts --json
```

`benchmark` renders the same selection in fresh processes, three times by default, and reports the median and 95th percentile of preparing, rendering and the total. `--against` runs another copy of corte's command too, taking turns at going first. `--baseline-film` gives it a copy of the film beside that copy's dependencies, so its imports load the older corte.

It decodes each movie and compares its frames with the first run's: `pictures.differentOffsets` lists every frame that differed, counted from zero in the selection. So a change that should look the same can prove it. Sound isn't compared. `--profile` renders once more, outside the timings, and ranks the main thread's time by file and function in `cpu.files` and `cpu.functions`.

## Rendering a revision

```sh
corte render Film.ts --output film-v2.mp4 --incremental --json
```

A film is revised more often than it's written: the music lowered, a title changed, a shot cut shorter. `--incremental` keeps the frames a render draws and the stretches of movie it encodes. The next `--incremental` render joins the stretches that haven't changed, reads back the frames it has, and draws only the rest. The 86-second Cuadro example, with 3D, video and grain, renders in 124 s, again in 9 s, and with one subtitle changed in 10 s. The first render costs about a tenth more than a plain one.

A frame is the same when what it's drawn from is: its scene IR, the bytes of its images and fonts, its size, its background and the version of corte. Its frame number doesn't count, so a shot that an edit moved later is reused. Paths don't count either, so a picture replaced under the same name draws again. A transition's frames draw again when either shot changes. The sound is mixed every time, so a change to the mix alone reuses every frame. In 3D, the frame depends on the world's meshes, pictures, panoramas, fonts, shaders and points too, and on drawings shown on its screens.

Some frames are checked or drawn again, since the scene alone can't say what they'll draw:

- A pixel source or video is asked for its pixels again and reused only if they match.
- A shader filter is reused when its program, inputs and reach match.
- A JavaScript filter, a JavaScript pixel source that reads a rendered input, and a custom JavaScript deformation field draw their frames again every time.

The movie is cut into stretches of one to six seconds, at each shot's start, so an edit doesn't shift every stretch after it. The result has the frames a clean render draws, though not byte for byte the same file. A GIF reuses frames but not stretches. With `--processes`, each process reuses the stretches in its share.

## Limits

- `incremental` in `--json` counts the frames reused (`rasterizationsAvoided`), in joined stretches (`segments.framesReused`) or read back (`hits`), and drawn (`misses`), of which `changed` had a source, filter or video change.
- The cache keeps 8 GiB of frames and 2 GiB of stretches, dropping those read longest ago. `CORTE_CACHE` moves it.
- `--measure` needs a GPU that can time its passes. Frames without times are counted in `untimedFrames` and left out.
- `bitrateKbps` isn't given for WebM.
