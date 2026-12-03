# How a corte film is laid out

The structure every corte film so far has converged on, and what `templates/film/` starts you with.

## Contents

- The folder
- Starting from the template
- One clock: the beat grid
- When the voice sets the pace
- Shots as parts
- Rendering a long film
- The plan folder
- Credits

## The folder

```text
<film>/
  Film.ts        the default export: Sequence.make, the assets, the captions
  timeline.ts    fps, size, the tempo map, the shot list (bars, tempo, board frame, transition), the beat
  look.ts        palette, type keys and sizes, safe margins, Ctx and Part, shared drawing
  script.ts      every line and sound effect, shot by shot, with cue ids
  score.ts       the music: a file you may use, or one synthesized on the grid
  shots.ts       the shots, as Part functions (split into one file per act when it grows)
  soundtrack.ts  writes the mixed sound alone, for render.sh
  render.sh      renders scenes in parallel and joins them, for long films cut on hard cuts
  animatic.sh    one still per shot over the whole soundtrack: the timing, in seconds
  assets/
    fonts/       TTF or OTF faces, each with its license (OFL.txt)
    images/ models/ video/
    CREDITS.md   where every asset came from, and its license
  plan/          brief, room, script, boards, review: see below
```

Keep one file per concern. When a film passes about 300 lines in a file, split shots by act
(`opening.ts`, `middle.ts`, `finale.ts`) the way the corte examples do.

## Starting from the template

1. Copy `templates/film/` from this skill to where the film lives: a folder of the user's
   project, or `examples/<name>/` inside the corte repository. Its shots are placeholders with a
   magenta tag that show the mechanics (cues, the beat, a callback), not a look: none of them
   should survive into the film.
2. Download the faces you chose into `assets/fonts/` (see `tools.md`) and point the keys in
   `Film.ts` at them. Two keys can't name the same face: corte refuses it.
3. Run `bunx corte strip Film.ts --samples 8 --output out/first.png` and look at the sheet. Lines
   with `Speech.say` need a speech model: `bunx corte install speech kokoro` and
   `bun add onnxruntime-node phonemizer`. Until then, comment the lines out and keep the cues as
   declared moments (`cues: { setup: 6 }` on the shot).
4. Set the shot list, the tempo map and the lines from the script; run `./animatic.sh` for the
   timing; then replace the placeholder shots and the score one shot at a time, checking each.

## One clock: the beat grid

Music and picture share one clock, a tempo map. With `fps` 30 and 120 BPM a beat is 15 frames and
a bar 60, and every shot lasts whole bars at the tempo in effect, so every cut lands on a downbeat.
A shot with a `bpm` changes the tempo from there on. Shots read the beat with `beatAt(frame)` and
`pulse(frame)` (pass them the film's frame, `Moment.toFrame(now.at, now.fps)`), and the score reads
the same map. `timeline.ts` keeps
the list:

```ts
export const shots = [
  { name: "pampa", bars: 6, bpm: 120 },
  { name: "cube", bars: 4, board: 40 },
  { name: "trip", bars: 8, bpm: 150 },             // the tempo rises with the trip
  { name: "peak", bars: 8, bpm: 180 },
  { name: "comedown", bars: 4, bpm: 90, transition: { kind: "fade", durationInFrames: 20 } },
] as const
```

`beats()` lists every beat in seconds, for the rhythm report's `--beats`:
`bun -e 'import { beats } from "./timeline.ts"; console.log(JSON.stringify(beats()))' > out/beats.json`.

- Frames a beat: `fps * 60 / bpm`. At 30 fps: 100 BPM is 18, 120 is 15, 90 is 20. For a tempo
  that doesn't divide evenly (128 BPM is 14.06 frames), the template rounds each cut to the
  nearest frame, which no one can hear.
- A transition overlaps the end of the previous shot, so that shot's length adds the next
  transition (`lengthOf` does it). The next shot still starts on its bar line.
- Inside a shot, put hits on beats: with `const at = Moment.toFrame(now.at, now.fps)`, `pulse(at)`
  peaks on every beat and `beatAt(at).downbeat` says when a bar starts. Accents, text
  landing and camera moves that fall on the grid feel edited; ones a few frames off feel sloppy.
- Using a track you were given: find its BPM (it is often in the file name or metadata; otherwise
  count beats over 30 seconds) and the frame of its first downbeat, then offset the grid by it.
- Shot lengths in bars also make the edit legible as a list: you can see a 2-bar shot is a
  punch and an 8-bar one is a scene that has to earn it.

## When the voice sets the pace

A film led by its narration can't be cut on bars alone, because each line lasts as long as it
takes to say. Then:

1. Write `script.ts` first, every line with an `id`, chained with `after` and `gap`.
2. Run `bunx corte timeline Film.ts`. It says each line at its real length and lists every cue.
3. Make each shot as long as its lines plus room to breathe: half a second before a new idea,
   a full second after a punchline or a reveal. Round up to whole bars if there is music.
4. Inside shots, animate from `Video.cue(now, "id").start` and `.end`, never from frame numbers
   you counted, and open a window there with `Video.during(h, { key, from: cue.start }, ...)`. When
   a line changes, its picture and sounds move with it.
5. Run `timeline` again after every script change: it warns about voices that overlap and lines
   cut off by the end of their shot.

## Building a long film

- **Build the peak first**, or the riskiest shot, as a proof: if it doesn't work, the film
  doesn't, and you find out before spending the time on the opening. Then build in story order.
- **Split by act**: past a minute, split the shots into act files (`opening.ts`, `trip.ts`,
  `landing.ts`), and, if you can start subagents, give each act to a builder that shares
  `look.ts`, `timeline.ts` and the motif, and works only in its act's files. You review every
  act's sheets and keep the joins.
- **Iterate cheap**: `strip` with `--backend skia-cpu`, `resolution` below 1 on heavy pixel
  sources and 3D while you work, the animatic for timing, full renders only at the gates.
- **Snapshot at each gate**: commit, or copy the film's folder, so a rejected change can be undone.

## Shots as parts

The template's shots are `Part` functions named in CapitalCase, `Hook: Part = (h, now, ctx) => …`, drawn by one
`Video.view` per shot in `Film.ts`. That view reads the shot's moment from `Video.Time` and the
font metrics from `Video.Fonts`. `now` is the moment: `now.frame` counts from the shot's start,
`now.at` is the same instant in the whole film, a `Moment` (`Moment.toFrame(now.at, now.fps)` is
the film's frame), and `Video.cue(now, "id")` is one of its cues. `Ctx` carries what a
shot needs besides its moment: the font metrics, other shots, and anything else every shot shares.
Add to `Ctx` rather than reaching for module state: frames are drawn in any order on many cores.

A stretch of a shot that starts later, such as a title on its cue or a panel after the reveal, goes
in a window: `Video.during(h, { key, from, durationInFrames }, (now) => ...)` draws only inside
its frames, and there `now` counts from its start. It reads better than `frame < at ? [] : [...]`
and `frame - at` sums, and stays right when the shot is drawn at another moment.

Helpers that two shots share go in `look.ts`. A helper that draws (a stamp, a lower third, a
card) is a view function: CapitalCase, `h` first, and returning its builder unannotated, so any
shot can call it and chain on what it returns.

## Rendering a long film

`bunx corte render Film.ts --output out/film.mp4` renders frames in parallel, one per core. A film
longer than about a minute, or heavy with 3D or images, renders faster scene by scene, several
scenes at once, joined without encoding again, with one soundtrack laid under the joined picture.
The template's `render.sh` does that (`./render.sh out/film.mp4 4`), with `soundtrack.ts` writing
the mixed sound alone through `Movie.soundtrack`.

Joining scene renders end to end is exact only when shots meet on hard cuts: a transition's
frames belong to both shots it joins, so joined renders would play them twice. With transitions,
render the film in one command. `render.sh` runs `corte timeline` first, which says every line
once and caches the takes, so the parallel renders don't all synthesize the same lines.

## The plan folder

Keep the film's decisions next to its code, so the user (or the next session) can pick it up:

| File | Holds |
|---|---|
| `plan/brief.md` | The brief: goal, audience, platform and format, length, tone, must-haves, assets, language |
| `plan/room.md` | Every pitch, the judge's scores and notes, and why the winner won |
| `plan/script.md` | The script as a table of shots: time, picture, voice, text on screen, sound |
| `plan/boards.md` | The storyboard: a still per shot, with its sheet path and what it must show |
| `plan/review.md` | Each review pass: what was checked, what failed, what changed |

## Credits

`assets/CREDITS.md` lists every file the film didn't make itself: what it is, where it came from
(URL), its author and license, and what was changed. Fonts keep their license text beside them.
If the film uses Supertonic voices, the credits say the voices are machine-generated. Generated
images say which tool made them.
