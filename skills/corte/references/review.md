# Review: looking at a film you can't watch

You can't watch a video, but every frame of a corte film is a function, so you can look at any
of them, in any order, at any moment. This file says which frames to look at, what to look for,
and how to check the file you deliver. Handing the looking to a fresh reviewer, and reading a film
against a person's taste, belong to the `corte-director` skill.

## Contents

- Which frames to look at
- Seeing rhythm, motion and sound
- The checklists
- Verifying audio you can't hear
- Verifying the rendered file
- Where a render's time went

## Which frames to look at

| Check | Command | Frames |
|---|---|---|
| A shot's motion | `corte strip Film.ts --scene <shot> --frames ...` | The shot's first frame, the anticipation, the hit, two frames after it, the settle, the last frame |
| Every cut | `corte strip Film.ts --frames ...` (no `--scene`: frames of the whole film) | Six frames before each cut, the last frame before it, the first after it, six after it |
| The thumbnail | `corte frame Film.ts --at 0` | Frame 0, and the frame the platform will show as the cover |
| A line on screen | `corte strip` | The frame the text lands, and the last frame it shows: did it hold long enough to read? |
| Reading on a phone | `corte frame`, then shrink it: `sips -Z 640 f.png --out small.png` (macOS) or `ffmpeg -i f.png -vf scale=640:-1 small.png` | Read every word at the size a phone shows a 16:9 video in a feed (640 wide), or 360 wide for 9:16 |
| What a revision broke | `corte snapshot save Film.ts --scene <shot> --frames ...` before an edit, `corte snapshot check Film.ts --json` after | Frames approved by their shot and their frame in it, drawn again and compared pixel by pixel: changed ones with the box of the change and a picture of it, and missing ones when a shot is gone or shorter. Approve what a note meant to change with `save` again |
| Where a thing moves | `corte motion Film.ts --view Ball [--scene <shot>] --output out/paths.png` | Every frame of the run, read rather than drawn: each instance's path with its box, center and speed, where it enters or leaves the frame, every cut, and every jump, a step (or two in a row, as a thing gone for one frame and back) far longer than the steps either side; an ease, however fast, isn't one. A cut ends a path, so it's never a jump. `--output` draws the paths over the run's first frame; look at it. With `--every 4` it's quicker and says what it can't be sure of |
| What a recording shows, and when | `corte find screen.mp4 --text "Allow once"`, `corte find screen.mp4 --changes --region 0,0,470,1040`; through the film, `corte find Film.ts --footage Screen --text "Allow once"` | A video's pixels a film can't name: each place the words show, from when to when, and their box; each run of frames a region changes in, how much, where, darker or lighter after; and the rate its frames really came at, which a recorder's header may not say. On a file, in its own time and pixels, which `clip.at` and `--region` take; through a film, the film's frames that show it and the box there, checked on the frames as drawn, so a card over it hides it. Measure overlays and cuts with it rather than by eye |
| One part up close | `corte frame Film.ts --at <frame> --focus Hand --output out/hand.png` | The frame cropped round a view, wherever it moved, and scaled up: joints, gaps and edges you'd miss at full size. `--json`'s `views` gives each view's box, to measure a gap without guessing |
| Where to put a thing | `corte frame Film.ts --at <frame> --grid [--focus Hand] --output out/grid.png` | The frame's own coordinates over it, a line every round number of pixels with its number, over a crop too: read where a hat, a glove or a caption should go before the first try, not after the third. `--json`'s `grid.step` is the spacing |
| A shape inside a drawing | `corte find assets/clac-show.svg --point 2000,1200 --json` | The shapes a traced or drawn SVG has under a point, top first: each one's number in the order it's drawn, its id and groups when the file names them, its fill, whether the point is on its fill or its stroke, its `box` and `d`, its outline in the drawing's pixels. A picture drawn at the drawing's size and clipped to that `d` fills the shape to its edge, under whatever the drawing draws over it. Ask at a point or two to tell "the frame's inside" from the ink round it |
| Positions and sizes | `corte inspect Film.ts --at <frame> --json` | Font sizes, positions against the safe margins, what's off frame; its `layout` gives each node's box in the frame, the size text is drawn at, and what doesn't fit its box |
| Timing of sound | `corte timeline Film.ts` | Every shot, sound and line with its frames, and the warnings |
| What a render would stop at, and what doesn't fit | `corte check Film.ts --safe-area 0.05` (`0.15,0.18,0.35,0.11` at 9:16) | Every font, image, video and source a frame draws that the assets don't declare, every frame that fails to build, text and boxes that overflow, text cut by the edge, the safe area or its texture's edge, characters a font lacks, and an SVG's text in a font the film doesn't have, all at once. Run it before any look by eye, fix what it names, and run it again until it's clean |
| The whole film at a glance | `ffmpeg -i out/film.mp4 -vf "fps=1/2,scale=320:-2,tile=8x9" -frames:v 1 out/whole.png` | A frame every two seconds: does each section look different from the last? |
| Frame by frame, past 24 | `ffmpeg -i out/film.mp4 -vf "select='between(n,120,151)',scale=320:-2,tile=8x4" -frames:v 1 out/dense.png` | 32 frames in a row, for motion that pops or a cut that jumps |

`corte strip` labels each frame with its shot, its frame in the shot and its time. Always look at
the image after writing it: a sheet you wrote and didn't read checks nothing. When a sheet looks
right, also check a frame that is between two of its frames: motion that looks fine at key poses
can still pop.

## Seeing rhythm, motion and sound

Stills and scripts favor films made of words: a review from them alone under-rates a film that
lives on movement and music. So once there is a render, measure it with this skill's
`scripts/rhythm.py` (in a project, `.agents/skills/corte/scripts/rhythm.py`):

```sh
bunx corte timeline Film.ts --json > out/timeline.json
uv run --script .agents/skills/corte/scripts/rhythm.py out/film.mp4 out/rhythm --timeline out/timeline.json --bpm 120
```

It writes `rhythm.md` (a summary, one digit a second for motion, cuts, loudness, onsets and
intensity, flags, and a row a second with the shot's name) and `rhythm.png` (thumbnails, a
motiongram with the cuts, loudness with the beats, and the intensity curve). Read both:

- **The intensity curve** is the film's shape. A story rises to its climax; a trip rises in
  stages to its peak and lands; a flat line is a film that doesn't build. Compare it with the
  shape the script intended.
- **Cuts on beats** against the chance rate it prints next to them: a film cut on the music shows
  far more than chance. Pass the film's own grid (`--bpm`, `--beat0`, or `--beats` with every
  beat's time when the tempo changes): beat trackers guess badly when it does.
- **Flags**: static stretches, black frames, silences, sudden drops, clipping, long and flash
  shots, cuts that miss the beat, a planned cut the picture doesn't show (two shots that look
  alike), flashing past three times a second.
- **Picture and sound**: whether motion follows the onsets, and loudness follows activity.

Without uv, a single image of the film's color, motion and waveform comes from FFmpeg alone
(`N` is the duration in tenths of a second):

```sh
ffmpeg -i out/film.mp4 -filter_complex "[0:v]fps=10,scale=160:90,split[a][b];[a]scale=1:90:flags=area,tile=${N}x1,scale=1600:90:flags=neighbor[bar];[b]tblend=all_mode=difference,eq=contrast=4,scale=1:90:flags=area,tile=${N}x1,scale=1600:90:flags=neighbor,format=gray[mot];[0:a]showwavespic=s=1600x120:colors=white:scale=sqrt[wav];[bar][mot][wav]vstack=3,format=rgb24" -frames:v 1 out/strip.png
```

## The checklists

Read these against the sheets. Each failure becomes a note with its frame.

**Story**
- The first second shows something specific and moving, and frame 0 works as a thumbnail.
- Each shot shows one idea, and you can say it in a sentence.
- Something changes every two to four seconds: a new fact, a turn, a reveal, a cut.
- The end lands: the button, the reveal or the call to action, then the end card held.

**Picture**
- One focal point per frame. Squint at the sheet: the brightest, largest or most saturated thing
  is the one that matters.
- Nothing that must be read is outside the safe margins of `look.ts`, or under a platform's buttons
  in vertical video.
- Every color is one of `look.ts`'s. Every face and size is one of its type sizes.
- Text contrasts with what's behind it, at every frame the text shows, not only where it lands.
- Shots look like one film: the same palette, faces, line weights and motion.
- A drawn character holds together at every pose. Crop each part with `corte frame --focus` at
  the poses its shot holds and between them, and compare each crop with the character's model
  sheet or reference: which side of a hand the thumb and palm show, joints, where a limb meets a
  shoe or a body, a held thing inside the hand, and what is in front of what where parts overlap.
  A full frame hides all of these.

**Motion**
- Entrances are staggered with a reason, not all at once and not in a metronome row.
- Things that arrive ease out; things that leave ease in, and leave faster than they came.
- A title that landed holds dead still. Nothing drifts unless drifting is the idea.
- One hero move per shot, and the eye knows where to look before it starts.
- No animation is cut off by the end of its shot.
- Overshoot and shake only where something hits.

**Text**
- Every on-screen line holds at least half a second plus a third of a second a word.
- No line longer than about six words in motion graphics, or 42 characters in a subtitle.
- No typos, no orphaned single word on a line, no text the narration reads out word for word.

**Sound** (from `corte timeline` and the script, since you can't hear it)
- Every visible hit has an effect on its frame, and every effect has something to see.
- No voices overlap unless the script means them to; no line is cut by its shot's end.
- Every beat the script holds is as long as it meant, in `corte timeline`'s `silences`: half a
  second before a new idea, a full second after a punchline or a reveal.
- The music stands under the voices (a film ducks music and ambience under every line, and
  `corte listen` measures each line's margin), changes where the story changes, and
  stops or drops before the punchline.

**Shape**
- The intensity curve has the shape the film wants, and the peak is where the script put it.
- Each section brings a look or a sound not seen before; no stretch repeats the last one.
- The cuts the music wants land on beats; the ones that don't, mean to.

**Delivery**
- The film is the length the brief asked for, and the format the platform wants.
- Captions are burned in for silent autoplay, or exported, as the brief says.
- `assets/CREDITS.md` covers every file the film didn't make, and synthetic voices are disclosed.

## Verifying audio you can't hear

- `corte listen Film.ts --loudness -14` measures the mix as it's delivered: its loudness and true
  peak, and how far each line stands over what plays under it, with warnings.
- `corte timeline Film.ts` lists every sound with the frames it plays, lines at the length they
  were said, and warnings: a voice that starts a line before its last one ends, a sound that
  starts before the film or plays past its end. Music and ambience are left out of that last one,
  since a bed is cut by the end on purpose: a button or a sting with the `music` role that rings
  past the end is yours to see in the list.
- Write the mix alone and measure it: `bun soundtrack.ts out/mix.wav`, then
  `ffmpeg -hide_banner -i out/mix.wav -af ebur128=peak=true -f null - 2>&1 | tail -12` for its
  integrated loudness (LUFS) and true peak. See `sound.md` for the targets.
- Look for silence and spikes second by second: the same filter prints the momentary loudness
  (`M:`) every tenth of a second, so
  `ffmpeg -nostats -i out/mix.wav -af ebur128 -f null - 2>&1 | grep -E ' t: *[0-9]' | awk 'NR % 10 == 0'`
  gives one line a second. A stretch far below the rest (−40 LUFS or lower) is silence; a jump
  of 10 LU or more from one second to the next is a spike. Compare both against the script: a
  silence before a punchline is meant, one in the middle of a line isn't.
- Then ask the user to listen, with specific questions: is every line clear over the music? Does
  the hit at 0:12 land? Is anything too loud?

## Verifying the rendered file

```sh
ffprobe -v error -show_entries format=duration:stream=codec_name,width,height,r_frame_rate -of compact out/film.mp4
ffmpeg -v error -i out/film.mp4 -f null -                    # decodes end to end: no output means no errors
ffmpeg -v error -ss 0 -i out/film.mp4 -frames:v 1 out/first.png   # the thumbnail, as the file has it
```

- Duration matches `corte timeline`'s frame count divided by fps.
- There is an audio stream (unless the film is silent on purpose), and its loudness is on target.
- The first frame is a good thumbnail.
- Render to a new file name, or check the file's time, so you never review a stale render.

## Where a render's time went

`corte render --json` says where the time went in the render it just did, so a slow film needs no
second render to find its slow part:

- `scenes`: each shot drawn, in the order it plays, with its `frames`, its `fps` (how fast they
  came, as one process draws them, so with `--processes` each process's rate), and what a frame
  cost, `sceneMsPerFrame` building it and `rasterMsPerFrame` drawing its pixels, with their totals.
  The shot with the lowest `fps` is the slow one; whichever of the two costs is larger is where to
  look. Building is views and timeline (TypeScript on one thread); raster is drawing, pixel
  sources, shaders and 3D included. With many frames in flight, a frame's costs are how long it
  took, the wait for a free rasterizer included, so they add up to more than the render took:
  compare them with each other, not with the clock.
- In each shot, `coresBusy`: how many cores its process kept busy while its frames came, every
  thread's CPU (`cpuSeconds`) over its `seconds`; and `rssMiB`, the most memory the process held
  meanwhile. A slow shot with about one core busy is waiting on one thread: TypeScript, such as a
  pixel source that draws on the main thread, and `--processes` speeds it up. One with many busy
  is using the machine already. One with few busy and a large raster cost is waiting on the GPU.
  At the top, `cpuSeconds`, `coresBusy` of `cores` and `peakRssMiB` say the same of the whole
  render; with `--processes`, the parts' added up.
- In each shot, `parts`: what drawing a frame was made of, in milliseconds a frame, the longest
  first: each `source` by `name` (`Pixels.source`, 3D and shaders included), `filters` by `name`
  (a layer's, corte's own and the film's, in TypeScript), `footage` by asset (frames of video decoded), `svg` (the frame written for the
  rasterizer: text and paths laid out, in TypeScript) and `raster` (the rasterizer drawing it, off
  the main thread). The longest part is what to make cheaper: a source drawn at a lower resolution
  or cached, a filter on a smaller layer, footage scaled down before it's declared. At the top,
  `parts` adds them up for the whole render, and `prepareParts` says the same of preparing:
  `modules`, `fonts`, `video`, `sound`, `source` (a source made ready), `timeline` (a film's
  timeline run), `voices` (its lines spoken) and `footage`.
- `slowestFrames`: the frames that took the most work, each with its `frame` in the film, its
  `scene`, the two costs, its `parts` and its `contents`: what it draws, counted (nodes, shapes,
  texts, images, videos, each source with the pixels it fills, blurs and the widest, shadows,
  masks, layers and their filters, blends). Look at one with `corte frame Film.ts --at <frame>`.
  Compare it with its shot's per-frame costs first: the first frames a process or a shot draws pay
  for warming up, so on a light film they top the list without being the problem. While a source
  drawn in TypeScript holds the main thread, the other frames in flight wait, and their wait shows
  as scene or raster time they didn't spend: trust a shot's `fps` and its `parts` over one frame's
  split.
- `bitrateKbps` and `bytes` on each scene: what its frames weigh in the written file, read back
  with ffprobe (not for a WebM, whose alpha ffprobe can't weigh). A shot of grain, noise, rain or fast detail takes many more bits than a still one;
  when the file is too big, or a platform's bitrate cap would blur it, this names the shot to calm.
- `slowestFrameAlone`: once the render is done, the slowest shot's slowest frame drawn again alone,
  warm, three times: its building, its drawing and its `parts`, the middle run's, without the wait
  of a render, its sources drawn on the main thread as `corte frame --measure` draws them. This is
  what the frame costs.
- `findings`: what the measures show, each with a `code`, a `message` and, when there's one, the
  command to run `next`. `one_thread`: a shot that took a fifth of the drawing or more kept under
  1.5 cores busy, so it waits on one thread or on the GPU; `next` renders again in processes, which
  helps views and sources given `prepare`, drawn on one thread a process (run it, and compare). `slow_frame`: what `slowestFrameAlone`
  found, and the `corte frame … --measure` that measures it again. `memory_grows`: memory that
  kept growing over the second half of a process's frames, likely a cache in a source that keeps
  every frame. `preparing`: preparing took much of the render, and what most of it was.

To make a slow frame cheaper, measure it alone before and after each change:
`corte frame Film.ts --at <frame> --output out/slow.png --measure --json` gives its `measure`, with
`sceneMs`, `rasterMs` and `parts`, in a few seconds instead of a render.

At a terminal the card shows the same: a row per shot with its rate, a bar of a frame's cost,
building in magenta and raster in cyan, and the cores it kept busy, then the slowest frames, the
CPU and the memory.
