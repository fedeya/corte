---
name: corte
description: Writes, checks and renders videos in TypeScript with corte (Effect UI views drawn frame by frame, a timeline in film time, FFmpeg encoding). Use whenever the user wants a video, animation, motion graphic, explainer, launch or product video, ad, social clip, title card, music video, data story or any rendered MP4 made with corte, or asks to change, fix, check, speed up or render a corte film (Video.view, Film.composition, corte preview, corte render), even if they don't name corte. Covers starting a project from the film template, the API, design and motion that don't look generated, sound, voices, music, captions and 3D, and checking the result without watching or hearing it, in frames, contact sheets, motion paths, snapshots, loudness and its rhythm over time (corte rhythm). To develop an idea into a film first (competing pilots screened side by side, story reels, critique, the person's taste), pair it with the corte-director skill.
license: MIT
compatibility: Requires Bun, FFmpeg and the corte package. 3D (Space) draws on macOS, Linux (Vulkan) and Windows. Spoken lines need `corte install speech`.
metadata:
  version: "0.1.0"
---

# Making videos with corte

corte renders video from TypeScript. A film is `Film.composition`: its size and frame rate, its
assets, and a **timeline**, an Effect in film time where `yield*` is "then" and `Effect.sleep` a
pause. The timeline puts shots on screen, `Film.shot(View, program)`, plays sounds and says lines;
each shot is drawn by an Effect UI view (`h.group`, `h.rect`, `h.label`, …) and lasts as long as
its program, or a `length` it's given, `Film.shot(View, { length: "2 seconds" })` for one with
nothing to do. The `corte` command previews, renders, and shows you what you made as files you can
read: frames, contact sheets, motion paths, a timeline of every sound, the mix's loudness.

Run it as `bunx corte <command>` in a project, or `bun run corte <command>` inside the corte
repository. Read `references/corte-api.md` while writing code, `references/design.md` and
`references/motion.md` before designing, `references/sound.md` and `references/score.md` for
sound, and `references/review.md` before saying anything looks right.

## Three rules before anything else

### Plan before you write code

Don't open the template and start animating. First:

1. Pin down the brief, in `plan/brief.md` if the film will take more than one session: what it's
   for and who watches, what they should do or feel after, the platform (it sets the format and
   the length), the tone, and the assets that exist (logo, screenshots, footage, a voice, a
   track, brand colors). Ask for what is missing and matters, all in one message, in the user's
   language. **Never invent a fact** about a real product or person: names, numbers, quotes and
   URLs come from the user.
2. Defaults when not given: 1920×1080 at 30 fps, 1080×1920 for TikTok, Reels and Shorts; the
   user's language; a narrator only if the film wants one.
3. When the film is cut to music or to a voice, set the sound first: the tempo map or the lines
   set the timing of everything else (`references/project.md`).
4. Decide each shot's one idea, where its elements come from and how they change, and how it hands
   over to the next. A film should not look like a slideshow.

A film with a story, a trip or a world, anything over 45 seconds, or an idea the user wants
developed rather than built, is planned with the **corte-director** skill when it is installed:
its directors prove competing films in short pilots built with this skill, the user chooses one in
a screening room, and it grows into the film in story reels and cuts this skill builds.

### Defaults that make a film look generated

Each of these is fine as a choice. As a default, each marks a film as made without one:

- A fade up from black, a logo sting before anything happens, or a blank frame 0.
- Everything entering at once, or everything one after another at the same interval.
- Fade-and-slide-up on every element; linear easing; titles that keep drifting after they land.
- The whole frame zooming, shaking or flashing on every beat: sync small things to the beat, and
  change the whole frame only at a few cuts.
- A crossfade between every pair of shots.
- Centered white text on a flat dark background, shot after shot.
- Near-black with one acid accent; cream with a serif and terracotta; purple gradients.
- Vignette, grain or glow on everything, with no reason in the story.
- Inter, or whatever face came first, because nothing was chosen.
- All-caps labels over everything, rows of identical rounded cards, emoji as icons.
- Generic copy: "Introducing", "Unleash", "Seamless", three-word taglines. Write on-screen text
  the way a person would say it, and less of it.
- A film about the tool that made it, or a tour of what the tool can do. corte is how the film
  is made, never what it's about, unless the user asks for a film about corte.
- Narration that describes what the picture already shows (unless that is the joke).
- Music that never changes, or no sound at all.

The subject is where distinctive choices come from: its era, its materials, its vernacular, its
sounds. Before showing anything, look at a sheet and ask whether the film would still work for a
different subject with only the text changed. If it would, change the idea, not the colors.

### The film is its files

A film is TypeScript and its `assets/`: what plays when, how a voice keeps time with its picture,
the captions, the music and the mix. Keep it there, so a change to one shot moves everything
after it. Don't cut, join, retime or grade the film with FFmpeg after `corte render`, beyond the
delivery steps below (loudness, a smaller file for a platform's cap); measuring a file with
`ffprobe` is fine. If corte can't express something the user asked for, say what, and what comes
closest.

## Start a project

1. **Preflight**: `bunx --package corte-video corte doctor --json` lists Skia (which draws every
   frame: nothing renders without it), FFmpeg, the GPU (3D and shaders), each voice, the image generators that are ready, Blender and `uv` (for the outside
   tools in `references/tools.md`), and how to get what's missing. Don't plan what this machine can't build.
2. **Create the project**: `bunx --package corte-video corte new my-film --json`, then work in
   `my-film`. It installs the dependencies and the `corte` skill in the project, and leaves
   one animated shot in `Film.ts`. Open it with `bun run preview`. For a film with several shots,
   voices and music, start from the film template instead, `corte new my-film --template film --json`:
   a tempo map, scripts that return the marks their pictures key to, a narrator, a score on the
   beat, captions and an animatic, as magenta placeholders. `references/project.md` says what each
   file holds. Its `next` downloads the narrator's voice, `bunx corte install speech kokoro`.
4. `bunx corte strip Film.ts --samples 8 --output out/first.png`, and look at the sheet.

## The loop

After every edit:

1. `bunx tsc`, with the template's `tsconfig.json`: the types say what's wrong before a render
   does.
2. `bunx corte timeline Film.ts` after any change to the timeline or the lines: every shot, sound
   and line where it plays, at its real length, and warnings. Check structure and pacing here
   before looking at pixels.
3. `bunx corte check Film.ts --safe-area 0.05` (`0.15,0.18,0.35,0.11` at 9:16): every font,
   image, video, source or filter a frame draws that the assets don't declare, which a render would stop
   at, text that doesn't fit its box or holds still past the frame, the safe area or its texture's
   edge, characters its font lacks. Fix what it names and run it again until it's clean.
4. `bunx corte strip Film.ts --scene <shot> --frames <key poses> --output out/<shot>.png`, with
   the first frame, the anticipation, the hit, the settle and the last frame, and **read the
   PNG**. A sheet you wrote and didn't look at checks nothing.

Build the peak, or the riskiest shot, first, as a proof; then the rest in story order. Fix what a
sheet shows before the next shot. Once the film runs, start `bunx corte preview Film.ts` in the
background (it never exits) and give the user its URL. If they edit a file, keep their change and
build on it.

### Commands

| Command | Use it to |
|---|---|
| `new <directory> [--template film]` | Create a project, one animated shot or the film template, and install its dependencies and the `corte` skill |
| `doctor` | See what this machine can do, and how to get what's missing |
| `timeline` | List shots, transitions, sounds and lines with their frames, and warnings |
| `check [--safe-area]` | Find, without drawing, what a render would stop at and what doesn't fit |
| `strip --frames … \| --samples n` | A labeled contact sheet of up to 24 frames: the fastest review of motion |
| `frame --at … [--focus View] [--measure]` | One frame as PNG, or cropped round a view and scaled up, for joints, gaps and edges; `--measure` says what it takes to build and draw alone, and its parts |
| `motion --view Ball [--output paths.png]` | Where views move over a run of frames: paths, speeds, entrances, exits and jumps |
| `inspect --at … --json` | One frame's scene as the renderer sees it: boxes, font sizes, what's off frame |
| `snapshot save \| check \| forget` | Approve frames, then find what a revision changed, pixel by pixel |
| `listen` | The mix's loudness and true peak, how far each line stands over the music, the words heard |
| `rhythm Film.ts film.mp4` | A render's motion, cuts against the beat, loudness and intensity over time, and what's off |
| `find --text … \| --changes` | Where a text shows, or when a region of a render changes |
| `preview` | A live page that redraws on save, for the user to watch and hear |
| `render --output film.mp4 [--scene] [--range] [--loudness -14] [--processes n] [--incremental]` | Encode MP4, MOV or WebM (alpha), or GIF; `--incremental` draws and encodes a revision's changed frames only; `.wav` writes the sound alone, no frame drawn |
| `captions --output film.srt` | Subtitles as SRT or VTT |
| `install speech \| hearing \| reading \| skill` | Voices, the ears behind `listen`, the eyes behind `find --text`, or the skills, in this project |
| `generate image "<prompt>" \| images <plan>` | A picture, or a plan of several, from a generator on this machine (`references/tools.md`) |

Positions (`--at`, `--frames`, `--range`) are frames or moments: `45`, `1.6s`, `00:00:01:18`;
`--scene` makes them local to a shot, and `--nest <name>` works on one nest the film lays out.
Every command takes `--json` and then answers with one object on stdout: `ok` and what it made,
or `ok: false`, a `code`, and `next` (a command that fixes it) or `ask` (a question for the user,
then `retry`). Read that instead of the text. The full table, with every flag, is in
`references/corte-api.md`, The CLI.

## Writing the film

**Every frame is a pure function of its moment.** Frames render in any order, many at once. Never
read a clock, `Math.random()` or anything a previous frame left behind: use
`Animation.random(seed, ...keys)` and `Animation.noise(t, seed)`. An event is a **mark**, the
moment the timeline reached it, `Film.now`, which a shot's program returns as its view's props;
the view counts from it, `Video.since(now, mark)`, so when a line changes, its picture moves with
it. Voices (`Narrator.say`), sound effects (`Sound.*`, synthesized), sound files and music play
where the timeline is; a line lasts as long as its take and what follows waits for it.

Gotchas:

- Colors are `#RRGGBB` only. Transparency is `opacity`, on the node, group, stop or stroke.
- Fonts are values declared in `assets.fonts`, one face each: `GoogleFonts.Inter({ weight: 700 })`
  downloads once into corte's cache; `Assets.font("Brand", url)` is a **static** TTF, OTF, WOFF
  or WOFF2 file of your own (a variable font's measurements don't match what's drawn:
  `references/tools.md`). Set one with `.style({ font: Bold })`; the first declared is the
  default, and a film that declares none is set in Google's Inter. corte never reads system
  fonts. Text `y` is the baseline, not the top.
- Models come in as OBJ, glTF or GLB, Draco or meshopt compressed or not, with base-color
  textures in PNG, JPEG or WebP; KTX2 textures and morph targets don't load. Sound files are anything FFmpeg reads,
  declared in `assets.sounds` with `Assets.sound`.
- A sound isn't cut at its shot's end: a whoosh across a cut, a J or L cut, a tail that rings into
  the next shot only need the moment they start (`Sound.play(whoosh, { sync: "peak" })` at the
  start of the next shot peaks on the cut).
- A transition, `enter: { kind, over }`, is centred on its cut, half over each shot, and the film
  keeps its length: cuts stay on the grid. The incoming shot shows half of `over` before its
  program starts; `corte timeline` prints the frames it blends over.
- A shot is on screen from the frame its start falls in, and so is what starts with it: a sound
  on its first moment is heard on its first frame.
- A film finds each view, sound and voice by its name: make each once, as a value.
- A shot's view gets what its program returns as props, encoded with its Schema: return moments
  and small data, not big arrays a frame could compute.
- An animation longer than its shot is cut off mid-move at the cut. Check the last frames of
  every shot.
- A film says every line when it's laid out, before its first frame, so the first `strip` is
  slow; later ones read the cache.
- Space (3D) needs the native renderer, which ships for macOS, Linux and Windows; on Linux it needs
  a Vulkan driver (`mesa-vulkan-drivers` draws without a GPU). Where it can't open it fails with a
  `SourceError` whose reason is `GpuFailedError`, before the first frame; `corte doctor` says what to install.
- MP4 has no alpha; MOV and WebM keep it. GIF has no sound.

## Making it look good

The short version of `references/design.md` and `references/motion.md`:

- The look comes from the subject: write down three things its world looks like, then choose the
  palette (four to six named colors with a role each) and the faces from them, into `look.ts`.
- One focal point per moment; the hero of a shot fills 40 percent of the frame or more. Titles
  inside 5 percent of every edge at 16:9; at 9:16, text and faces inside x 120 to 888, y 288 to
  1248 clears every platform's interface.
- At 1920×1080: headlines 96 px and up, body 44 to 56 px, nothing under 28 px; at most about six
  words a line in motion. A text holds half a second plus a third of a second a word.
- A small element enters over 9 to 12 frames, a large one over 12 to 18, and leaves in about 70
  percent of that. Things that arrive ease out, things that leave ease in. Stagger related items
  2 or 3 frames apart, a cascade under 20 frames. A title that landed holds still.
- Hard cuts by default: a transition is a statement (a dissolve says time has passed, a push says
  "next"). Cut on action, so a move started in one shot carries the eye into the next.

## Sound

You can't hear your work. Place sound from the timeline, read it in `corte timeline`, measure it
with `corte listen`, and ask the user to listen in the preview with specific questions: is every
line clear over the music, does the hit at 0:12 land, is anything too loud?

- Every visible hit has a sound on its frame, and every sound has something to see. corte's
  built-in effects (`Foley.impact()`, `whoosh`, …) are glue; the sounds only the subject's world
  makes are a few lines of `Sound.synth` (`references/sound.md`).
- Music changes where the story changes and steps under the voices; a synthesized score starts
  from a motif and a tempo map shared with the picture (`references/score.md`).
- corte's mix lands near −20 LUFS; `--loudness -14` on `corte render` delivers it at −14 LUFS, as
  platforms play it, turned before the limiter so the true peak stays under −1.5 dBTP, and the same
  flag on `corte listen` measures what that delivers.

## Finish

1. **Review** (`references/review.md`): sheets of every shot and every cut, `corte motion` on what
   moves, `corte rhythm Film.ts out/film.mp4` on a render (motion, cuts against the beat, loudness
   and intensity over time, the part stills can't show), and the checklists. Notes are P0 (broken, wrong, illegible),
   P1 (weak) or P2 (polish), each with its frame; fix every P0 and P1. Nothing from "Defaults that
   make a film look generated" is left on any sheet.
2. **Render** to a new file name at the loudness it's delivered at:
   `bunx corte render Film.ts --output out/film.mp4 --loudness -14`; a heavy film renders faster
   with `--processes 4`, and a revision of a film rendered before with `--incremental` (`references/project.md`, Rendering a revision). When it's slow, its `--json`
   names the slow shot and frames, what they're made of, and in `findings` what to try, each with
   the command (`references/review.md`, Where a render's time went).
3. **Verify the file**: duration, codec, sound present, the first frame (it is the thumbnail):
   `ffprobe -v error -show_entries format=duration:stream=codec_name,width,height -of compact out/film.mp4`.
4. **Deliver**: captions with `corte captions` (burned in for
   feeds that autoplay muted), the platforms' variants (`references/design.md`), and every file
   the film didn't make in `assets/CREDITS.md`. Give the user the path and the command to watch it.

## When something fails

Every error says why in a `reason`, and under `--json` a `code` and, when something isn't
installed, `next: "corte doctor"`. `references/corte-api.md`, Errors you will meet, says what each
means and what to change. Run `bunx tsc` too: the type checker often names the cause before a
render does.

## References

| Read | When |
|---|---|
| `references/corte-api.md` | The API: views, films from a timeline, geometry and style, sound and voices, marks, 3D, the CLI, errors |
| `references/project.md` | How a film's files are laid out, the beat grid, voice-led timing, rendering long films, credits |
| `references/design.md` | Palette, faces, type sizes, composition, safe areas, formats and variants |
| `references/motion.md` | Animation principles in corte code, durations in frames, staging, transitions |
| `references/sound.md` | The sound plan, the world's own sounds, voices and casting, effects, the mix, loudness |
| `references/score.md` | Writing the music: motif, spotting, tempo map, form, synthesis recipes, mixing |
| `references/tools.md` | Blender, image generation, asset libraries, transcription, fonts, FFmpeg recipes |
| `references/review.md` | Which frames to look at, `corte rhythm`, the checklists, verifying sound and the file |
| `templates/film/` | What `corte new --template film` writes: a four-shot film from its timeline, a tempo map, scripts that return marks, a motif-first score on the beat, an animatic |
| `scripts/loudness.sh` | Measures a file's loudness, and normalizes one corte didn't make to −14 LUFS without touching the picture |
