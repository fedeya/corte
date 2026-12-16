---
title: Rendering
summary: The CLI, the live preview, movie formats, Skia, and rendering from your own Effect program.
order: 7
---

## The command line

| Command | Does |
|---|---|
| `corte new <directory>` | Creates a project in a new directory and installs its dependencies and the `corte` skill, ready to preview: one animated shot, or with `--template film` a film of four shots on a tempo map, with a narrator, a score on the beat, captions and an animatic |
| `corte preview` | Serves a live preview that redraws when you save |
| `corte render` | Renders the film, or one `--shot`, to MP4, MOV, WebM or GIF, or its sound alone to WAV |
| `corte frame` | Renders one frame to PNG, or with `--focus Hand` the part round a view, wherever it moved, scaled up, and with `--region 560x420+0+340` a region of the frame, 560 wide and 420 high from x 0 and y 340, for a part no view holds; `--json` says where each view landed, and `--measure` what the frame takes to build and draw alone, its parts, and the steps of its 3D on the GPU: `gpu.worlds` gives each world it shows with its shutter's `samples` and each step's `ms`, named for the setting that draws it (`focus`, `occlusion`, `shadows`, `antialias`, `shutter`, `passes`, `reflections`…), what it draws (`solid things`, `clear things`), or the renderer's own work (`textures`, `composite`, `output`). The steps run inside `rasterMs` and add up to the time the GPU was busy; a GPU that writes no times at the ends of its passes is counted in `gpu.untimed`. The output's extension picks the format: `.png`, `.jpg` or `.webp`, with `--quality` for the last two |
| `corte strip` | Lays chosen `--frames` out as one contact sheet, a PNG, JPEG or WebP by its extension; given a rendered video instead of the film, `corte strip out/film.mp4 --samples 24`, its frames, each labeled with its timecode. `--focus` and `--region` crop each frame as `corte frame`'s do: round a view where each frame has it, or to one region, of a film or a rendered video |
| `corte timeline` | Lists shots, sounds and lines with their frames, and warns of likely mistakes |
| `corte inspect` | Prints the scene IR of one frame |
| `corte snapshot` | `save` approves frames, kept by their shot and their frame in it; `check` draws only those and says which changed, with a picture of each change, and which are missing; `forget` drops a cut shot's |
| `corte motion` | Follows `--view Ball` over a run of frames: its path, speed, entrances, exits and jumps, a cut told apart from a jump, and its drawings, how long each is held (on twos) and how far each moves; `--output` draws the drawings one over another, as an onion skin, with the paths |
| `corte find` | Finds what is where, and when, in a video or a picture: where `--text` shows and when a `--region` changes (`--region 470x1040+0+0`, width x height + x + y, as `corte frame` and `corte strip` take one), at the frames' own times; through a film, `--footage Screen`, on the frames that show it, checked as they're drawn, so what the film draws over it hides it |
| `corte check` | Builds every frame, or one `--shot` or `--range`, without drawing it, and reports what's wrong (see below) |
| `corte captions` | Writes the captions as SRT or VTT |
| `corte listen` | Measures the mix: loudness, how far each voice stands over the music, and what a speech recognizer hears; given a rendered video, its loudness, true peak and the words heard, phrase by phrase at their timecodes |
| `corte rhythm` | Reads a film's pacing from its render: shot lengths, how much the picture moves, the cuts and hits against the film's beats and the sound's onsets, loudness and intensity second by second, and flags for still or black stretches, silences, drops, clipping, flashing, jumps, soft and off-beat cuts; `--output` draws it |
| `corte generate image` | Asks an image generator for a picture, cut to the size you need and credited |
| `corte doctor` | Says what this machine can do with corte, and how to install what's missing |
| `corte docs` | Browse the installed API. Try `corte docs Space` for names by category, `corte docs Space.Material` for a signature, examples and field names, or `corte docs Space.Material.coat` for one field. Add `--full` for descriptions of the listed names. Search with `corte docs softbox`. Use `--json` for structured results |
| `corte install` | Downloads speech models (`speech`), the speech recognizer (`hearing`), the text readers `corte find --text` uses (`reading`, the accurate one or the fast one), or adds corte's skill for coding agents (`skill`) |

Every command takes `--json` and then prints one JSON object on stdout: `ok` and what it made, or `ok: false` with a `code`, a `message` and, when there is one, `next`, a command that fixes the problem. Progress and Effect logs go to stderr. Parse stdout as a whole and check the exit code. Invalid arguments give `invalid_invocation`. A render that fails after parsing includes the requested `output` path.

In `corte timeline Film.ts --json`, each shot has a `startFrame` and an exclusive `endFrame`, just like sounds and overlays. To collect the last frame of each shot for a contact sheet, use `shots[].endFrame - 1`. At 10 fps a cut at 1.05 seconds gives the outgoing shot `endFrame: 10` and the incoming shot `startFrame: 10`. A fade can blend both pictures across that cut.

`timeline --json` lists `dialogueGaps` between clips with the dialogue role, including recordings. Overlaps form one interval. A gap must contain at least one complete frame. The frame range covers those whole frames and the seconds span the time between clips. Each gap names the sources before and after it, with captions when available. Its `sources` list gives the other scheduled role and source pairs that overlap any part of the gap. An echo can still sound when that list is empty. Use `corte listen Film.ts --range 10:20` to measure the mix on those frames.

Positions take a frame (`--at 45`), seconds (`--at 1.5s`) or a timecode (`--at 00:00:01:15`). `--range 4s:16s` renders part of a film, and `--silent` leaves the sound out. `--nest <name>` works on one of the film's nests on its own.

For a warning inside a nest, the film reports the earliest placement that plays the affected instant, including trims and playback rates at every level. Use `corte timeline Film.ts --nest intro` to see all of that nest's warnings in local time, even those cut out of every placement.

### Checking the render against the edit

```sh
corte render Film.ts --shot intro --output out/intro.mp4 --json
corte rhythm Film.ts out/intro.mp4 --shot intro --json
```

After a failed render, the last good movie can still be at the output path. Stop on the error. The next `rhythm` check rejects an unfinished render, a replaced file or a different edit with `render_mismatch_error`. Its `next` command shows how to check or render the right selection. Two shots with the same length can still cover different frames.

For movies written by the CLI, corte keeps a small record per output path in its local cache. It hashes the movie as a stream and stores digests of the film and its input. In a successful `rhythm --json` response, read `identity.status` before relying on shot labels and cut timing.

- `matched` means the bytes, film module, local imports loaded during preparation, input, nest, corte version, selected frames and prepared timeline match the record. Changes to external data, media loaded during drawing or arbitrary code outside those checks can still require a fresh render.
- `unverified` means the association is an assumption. This includes external files, copies at a new path, a missing cache and edits whose prepared timeline cannot be compared. The file measurements are still available. Render again to establish a local record.

### Checking the exported audio

`--loudness -14` sets a target for the whole mix in LUFS. Common targets include −14 for video, −16 for podcasts and −23 for broadcast. The mix stops gaining volume when the limiter would need to reduce peaks by more than 3 dB. A shot or range keeps the whole film's mix gain. Use `corte listen Film.ts --loudness -14` to measure the mix before encoding, or export it as a WAV.

`corte listen Film.ts` compares each playback with everything else during its active blocks, including other voices. Even a background below −70 LUFS can make a quiet line hard to hear. The terminal shortens margins above 99 dB to `>99 dB`, while `--json` keeps the measured value. A silent background gives `over silence` (`"Infinity"` in JSON). A playback below −70 LUFS reads `below gate`, a silent output reads `silent mix`, and `shared` names a processing stage that prevents individual measurement. Use `lines[].dialogue.margin` for the combined dialogue over the background.

When the limiter holds the mix below its target, the warning identifies the playback that contributes most to the peak. For example, `"tap" (sound #3, starting at frame 12)` means the third sound placed in the film, counting every sound from one. Lines and nested films each have their own count. The warning gives the peak frame and that playback's contribution in dBFS before limiting. When several playbacks share a filter, the warning can point to the processed group, voice or insert. Check its gain at the peak and measure again. Warnings use whole-film frames, even when a peak just outside a selection affects it. Line times in `Movie.listen` stay relative to the selection.

AAC and Opus can raise peaks. Even without a loudness target, `corte render` measures the encoded track and, if it exceeds −1 dBTP, lowers the gain and encodes the audio again from the original mix. Each selection gets its own peak check. After three unsuccessful corrections the render fails and leaves any existing movie in place.

`corte render --json` and `Movie.render` report the final track in `audio`. Check `loudness` (LUFS), `truePeak` (dBTP) and `attenuationDb` (how much the encoder check turned the mix down). A level below the loudness gate or a silent peak reads as `null`. A movie without an audio track omits `audio`. For a whole film with a target, `audio.target.loudness` gives the requested level and `audio.target.warning` explains a difference greater than 0.5 LU or an unmeasurable level. If the first encode needed attenuation, a missed-target warning also gives the time of that encoded peak. Use `corte listen out/film.mp4` to check the file later. Its peak warnings point to the decoded track, where the highest peak can fall on a different frame.

### corte check

`check` lays out every frame, or one `--shot` or `--range`, without drawing it, and exits with an error if it finds:

- a font, image or video that a frame cannot read;
- a frame that fails;
- text that doesn't fit its box, even at its smallest size.

It also warns of what a group places past its box or holds past its room, of text that `maxLines` cut, of settings that have no say where they are, of footage with sound scheduled that no frame references, or drawn on after its sound was stopped, of text that sits past the frame's edge, characters the font has no glyph for, and SVG text in a font the film doesn't declare. `--safe-area` checks margins too: `0.05` on every side, or `0.15,0.18,0.35,0.11` (top, right, bottom, left) for what TikTok, Reels and Shorts cover at 9:16. Each finding has a stable `code`, its node, its frames and its box.

Frame, texture and safe-area warnings use the bounds of the letters, including their stroke and movement. Line height and padding still count when fitting text in a box. To distinguish a cut from a moving entrance, `check` can inspect one adjacent frame on either side of a range within the same shot. Only the selected frames contribute to the report.

### Faster renders

`render` chooses parallelism from the CPU count, available memory at the start of the render and frame size. Incremental renders allow extra space for the pixels being compressed for the cache. The estimate covers frame buffers. Assets, effects, encoders and the runtime also use memory, so the process can use more. Under `--json`, `concurrency` reports the frame parallelism budget per process. Use `--concurrency` (1–64) to override it. Changing the frame budget can change how many pieces are encoded at once. The CPU count determines the threads per piece.

Each render says where its time went. At a terminal, its card has a row for each shot, with how fast its frames came, a bar of what one cost to build (magenta) and to rasterize (cyan) and how many cores it kept busy, then the slowest frames, the CPU and the memory. Under `--json`, `shots` gives each shot's `frames`, `fps`, `sceneMsPerFrame` and `rasterMsPerFrame`, `coresBusy` and `rssMiB`, and `slowestFrames` the costliest frames, each with its `frame` and `shot`, for `corte frame --at` to look at. `cpuSeconds`, `coresBusy` of `cores` and `peakRssMiB` describe the whole render. `drawnOn` identifies the Skia device by `kind`, with `name`, `api` and a `software` flag for a GPU or `reason` and `detail` for the CPU.

```json
{
  "cpuSeconds": 73.398,
  "cores": 18,
  "concurrency": 8,
  "coresBusy": 1.1,
  "peakRssMiB": 1797.5,
  "shots": [
    { "key": "Fractal", "startFrame": 2733, "frames": 90, "seconds": 61.419, "fps": 1.47, "sceneSeconds": 0.116, "rasterSeconds": 188.084, "sceneMsPerFrame": 1.3, "rasterMsPerFrame": 2089.8, "cpuSeconds": 67.389, "coresBusy": 1.1, "rssMiB": 1765 }
  ],
  "slowestFrames": [{ "frame": 2812, "shot": "Fractal", "sceneMs": 1.2, "rasterMs": 3894.1 }]
}
```

Each shot's `parts` say what drawing a frame was made of, in milliseconds a frame: each `source` by name (3D and shaders included), callbacks for a layer's custom `filters`, `footage` decoded, and `raster` time spent drawing and applying built-in filters in Skia. The rasterizer's draw span in a trace also records the number of pixels in each intermediate layer bitmap and the input image and output byte counts. `parts` and `prepareParts` at the top add up the render's and what preparing was made of (modules, fonts, videos, sounds, sources made ready, the timeline, voices). Each of the slowest frames has its `parts` too, and its `contents`: what it draws, counted, from nodes to blurs, masks, layers and sources.

Each shot also says what its frames weigh in the written file, `bitrateKbps` and `bytes`, read back with ffprobe (not for a WebM, whose alpha ffprobe can't weigh): grain, noise and fast detail take many more bits than a still title, so when the file is too big, or a platform's bitrate cap would blur it, it names the shot to calm.

Once the frames are drawn, the slowest shot's slowest frame is drawn again alone, warm, and `slowestFrameAlone` says what it takes without the wait of a render, with `gpu`, the steps of its 3D on the GPU. `findings` says what the measures show, each with a `code`, a `message` and the command to run `next`: a slow source a thread couldn't draw (`source_on_main_thread`, with its reason), a shot that waits on one thread (`one_thread`, with the command that renders it in processes), the slowest frame alone (`slow_frame`), memory that keeps growing (`memory_grows`) and a long prepare (`preparing`). `corte frame --at 2811 --measure` measures one frame the same way, to compare it before and after a change.

When frames are drawn, `firstFrameMs` includes preparation and the wait for the first completed frame. With two or more completions at different times, `sustainedFps` counts the remaining frames per second until the last one. Reused frames are left out.

To locate a slow 3D pass, start with a short range.

```sh
corte render Film.ts --range 120:150 --measure --json
corte frame Film.ts --at 134 --measure --json
```

With `--measure`, the render redraws every selected frame alone after encoding. Allow time for this extra pass. It stays out of the reported render time. In `gpuShots`, each step has a median and a 95th percentile in milliseconds. The time for one frame adds that step across its worlds. An absent step counts as zero. Frames with missing GPU timestamps are counted in `untimedFrames` and left out of both statistics.

For a single frame, inspect `measure.gpu.worlds[].work` on a device with timestamps.

- `targetHits`, `columnHits` and `pipelineHits` count reuse of render targets, attribute buffers and surface pipelines. The corresponding `Misses` count new work.
- `uploadedBytes` covers tracked frame data such as instances, attributes, palettes and texture uploads. `readbackBytes` counts picture bytes copied back to the CPU. A shared GPU picture can have zero readback. `readbackWaitMs` and `targetWaitMs` report time waiting for the picture and for a render target.
- Divide `transparentLayers` by `coveredPixels` when positive for the mean number of transparent layers over the pixels they cover. `peakLayers` gives the worst pixel. A separate draw counts layers that pass the depth test in the main camera's first exposure, averaging multisample coverage. The half-precision counter can stop increasing at 2,048 layers.

To compare versions, run the same selection in fresh processes.

```sh
corte benchmark Film.ts --range 120:150 --silent --runs 3 --profile --json
corte benchmark Film.ts --range 120:150 --against ../before/packages/cli/src/cli.ts --baseline-film ../before/Film.ts --json
```

`benchmark` defaults to three runs and three frames in flight. It reports each run and the median and p95 for preparation, rendering including encoding, and the total. With `--against` it runs both CLI entry files with Bun, alternating which goes first each round. Give `--baseline-film` a copy beside the older dependencies so its imports resolve there. Otherwise both commands load the same film file and its imports.

FFmpeg decodes each temporary MP4 and compares frame hashes against the first run. `pictures.differentOffsets` lists every position that differed in any run, starting at zero within the selection. This checks picture identity after encoding, including any variation between repeats. It does not compare audio. `--profile` runs the current version once more outside the timings. `cpu.files` and `cpu.functions` rank Bun's main-thread samples by self time, including startup and diagnostics. Native workers and FFmpeg are outside that profile.

A frame's costs are how long each part took it, waiting included while other frames are in flight, so they add up to more than the render took; compare them with each other. A slow shot with about one core busy waits on one thread, such as a pixel source drawn in TypeScript, which `--processes` speeds up. With `--processes`, a shot's `fps` and `coresBusy` are one process's, and the totals are the processes' added up.

A pixel source or filter that takes a while is drawn on threads of its own, one for each frame drawn at once, with the data its `load` made sent to them once; `--json` counts its frames there in `sourcesOnThreads`, and names one a thread couldn't draw in `sourcesOnMainThread`, with its reason. Views run on one thread per process. When they're the bottleneck, `--processes 4` splits a file among four processes and joins the parts without re-encoding. If every layer passed to `Film.provide` comes directly from a voice’s `toLayer`, the original process prepares the voices once. The workers read the same recorded takes for timing and captions. When rendering the root film, they also share the audio analysis behind `Mix.listen`. Other layers and contexts keep scene functions in the original process and split only the encoding. Check `sceneProcesses` in `--json` to see how many processes built scenes. A GIF always renders in one process, since its palette comes from every frame.

```sh
corte render Film.ts --output film.mp4 --processes 4
```

### Rendering a revision

A film is revised more often than it's written: the music lowered, a title changed, a shot cut shorter. `--incremental` keeps in corte's cache the frames a render draws and the stretches of movie it encodes. The next `--incremental` render joins every stretch whose frames are all the same as a kept one's as it was encoded, reads back the other frames it has, and draws and encodes only the rest.

```sh
corte render Film.ts --output film-v2.mp4 --incremental --json
```

A frame is the same when what it's drawn from is: its Scene IR, the bytes of the images it shows and of the fonts its text is set in, its size, its background and the version of corte that draws it. Not its frame number, so the frames of a shot moved later by an edit before it are reused too, nor an asset's path, so a font or a picture replaced under the same name draws its frames again. A transition's frames hold both shots, and draw again when either changes. The sound is mixed again every time, so a change to the mix alone reuses every frame.

For 3D, the key includes the meshes, pictures, normal maps, panoramas, fonts, shader programs and point data the world uses. A drawing on a screen in the world counts just like a drawing in the frame. Changing a sign redraws the frames that show it. An unchanged screen can reuse a whole stretch without drawing the world again. A custom JavaScript deformation field can read values outside the scene, so frames that use one are drawn again.

For a pixel source or a video, corte keeps a digest of the pixels it read. Before reusing the frame it asks for those pixels again and checks that they match. Replacing a video under the same name or changing what a source draws with the same params redraws the affected frames. A JavaScript pixel source that reads a rendered input needs that input again, so corte redraws those frames.

A SkSL filter can reuse frames when its shader, bound uniforms and reach all match. A JavaScript filter can read values captured by its drawing function. Verifying its output requires the pixels of the layer it read, so corte redraws those frames and re-encodes the affected stretches. Other stretches can still be reused.

The movie is cut into stretches of one to six seconds, at each shot's start and where its frames' keys say, so that frames an edit moves keep their stretches; each stretch starts on a keyframe of its own, and is joined to the others without encoding it again, as `--processes` joins its parts. The frames are the ones a clean render draws, encoded the same way, though the file isn't a plain render's byte for byte. A GIF reuses frames only because its palette comes from all its frames. With `--processes`, each process can reuse encoded stretches within its share.

`incremental` in `--json` counts the frames reused (`rasterizationsAvoided`), in stretches joined as kept (`segments.framesReused`) or read back (`hits`), and those drawn (`misses`), of them the ones whose sources, filters or videos changed (`changed`) and the ones not kept because a dependency cannot be verified before drawing (`unkept`); and says how big the cache is. It keeps 8 GiB of frames and 2 GiB of stretches, dropping those read longest ago; `CORTE_CACHE` moves it. An entry that can't be read, or doesn't check out, is made again. A first `--incremental` render costs about a tenth more than a plain one, writing what the next reuses: the 86 seconds of the Cuadro example, 3D, video and grain, render in 124 s, again unchanged in 9 s, and with one subtitle changed in 10 s.

## Preview

```sh
corte preview Trailer.ts --port 3210
```

The page shows the picture, a scrubber and the shots, and plays the sound in sync. Space plays and pauses; the arrow keys step a frame, or a second with shift. Frames come from the same rasterizer as the export. Save the film or anything it imports and the page redraws; if it fails to load, the page shows the error until you fix it.

## Formats

The output's extension picks the format:

| Extension | Video | Sound | Transparency |
|---|---|---|---|
| `.mp4` | H.264 | AAC | No, drawn over black |
| `.mov` | ProRes 4444 | AAC | Yes |
| `.webm` | VP9 | Opus | Yes |
| `.gif` | GIF, one palette for all frames | None | No |

Use MOV or WebM for overlays and lower thirds you'll place in an editor. MP4, MOV and WebM are tagged as BT.709, so players and editors show the colors the film drew.

## Skia

Every frame is drawn by Skia through its native addon. Each platform package ships Skia and the 3D renderer in one addon (macOS, Linux with glibc and Windows, on x64 and ARM64). Skia executes SkSL shaders and draws several frames at once on worker threads. Images and video frames are decoded once instead of every frame.

Pass `--raster-device cpu` to draw on CPU or `--raster-device gpu` to require a GPU backend. Set `CORTE_RASTER_DEVICE` for a default across commands such as `render` and `frame`. An explicit flag takes priority. When neither is set, `auto` uses a hardware GPU through Metal on macOS or Vulkan on Linux and Windows. It uses the CPU if the probe fails, finds only software Vulkan, or the requested dimensions exceed Skia's GPU surface limit. Each render uses one device.

`corte doctor` reports the selected device and `corte render --json` records it in `drawnOn`. A GPU can change antialiasing and filter pixels slightly, so `corte snapshot` always uses the CPU. The GPU path still reads each frame back to memory for encoding. Compare total render time on your film when choosing a device.

## Hardware encoding for MP4

`corte render` encodes MP4 with `libx264` by default. Run `corte doctor` to see which encoders can write an MP4 on this machine. Its JSON answer lists their names in `can.mp4Encoders`. If `can.render` is true and the list has only hardware encoders, pass one of those names explicitly.

```sh
corte render Film.ts --output film.mp4 --encoder h264_nvenc
```

Use `h264_nvenc` on a machine with NVIDIA NVENC or `h264_videotoolbox` on macOS. The `--encoder` flag requires an `.mp4` output. `Movie.render` takes the same names in its `encoder` option. Drawing still uses the raster device you selected.

## From your own program

`Film.prepare` loads a film's assets and lays it out. `Movie.render` renders a prepared film with a `Rasterizer` (`Skia.layer`), and FFmpeg from the platform's layer:

```ts
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { FetchHttpClient } from "effect/http"
import { Film, Movie, Skia, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.label.geometry({ align: "center" }).style({ fontSize: 96, fill: "#FFFFFF" }).children("Hola"),
})

const film = Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () => Film.shot(Title, Effect.void, { length: "2 seconds" }),
})

const program = Effect.gen(function* () {
  const prepared = yield* Film.prepare(film)
  yield* Movie.render(prepared, { output: "title.mp4" })
}).pipe(
  Effect.scoped,
  Effect.provide(Skia.layer),
  Effect.provide([BunServices.layer, FetchHttpClient.layer]),
)

BunRuntime.runMain(program)
```

A 3D source opens its device on first use. A film's voices need nothing more: each says its lines with what its cast gave it.

A render describes each frame in your program and draws and encodes it outside it: the film is cut into pieces of a few seconds, several are drawn and encoded at once, each by an FFmpeg of its own, and they're joined over the sound, mixed once. To split the work, use the same options as the command.

```ts
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Movie, Skia } from "corte-video"

const services = Skia.layer.pipe(
  Layer.provideMerge(Layer.merge(BunServices.layer, FetchHttpClient.layer)),
)

const program = Effect.gen(function* () {
  const prepared = yield* Movie.open("./Title.ts", { input: { title: "Hola" } })
  return yield* Movie.render(prepared, {
    output: "title.mp4",
    incremental: true,
    processes: 4,
  })
}).pipe(Effect.scoped, Effect.provide(services))

BunRuntime.runMain(program)
```

`Movie.open` loads a local module with a default `Film.entry`. It decodes the same JSON as `--input`. Use `Film.nestOf` to choose a nest. With Skia each process can reopen the file, check the edit and run its own scene code. Keep the module and its inputs stable for the render. A file can share a voice cast supplied to `Film.provide` as a single `Voice.toLayer` or an array of them. Films prepared in memory and files with other services, including composed layers, keep their functions and services in the original process and split encoding. A GIF uses one process. `concurrency` sets the parallelism budget per process. The default shares a budget of up to 16 cores across the processes, reduced for large frames and memory pressure. Each process gets at least one slot.

`incremental` uses the same cache as the command. A custom rasterizer needs a `Rasterizer.Device` with a cache key that identifies its output. For each completed frame `Drawn.origin` is `"drawn"`, `"frame"` for cached pixels, or `"segment"` for an encoded stretch. `Written` reports `processes`, `sceneProcesses` and, when enabled, `incremental.stats` and the space kept in `incremental.kept`.

`Movie.streamRender` is the same render as a `Stream` of what it does, for a progress bar: `SoundMixed`, a `Drawn` for each frame as it's drawn, in no order, with how many are done, its average colour and now and then a thumbnail of it, and `Written` last, with how long the render took, its frames and its encoding. `Movie.render` is that stream run to its last word, which it returns.

```ts
import { Console, Effect, Stream } from "effect"
import { Film, Movie } from "corte-video"

export const render = <E>(prepared: Film.Prepared<E>) =>
  Movie.streamRender(prepared, { output: "trailer.mp4" }).pipe(
    Stream.runForEach((said) =>
      said._tag === "Drawn" && said.done % 100 === 0 ? Console.log(`${said.done} of ${said.count}`) : Effect.void,
    ),
  )
```

`Movie.frames` gives a film's frames as pixels, in order, for a program that wants to look at them or send them elsewhere; `Movie.write` writes a movie from frames of pixels a program has, whatever drew them.

Use `Movie.check` to run the same checks as `corte check` from a test. A title might only overflow
for a few frames. Check the whole shot, then inspect the first frame where it happened.

```ts
import { Effect } from "effect"
import { Film, Movie } from "corte-video"

export const checkIntro = Effect.fn(function* <E>(prepared: Film.Prepared<E>) {
  const report = yield* Movie.check(prepared, { shot: "Intro", safeArea: 0.05 })
  const title = report.errors.find((error) => error.code === "text_overflow")
  const frame = title === undefined ? undefined : yield* Movie.inspect(prepared, title.firstFrame)
  return { report, frame }
})
```

Use `Movie.check(prepared)` for the entire film. A `span` starts relative to the selected shot,
or to the film when there is no `shot`. The report gives the checked span in film frames.
A test can assert that `report.errors` is empty and check `report.warnings` separately.
An invalid selection or margin fails the Effect. A frame that fails to build appears in
`errors` with its cause, and the check continues.

Each finding gives the first and last affected frames, inclusive. Its `frames` count skips gaps.
For footage in a nested film, use `warning.local.firstFrame` with the film returned by
`yield* Film.nestOf(prepared, warning.nest)`. The outer film may play that clip more than once.

Use `Movie.inspect` to test a frame without drawing pixels. Give a label an id with
`h.label.id("title")` and find it even if its position in the tree changes.

```ts
import { Effect } from "effect"
import { Film, Movie } from "corte-video"

export const checkTitle = Effect.fn(function* <E>(prepared: Film.Prepared<E>) {
  const frame = yield* Movie.inspect(prepared, Film.FrameIndex.make(30))
  const title = frame.layout.find((node) => node.id === "title" && node.texture === undefined)
  return {
    errors: frame.errors,
    fitsWidth: title?.text?.fits === true,
    cut: frame.findings.some((finding) => finding.node === title?.node && finding.kind === "cut"),
  }
})
```

A line can fit its width even when `maxLines` cut the next one. Text on a path has no line width to check.
For a clipped drawing, compare `place` (where layout put it before its own transforms) with `box`
(what it covers after transforms and clips). Each entry in `frame.views` groups the painted bounds
of one view instance, including strokes and shadows. Boxes inside textures use the texture's coordinates.

A frame outside the film or a scene that fails to build fails the Effect. Layout errors come back
with the frame so you can examine them together, along with any nodes that could be laid out.

To draw one frame, ask the `Rasterizer` for a canvas and draw the scene at that frame:

```ts
import { Effect } from "effect"
import { Film, Rasterizer } from "corte-video"

export const png = Effect.fn(function* <E>(prepared: Film.Prepared<E>, frame: number) {
  const rasterizer = yield* Rasterizer.Rasterizer
  const canvas = yield* rasterizer.prepare(prepared.assets)
  return yield* canvas.png(yield* prepared.sceneAt(Film.FrameIndex.make(frame)))
})
```

- `Movie.soundtrack` writes the mixed sound alone, as a WAV, as `corte render --output mix.wav` does.
- `Movie.join` joins parts rendered separately without re-encoding them, with a soundtrack under them. It's what `--processes` does.
- `Movie.listen` is `corte listen` from a program.

Each root namespace has a direct entry point. `import { Movie } from "corte-video"` and `import * as Movie from "corte-video/Movie"` give you the same module. Import recipe catalogs together with `import { Foley, Futz, Look, Typography } from "corte-video/kit"`.

## Errors

Errors keep their tags and carry a `reason` you can match with `Effect.catchReason`. A frame out of range is a `FrameError` with a `FrameOutOfRangeError` reason; an FFmpeg failure is an `EncoderError` with a `FfmpegFailedError` reason and the end of FFmpeg's log. A printed error shows the whole chain of reasons, down to the file that was missing. With `--json`, the command reports the reason too.
