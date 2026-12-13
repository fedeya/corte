# How a corte film is laid out

The structure every corte film so far has converged on, and what `corte new --template film`
starts you with (the skill's `templates/film/`).

## Contents

- The folder
- Starting from the template
- One clock: the beat grid
- When the voice sets the pace
- Shots as views
- Rendering a long film
- Rendering a revision
- Credits

## The folder

```text
<film>/
  Film.ts        the default export: Film.make, the default font, the timeline, the captions, the cast
  timeline.ts    fps, size, the tempo map, the shot list (bars, tempo, key poses in seconds)
  look.ts        palette, type keys and sizes, safe margins, pulse(), shared drawing
  script.ts      the voices and their cast, and each shot's script: its lines and sounds, and the marks it returns
  score.ts       the music: each shot's section, played on the film's beat lines, or a file you may use
  shots.ts       the shots, as views that take their marks as props (one file per act when it grows)
  animatic.sh    each shot's key poses, each held until the next, over the whole soundtrack: the timing and staging
  assets/
    fonts/       TTF, OTF, WOFF or WOFF2 faces not on Google Fonts, each with its license (OFL.txt)
    images/ models/ video/
    CREDITS.md   where every asset came from, and its license
  plan/          the decisions behind the film, when the corte-director skill planned it
  studio/        the directions, pilots and screening room the corte-director skill explored
```

Keep one file per concern once a film grows beyond a single shot. A short single-shot or minimal
piece can live cleanly in `Film.ts` alone; when a multi-shot film passes about 300 lines in a file,
split shots by act (`opening.ts`, `middle.ts`, `finale.ts`) the way the corte examples do.

## Starting from the template

1. `bunx --package corte-video corte new my-film --template film --json` writes the template into a
   new project, with its dependencies (the narrator's included) and the `corte` skill, then
   `bunx corte install speech kokoro` downloads the narrator's voice: without it the film fails
   with an `UnsaidError` that says what to install. Inside the corte repository, copy
   `templates/film/` to `examples/<name>/` instead. Its shots are placeholders with a magenta tag
   that show the mechanics (marks, the beat, a callback), not a look: none of them should survive
   into the film.
2. Set the faces you chose in `look.ts`: `GoogleFonts.<Family>({ weight })` for a Google family,
   which corte downloads once into its cache, or `Assets.font(name, url)` for a file in
   `assets/fonts/` (see `tools.md`). Two names can't hold the same face: corte refuses it.
3. Run `bunx corte strip Film.ts --samples 8 --output out/first.png` and look at the sheet.
4. Set the shot list, the tempo map and the lines from the script, and each shot's key `poses`;
   run `bun run animatic` for the timing and the staging; then replace the placeholder shots and
   the score one shot at a time, checking each.

## One clock: the beat grid

Music and picture share one clock, a tempo map. At 120 BPM a beat is half a second and a bar two
seconds, and every shot lasts whole bars at the tempo in effect, so every cut lands on a downbeat.
`timeline.ts` keeps the list; a shot with a `bpm` changes the tempo from there on:

```ts
export const shots = [
  { name: "Pampa", bars: 6, bpm: 120 },
  { name: "Cube", bars: 4, poses: [0.5, 2.4] },
  { name: "Trip", bars: 8, bpm: 150 },             // the tempo rises with the trip
  { name: "Peak", bars: 8, bpm: 180 },
  { name: "Comedown", bars: 4, bpm: 90 },
] as const
```

`Film.ts` plays it: before each shot it sets the shot's `bpm` with `Tempo.set`, and gives the shot
a length of exactly its bars, `Film.shot(View, script, { length: yield* Tempo.bars(bars) })` (the
template's `forBars`). A length in bars is the tempo's when it's computed, so set the tempo first.
The score plays on the same grid: each shot forks its section, which plays on `Tempo.lines("beat")`
and `Tempo.lines("bar")` while the shot runs, so a bar of music is a bar of the film at any tempo
and nothing is counted in seconds (the template's `scored` and `section`). Shots read the beat from the cut:
`pulse(h.reads.cut, now)` peaks on every beat, and `Cut.beat(h.reads.cut, now.at)` says which beat
of which bar a moment is on.

`corte rhythm Film.ts out/film.mp4` reads the same grid from the film, and says which cuts and
hits land on it.

- Seconds a beat: `60 / bpm`. 100 BPM is 0.6, 120 is 0.5, 90 is 0.667. A tempo whose beat isn't a
  whole number of frames (128 BPM at 30 fps is 14.06) keeps its moments exact, in flicks, and each
  cut is on the frame its moment falls in, where what starts with the shot is heard too. That's for
  planning: a view counts from the beat's line, `{ start: beat.from, length: "0.2 seconds" }`, never
  from the bpm.
- **A script longer than its shot's bars fails the layout** with `ShotOverrunError`, which says by
  how much and which lines run past: give the shot another bar or the script fewer words. A shot of
  exactly its bars never moves the cuts after it; one of `length: { atLeast }` does, and
  `corte timeline` says by how much it ran over. Without `length`, a shot lasts as long as its
  script, and every cut after it moves with it.
- A transition, `transition: Transition.fade(over)` beside its shot in `Film.ts`, is centred on its cut, so the
  film keeps its length and the next shot still starts on its bar line.
- Inside a shot cut to a beat grid, align accents, reveals, and camera moves intentionally to the
  grid (on beats or deliberate syncopations); accidental drift by a few frames feels imprecise.
- Using a track you were given: find its BPM (it is often in the file name or metadata; otherwise
  count beats over 30 seconds) and where its first downbeat is, in seconds, then play it from
  there on a bar line, `Sound.play(track, { from: "0.42 seconds" })`.
- Shot lengths in bars also make the edit legible as a list: you can see a 2-bar shot is a
  punch and an 8-bar one is a scene that has to earn it.

## When the voice sets the pace

A film led by its narration can't be cut on bars alone, because each line lasts as long as it
takes to say. In film time that is what happens anyway: a line waits until it's said, so a shot
that says its lines lasts as long as they do. Then:

1. Write each shot's script in `script.ts` first: its lines, the pauses between them,
   `Effect.sleep`, and the sounds, and return the marks its picture keys to.
2. Run `bunx corte timeline Film.ts`. It says each line at its real length and shows where each
   shot starts and ends.
3. Give each shot breathing room that matches its tone (for example, ~0.3–0.5 s before a new idea
   or ~0.5–1.0 s after a reveal, or tighter/longer as the brief dictates). Leave its `length` out,
   so it lasts as long as its script. With music, end the script on the next bar line instead,
   `Tempo.next("bar")`. For "the first downbeat at least half a bar after the line", sleep half a
   bar, `Effect.sleep(yield* Tempo.bars(0.5))`, then `Tempo.next("bar", { orNow: true })`, which
   takes a downbeat it's already on.
4. Inside shots, animate from the marks,
   `Animation.progress(now, { start: change.start, length: "0.4 seconds" })` and
   `Animation.progress(now, line)`, never from times you counted. When a line changes, its picture
   and sounds move with it.
5. Run `timeline` again after every script change: it warns about a voice that starts a line
   before its last one ends.
6. Score it without knowing its length: the template's `score()` is as long as a film cut on bars,
   and this one is as long as its lines. Write a loop a bar or two long that repeats seamlessly
   and start it in the timeline before the first shot, `yield* Sound.loop(bed, { gain })`: it
   plays under every shot until the film ends. Give a shot its own loop by starting it in the
   shot's program, which stops it at the cut. End on a button, a chord or a hit played in the last
   shot, `const ring = yield* Sound.play(button)`, and hold the shot until it rings out,
   `yield* Film.until(ring.end)`: music isn't warned about when the film's end cuts it.

## Building a long film

- **Build the peak first**, or the riskiest shot, as a proof: if it doesn't work, the film
  doesn't, and you find out before spending the time on the opening. Then build in story order.
- **Split by act**: past a minute, split the shots into act files (`opening.ts`, `trip.ts`,
  `landing.ts`), and, if you can start subagents, give each act to a builder that shares
  `look.ts`, `timeline.ts` and the motif, and works only in its act's files. You review every
  act's sheets and keep the joins.
- **Iterate cheap**: `strip`, `resolution` below 1 on heavy pixel
  sources and 3D while you work, the animatic for timing, full renders only at the gates.
- **Snapshot at each gate**: commit, or copy the film's folder, so a rejected change can be undone.

## Shots as views

Each shot is a `Video.view` in `shots.ts`, named as the shot is, whose props are what its script
returns: `props: Schema.Struct({ setup: Moment.Range, change: Moment.Range })`. It reads its moment
from `Video.Time`, and the cut from `Cut.Cut` when it keeps time with the beat or draws another shot.
`now` is the moment: `now.age` is seconds since the shot's start, `now.remaining` seconds until its
end, and `now.at` is the same instant in the whole film, a `Moment`, which the marks are too. Anything else every shot shares (the fonts'
metrics, a mesh, data) is read from an owner, `reads: { fonts: Video.Fonts }`, or passed as props,
never kept in module state: frames are drawn in any order on many cores.

A stretch of a shot that starts later, such as a panel after the reveal, goes in a window:
`Video.during(h, { start: reveal, length: "2 seconds" }, (now) => ...)` draws only while it's open,
and there `now.age` counts from its start; a line passes whole, `Video.during(h, line, …)`, and is
drawn on every frame the line is heard in. A window is `{ start, end }`, `{ start, length }`,
`{ end, length }` or `{ last }`, its edges marks or spans into the shot (`"2 seconds"`). It reads
better than an `if` on the time and a subtraction, and stays right when the shot is drawn at
another moment. Something that moves from a mark needs no `during`:
`Animation.progress(now, { start: mark, length: "0.4 seconds" }, { easing: Easing.backOut })` is 0
until the mark, and its easing is what runs past the end and comes back.

Helpers that two shots share go in `look.ts`. A helper that draws (a stamp, a lower third, a
card) is a view function: CapitalCase, `h` first, and returning its builder unannotated, so any
shot can call it and chain on what it returns.

## Rendering a long film

`bunx corte render Film.ts --output out/film.mp4` chooses parallelism from cores, available memory,
frame size and whether the render is incremental. See `concurrency` in `--json` for the value per
process. A slow source of pixels draws on worker threads, with the data its `load` made sent once (`sourcesOnThreads` in
`--json`; one a thread couldn't draw is in `sourcesOnMainThread`, with its reason). A film whose views are costly to build in
TypeScript renders faster in several processes, `--processes 4`, each its share of the frames, joined without encoding again.
After a change, `--incremental` draws again only the frames it changed (Rendering a revision, below),
so a long film never has to be cut into parts by hand and joined. `--shot <key>` or
`--range 1s:3.5s` renders a part to look at, and `--output out/mix.wav` the sound alone, mixed as
the movie would carry it, in a fraction of the time.

## Rendering a revision

After a note, `bunx corte render Film.ts --output out/film-v2.mp4 --incremental` draws and encodes only
what the note changed. An `--incremental` render keeps in corte's cache the frames it draws and the
stretches of movie it encodes. The next one keys every frame first. It joins each stretch whose
frames are all the same as a kept one's, as it was encoded, and reads back the other frames it has.
Only the rest is drawn and encoded. A frame is the same when what it's drawn from is: its scene as the
renderer sees it, the bytes of the images it shows and of the fonts its text is set in, its size,
its background and the renderer, never its frame number or its file name. So lowering the music,
changing one shot's title or cutting a shot early leaves the other frames to the cache, a shot moved
later included. A frame a transition blends draws again when either side changes. The sound is mixed
again every time. A frame with a source of pixels, 3D or a video clip keeps what each gave it: it's
reused only if each, asked again, gives the same, which costs a fraction of drawing the frame. A
source must be a pure function of its params, as `Pixels.source` asks: one that isn't draws its
frames again every time. A source that draws from inputs, such as a scene on a screen in 3D, draws
its frames every time.

The movie is cut into stretches of one to six seconds, at each shot's start and where its frames
say, so a stretch an edit moves is found again; each starts on a keyframe of its own. The frames are
the ones a clean render draws, encoded the same way, but the file isn't a plain render's byte for
byte. A GIF reuses frames only. With `--processes` each process can reuse segments in its share.
For a program, use `Movie.render(prepared, { output, incremental: true, processes: 4 })`.
`Movie.open(file)` prepares a file for parallel scene drawing with Skia. In-memory films and
films with `Film.provide` keep their scene functions in the caller and split encoding.

`incremental` in `--json` says how many frames were reused (`rasterizationsAvoided`): in stretches joined
as they were kept (`segments.framesReused`) or read back (`hits`). It also says how many were drawn
(`misses`), how many had a source or video that gave otherwise (`changed`), and how big the cache is.
The cache keeps 8 GiB of frames and 2 GiB of stretches, those read longest ago dropped first. A first
`--incremental` render costs about a tenth more than a plain one, writing for the next; so render with
`--incremental` from the first render of a film you expect to revise. Cuadro, 86 seconds of 3D, video and
grain, renders in 124 s, again unchanged in 9 s, and with one subtitle changed in 10 s. An unreadable
entry is made again, never shown. When the result matters, render the final cut once without
`--incremental`, or check approved frames with `corte snapshot check`.

## Credits

`assets/CREDITS.md` lists every file the film didn't make itself: what it is, where it came from
(URL), its author and license, and what was changed. Fonts keep their license text beside them.
If the film uses Supertonic voices, the credits say the voices are machine-generated. Generated
images say which tool made them.
