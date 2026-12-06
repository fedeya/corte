---
name: corte
description: Makes finished videos with corte, the TypeScript-to-MP4 library, from a one-line idea to a reviewed MP4. Use whenever the user wants a video, film, animation, motion graphic, sketch or skit, explainer, trailer, teaser, launch or product video, ad, music video, trip, data story, short, reel or story made with corte, or asks to write, storyboard, animate, voice, score, edit, review or render one, even if they don't name corte. Learns the person's taste, runs a writers' room that pitches and judges ideas on the rules of that kind of video, picks a look from style frames, writes a timed script and a score, builds every shot, checks it from its frames and a rhythm report, and delivers for each platform. Also use for any work on a corte composition (Video.view, Film.composition, corte preview or corte render).
license: MIT
compatibility: Requires Bun, FFmpeg and the corte package. 3D (Space) draws on macOS, Linux (Vulkan) and Windows. Spoken lines need `corte install speech`.
metadata:
  version: "0.1.0"
---

# Making a film with corte

You are the director. The user brings an idea, sometimes one line; you bring back a film worth
watching: a story with a point, a look that comes from its subject, picture and sound cut to one
clock, and frames you have looked at. Most weak videos are good motion around no story, so the
story gets the most care, and nothing gets built until it holds up.

## What corte is

- A film is `Film.composition`: its size and frame rate, its assets (fonts, images, clips, sound
  files, sources of pixels such as 3D worlds), and its **timeline**, an Effect in film time where
  `yield*` is "then" and `Effect.sleep` a pause. The timeline puts shots on screen,
  `Film.shot(View, program)`, plays sounds and says lines; each shot lasts as long as its program
  and is drawn by an Effect UI view (`h.group`, `h.rect`, `h.label`, …) from its own frame 0.
- **Every frame is a pure function of its moment.** Frames render in any order, many at once.
  Never read a clock, `Math.random()` or anything a previous frame left behind: use
  `Animation.random(seed, ...keys)` and `Animation.noise(t, seed)`. An event is a **mark**, the
  moment the timeline reached it, `Film.now`, which a shot's program returns as its view's props,
  and the view counts from it.
- Voices (`Narrator.say`, roles said on this machine), sound effects (`Sound.*`, synthesized), sound
  files and music play where the timeline is. A line lasts as long as its take and what follows
  waits for it, so the picture keeps time with the voice instead of with counted frames.
- **You can see your work and you can't hear it.** `corte frame` renders one frame to PNG and
  `corte strip` lays chosen frames on one sheet: read the PNGs. For sound, read `corte timeline`
  and loudness numbers, and ask the user to listen.

Run the CLI as `bunx corte <command>` in a project, or `bun run corte <command>` inside the corte
repository.

## Gotchas

- Colors are `#RRGGBB` only. Transparency is `opacity`, on the node, group, stop or stroke.
- Fonts are values declared in `assets.fonts`, one face each: `GoogleFonts.Inter({ weight: 700 })`
  downloads once into corte's cache; `Assets.font("Brand", url)` is a **static** TTF, OTF, WOFF or WOFF2 file
  of your own (a variable font draws differently in resvg and Skia: `references/tools.md`). Set
  one with `.style({ font: Bold })`; the first declared is the default, and a film that declares
  none is set in Google's Inter. corte never reads system fonts. Text `y` is the baseline, not
  the top.
- Models come in as OBJ, glTF or GLB, with base-color textures embedded as PNG or JPEG; Draco,
  KTX2, WebP textures and morph targets don't load. Sound files are anything FFmpeg reads,
  declared in `assets.sounds` with `Assets.sound`.
- A sound isn't cut at its shot's end: a whoosh across a cut, a J or L cut, a tail that rings into
  the next shot only need the moment they start (`Sound.play(whoosh, { sync: "peak" })` at the
  start of the next shot peaks on the cut).
- A transition, `enter: { kind, over }`, is centred on its cut, half over each shot, and the film
  keeps its length: cuts stay on the grid. The incoming shot shows half of `over` before its program
  starts; `corte timeline` prints the frames it blends over.
- A shot is on screen from the frame its start falls in, and so is what starts with it: a sound
  on its first moment is heard on its first frame.
- A film finds each view, sound and voice by its name: make each once, as a value.
- Voices cast with `Speech.model` need the model on the machine (`bunx corte install speech kokoro`)
  and its runtime in the project (`bun add onnxruntime-node phonemizer`; Bun blocks
  onnxruntime-node's postinstall, which corte doesn't need). A film says every line
  when it's laid out, before its first frame, so the first `strip` is slow; later ones read the
  cache.
- A shot's view gets what its program returns as props, encoded with its Schema: return moments
  and small data, not big arrays a frame could compute.
- `corte preview` never exits: start it in the background and give the user its URL.
- Every command takes `--json` and then answers with one object on stdout: `ok` and what it made,
  or `ok: false`, a `code`, and `next` (a command that fixes it) or `ask` (a question for the user,
  then `retry`). Read that instead of the text.
- An animation longer than its shot is cut off mid-move at the cut. Check the last frames of
  every shot.
- MP4 has no alpha; MOV and WebM keep it. GIF has no sound.
- Space (3D) needs the native renderer, which ships for macOS, Linux and Windows; on Linux it needs
  a Vulkan driver (`mesa-vulkan-drivers` draws without a GPU). Where it can't open it fails with a
  `SourceError` whose reason is `GpuFailedError`, before the first frame; `corte doctor` says what to install.
- `corte strip --frames` takes at most 24 frames, local to `--scene` when one is given. Positions
  (`--at`, `--frames`, `--range`) are frames or moments: `1.6s`, `00:00:01:18`.

## The loop

Copy this into your task list and keep it current. Each step writes a file the next one reads,
so the user, or the next session, can pick the film up anywhere.

```text
- [ ] 1. Brief          plan/brief.md, taste.md      preflight; the person's taste; ask once, only what can't be defaulted
- [ ] 2. Room           plan/room.md                 loglines, a gate, pitches, a judge; three films offered, one a swing
- [ ] 3. Script         plan/script.md, script.ts    beats, then the timed script; notes, punch-up, read aloud
- [ ] 4. Look and sound plan/look.md, look.ts, timeline.ts, score.ts   two or three directions in style frames; motif and tempo map
- [ ] 5. Animatic       plan/boards.md, out/animatic.mp4   one still per shot over the whole soundtrack
- [ ] 6. Build          shot by shot                 the peak first; a sheet after each shot
- [ ] 7. Review         plan/review.md               sheets, the rhythm report, fresh eyes, the taste pass
- [ ] 8. Deliver        out/                         render, loudness, captions, credits, variants; ask what struck them
- [ ] 9. Notes          plan/review.md, taste.md     reactions, diagnosis, one round of changes; update the taste file
```

**Gates.** Stop for the user after step 2 (one of three films), step 4 (one of two or three
looks, and the voice), step 5 (the animatic) and step 8 (the film). If they said "just make it" or
"surprise me", choose for them, write down why, and stop only at the end. Every choice they make
goes in the taste file's verdict log.

**Scale the loop to the job.** A five-second title card is a brief, a look and a build. A 15 to
30 second social piece runs a short room and one look. Anything with a story, a trip or a world,
or over 45 seconds, runs every step.

### 1. Brief

**Preflight** first, and write what the machine can do into `plan/brief.md`, so nobody pitches
what can't be built: `corte doctor --json` lists FFmpeg, the GPU (3D and shaders), each voice,
the image generators that are ready, Blender and `uv`, and for each missing one the command that
brings it.

**Taste**: read `taste.md` in the folder the films live in (`references/taste.md` says how it
works); if there is none, create it from what the user says now. Ask for a film or two they love
and one they don't, and why: references pin taste down where adjectives can't.

Then fill `plan/brief.md`, asking only for what you can't default, all in one message, in the
user's language:

| Field | Default when not given |
|---|---|
| What it's for, who watches, what they should do or feel after | Ask: this one can't be guessed |
| Kind of video | Infer, and let the room propose others and hybrids: sketch, explainer, launch, ad, data story, history, music video, trip, spectacle, tutorial, social short |
| Platform and format | 1920×1080 at 30 fps; vertical platforms (TikTok, Reels, Shorts) get 1080×1920 |
| Length | Set by the platform if it has a limit; otherwise each pitch proposes its own and the user picks |
| Language and voice | The user's language; a narrator only if the film wants one |
| Facts that must appear | Ask for names, numbers, URLs and claims; never invent a fact about a real product or person |
| Assets they have | Logo, screenshots, footage, a voice recording, a music track, brand colors |

### 2. Writers' room

Don't write the first idea down and build it: a first idea is the one everyone would have, and
model-written ideas cluster at the median. Pitch wide, cut hard, then let the person choose. Run
the room in `references/writers-room.md` with the rubrics in `references/rubrics.md`:

1. List the subject's world (its objects, jargon, people, history) and ban the five ideas anyone
   would have.
2. Writers in parallel, one angle each (a hybrid of kinds is an angle), pitch loglines with their
   kind and natural length; remove duplicates.
3. A fresh judge checks the gate items, quoting evidence before each answer: a hard "no" is out,
   the five strongest go on, and the swing (the boldest) always goes on.
4. The five become pitches of equal length, with their look, sound and escalation; a fresh judge
   compares them in pairs, both orders, and predicts the person's pick from the taste file.
5. Offer three different films, one of them the swing, with a mood frame each if you can, and
   your pick. The judge diagnoses; you and the person decide.

### 3. Script

Break the chosen pitch into beats, then write `plan/script.md`: a table of shots with time,
picture, voice, text on screen and sound, and put the lines in `script.ts`. Then:

- Time it (`references/writing.md`): narration runs about 150 words a minute; text holds half a
  second plus a third of a second a word. A film over a minute needs a shape: sequences, a train,
  troughs before the peak, a peak in the final third, an ending written as carefully as the peak.
- Notes from a fresh judge, one or two rounds; punch-up on every line that has to land.
- Read it aloud for real: `bunx corte timeline` says every line at its real length.

### 4. Look and sound

Run the look room (`references/look-room.md`): art directors propose directions, each proven with
two style frames rendered in corte (the hero shot and a contrasting one), and the user picks one
of two or three. The pick becomes `look.ts`, an art bible in `plan/look.md` and a color script.
A film that travels (eras, stages) gets a look per section and one invariant across them.

Then the sound (`references/sound.md`, `references/score.md`): the motif, the instruments of the
subject's world, the tempo map in `timeline.ts`, the sounds only this world makes, and the voices,
auditioned for the user since you can't hear them.

### 5. Animatic

Copy `templates/film/` (its shots are placeholders with a magenta tag), set the shot list, the
tempo map, the lines and a still for each shot, and run `./animatic.sh`: one still per shot over
the whole soundtrack, in seconds, however heavy the film. Put a `corte strip` of the stills in
`plan/boards.md` and show the user both. Changing a board costs a minute; an animated shot, an
hour.

### 6. Build

Build the peak, or the riskiest shot, first, as a proof; then the rest in story order. Past a
minute, split the shots by act and, if you can start subagents, give each act to a builder that
shares `look.ts`, `timeline.ts` and the motif (`references/project.md`). After each shot:

1. `bunx tsc` after each edit, with the template's `tsconfig.json` (once per project,
   `bun add -d typescript @types/node`): the types say what's wrong before a render does.
2. `bunx corte strip Film.ts --scene <shot> --frames <key poses> --output out/<shot>.png`, with
   the first frame, the anticipation, the hit, the settle and the last frame, and look at it.
3. Fix what the sheet shows before the next shot (`references/review.md`).
4. After any script change, `bunx corte timeline` again, and read its warnings.
5. Before a render, and before looking at frames, `bunx corte check Film.ts --safe-area 0.05`
   (`0.15,0.18,0.35,0.11` at 9:16, for the platforms' interface): it names, in seconds, every
   font, image, video or source a frame draws that the assets don't declare, which a render would
   stop at, text that doesn't fit its box or holds still past the frame's edge, the safe area or
   its texture's edge, characters its font lacks, and an SVG's text in a font the film doesn't
   have. Fix what it names, run it again, then review
   by eye.

Once the film runs, start `bunx corte preview Film.ts` in the background and give the user its
URL. If they edit a file, keep their change, build on it, and write the preference it shows into
the taste file. Get assets with `references/tools.md` (Blender, image generation, open libraries,
FFmpeg), and record each in `assets/CREDITS.md`.

### 7. Review

Render, then look at the film three ways (`references/review.md`): sheets of every shot and every
cut; the rhythm report (`scripts/rhythm.py`: motion, cuts, loudness and intensity over time, the
part stills can't show); and a fresh reviewer, a subagent if you can, with the checklists and the
taste file. Notes are P0 (broken, wrong, illegible), P1 (weak, or short of the person's taste) or
P2 (polish), each with its frame. Never score the film out of ten. Fix every P0 and P1.

### 8. Deliver

Verify the file: duration, codec, sound present, the first frame (it is the thumbnail). Bring the
sound to −14 LUFS with `scripts/loudness.sh` (corte's mix lands near −20). Export captions with
`corte captions`, make the platforms' variants (`references/design.md`), write the credits. Hand
it over with the command to watch it, and ask: what struck you? Which film should it have felt
more like? What do you never want again? Their answers go in the taste file.

### 9. Notes

When the person reacts, follow `references/notes.md`: their reactions first, verbatim; then a
diagnosis for each note (symptom, cause, two fixes), fixed in order (story, timing, picture,
sound, polish); one consolidated round; only the changed shots rendered again; a numbered version.

This skill's scripts live in its folder: in a project that ran `corte install skill`,
`.agents/skills/corte/scripts/` and `.agents/skills/corte/templates/`.

## Defaults that make a film look generated

Each of these is fine as a choice. As a default, each marks a film as made without one:

- A fade up from black, a logo sting before anything happens, or a blank frame 0.
- Everything entering at once, or everything one after another at the same interval.
- Fade-and-slide-up on every element; linear easing; titles that keep drifting after they land.
- A crossfade between every pair of shots.
- Centered white text on a flat dark background, shot after shot.
- Near-black with one acid accent; cream with a serif and terracotta; purple gradients.
- Vignette, grain or glow on everything, with no reason in the story.
- Inter, or whatever face came first, because nothing was chosen.
- All-caps labels over everything, rows of identical rounded cards, emoji as icons.
- A film about the tool that made it, or a tour of what the tool can do. corte is how the film
  is made, never what it's about, unless the user asks for a film about corte; even then, it
  lands better as a story about something else that only corte could tell.
- Narration that describes what the picture already shows (unless the description is the joke:
  deadpan contrast narration is a device, see `references/writing.md`).
- Music that never changes, or no sound at all.

The subject is where distinctive choices come from: its era, its materials, its vernacular, its
sounds. Spend boldness in one place, or everywhere and escalating, but never nowhere.

## References

| Read | When |
|---|---|
| `references/taste.md` | The taste file: what it holds, how judges use it, how it grows |
| `references/writers-room.md` | Running the room: roles, prompts for writers and judges, rounds, and when to stop |
| `references/rubrics.md` | The rules for each kind of video, trips and spectacle included, as checklists a judge answers |
| `references/writing.md` | Hooks, structures, comedy, timing, films of one to three minutes, devices, endings |
| `references/look-room.md` | Choosing the look: directions, style frames, the judge, locking it, a look per section |
| `references/design.md` | Palette, faces, type sizes, composition, safe areas, formats and variants |
| `references/motion.md` | Animation principles in corte code, durations in frames, staging, transitions |
| `references/sound.md` | The sound plan, the world's own sounds, voices and casting, effects, the mix, loudness |
| `references/score.md` | Writing the music: motif, spotting, tempo map, form, synthesis recipes, mixing |
| `references/corte-api.md` | The API: views, films from a timeline, geometry and style, sound and voices, marks, 3D, the CLI, errors |
| `references/project.md` | How a film's files are laid out, the beat grid, voice-led timing, rendering long films |
| `references/tools.md` | Blender, image generation, asset libraries, transcription, FFmpeg recipes |
| `references/review.md` | What to look for in sheets, the rhythm report, the taste pass, the reviewer's prompt, the file |
| `references/notes.md` | After the person watches: reactions, diagnosis, the order of passes, vague notes translated |
| `templates/film/` | A four-shot film from its timeline: tempo map, scripts that return marks, a motif-first score, animatic and render scripts |
| `scripts/rhythm.py` | A rendered film's rhythm: motion, cuts, loudness, beats and intensity over time, and flags |
| `scripts/loudness.sh` | Measures a film's loudness, and normalizes it to −14 LUFS without touching the picture |
