# Review: looking at a film you can't watch

You can't watch a video, but every frame of a corte film is a function, so you can look at any
of them, in any order, at any moment. This file says which frames to look at, what to look for,
how to hand the looking to fresh eyes, and how to check the file you deliver.

## Contents

- Which frames to look at
- Seeing rhythm, motion and sound
- The checklists
- The taste pass
- The reviewer
- Verifying audio you can't hear
- Verifying the rendered file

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
| One part up close | `corte frame Film.ts --at <frame> --focus Hand --output out/hand.png` | The frame cropped round a view, wherever it moved, and scaled up: joints, gaps and edges you'd miss at full size. `--json`'s `views` gives each view's box, to measure a gap without guessing |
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

## The taste pass

The checklists catch what's broken; they don't catch a film that is correct and dull. Last, read
the film against the taste file (`taste.md`), with the whole-film sheet and the rhythm report:

- Where is this film being safe? Name the shot.
- Does each section top the one before, or does it plateau?
- Is there one image, or one sequence, the person would describe to a friend?
- What would the person in the taste file say first?

Its notes are P1 when the film falls short of what the taste file loves, or does what it dislikes.

## The reviewer

Fresh eyes catch what the maker can't. If you can start a subagent, give the review to one that
didn't build the film, with this brief:

```text
You are reviewing a short film before it ships. You did not make it. Here is what it is for:
<plan/brief.md>. Here is its script: <plan/script.md>. Its boards: <paths to board sheets>.
Here are contact sheets of every shot and of every cut, labeled with shot, frame and time:
<paths to the PNGs>, a sheet of the whole film, and its rhythm report (rhythm.md and
rhythm.png): the shape of its motion, cuts and sound over time. Read every image and the report.
The taste of the person it's for: <taste.md>. You can't watch or hear the film: judge motion
and sound from the report, not from the stills alone.

Review it as a first-time viewer, then as a craftsperson, against these checklists:
<the checklists above>, and then as the person in the taste file.

Report notes, most severe first, each as: severity (P0 broken, wrong or illegible; P1 weak,
a viewer would notice; P2 polish), the shot and frame, what you see, and what would fix it.
Do not score the film. Do not praise. If a shot has no problems, say nothing about it. End
with the one change that would most improve the film.
```

Write the notes to `plan/review.md`, fix every P0 and P1, and run the review again on the shots
you changed. Two rounds is usual; stop when a round finds no P0 or P1.

Without subagents, do the same yourself in a separate pass: finish building, then read the
sheets cold against the checklists, writing notes before fixing anything.

## Verifying audio you can't hear

- `corte listen Film.ts` measures the mix: its loudness and true peak, and how far each line
  stands over what plays under it, with warnings.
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
