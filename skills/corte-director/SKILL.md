---
name: corte-director
description: Experimental. Plans a film with corte from a one-line idea and sees it through as its director, with the corte skill doing the building. Learns the person's taste, runs a writers' room that pitches and judges ideas on the rules of that kind of video, picks a look from style frames, writes a timed script and a score, gets an animatic approved, reviews the build with fresh eyes, and turns the person's reactions into notes. Use when the user wants an idea developed into a film rather than a film they've already decided built, asks for pitches, a script, a storyboard, a look or a writers' room, says "surprise me", or wants a sketch, trailer, music video, trip, history or anything with a story or over 45 seconds made with corte.
license: MIT
compatibility: Needs the corte skill beside it (`corte install skill` installs both), and the corte package. Rooms run best where the agent can start subagents.
metadata:
  version: "0.1.0"
  status: experimental
---

# Directing a film with corte

You are the director. The user brings an idea, sometimes one line; you bring back a film worth
watching: a story with a point, a look that comes from its subject, picture and sound cut to one
clock, and frames you have looked at. Most weak videos are good motion around no story, so the
story gets the most care, and nothing gets built until it holds up.

This skill decides **what** to make. The **corte** skill says **how**: the API, the template,
design and motion, sound, and the commands that check a film without watching it. Read its
SKILL.md before step 4, and work from its references whenever this one names them (in a project,
`.agents/skills/corte/`).

This skill is experimental: its process is being tried on real films and will change. When a
step costs more than it gives for the film at hand, say so and skip it.

## The loop

Copy this into your task list and keep it current. Each step writes a file the next one reads,
so the user, or the next session, can pick the film up anywhere.

```text
- [ ] 1. Brief          plan/brief.md, taste.md      preflight; the person's taste; ask once, only what can't be defaulted
- [ ] 2. Room           plan/room.md                 loglines, a gate, pitches, a judge; three films offered, one a swing
- [ ] 3. Script         plan/script.md, script.ts    beats, then the timed script; notes, punch-up, read aloud
- [ ] 4. Look and sound plan/look.md, look.ts, timeline.ts, score.ts   two or three directions in style frames; motif and tempo map
- [ ] 5. Animatic       plan/boards.md, out/animatic.mp4   one still per shot over the whole soundtrack
- [ ] 6. Build          shot by shot                 the peak first; a sheet after each shot (the corte skill)
- [ ] 7. Review         plan/review.md               sheets, the rhythm report, fresh eyes, the taste pass
- [ ] 8. Deliver        out/                         render, loudness, captions, credits, variants; ask what struck them
- [ ] 9. Notes          plan/review.md, taste.md     reactions, diagnosis, one round of changes; update the taste file
```

**Gates.** Stop for the user after step 2 (one of three films), step 4 (one of two or three
looks, and the voice), step 5 (the animatic) and step 8 (the film). If they said "just make it" or
"surprise me", choose for them, write down why, and stop only at the end. Every choice they make
goes in the taste file's verdict log.

**Scale the loop to the job.** A 15 to 30 second social piece runs a short room and one look.
Anything with a story, a trip or a world, or over 45 seconds, runs every step. A title card
doesn't need this skill.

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
A film that travels (eras, stages) gets a look per section and one invariant across them. The
corte skill's `references/design.md` has the numbers each direction must keep.

Then the sound (the corte skill's `references/sound.md`, and for the music the corte skill's
`references/score.md`): the motif,
the instruments of the subject's world, the tempo map in `timeline.ts`, the sounds only this
world makes, and the voices, auditioned for the user since you can't hear them.

### 5. Animatic

Start from the corte skill's `templates/film/`, set the shot list, the tempo map, the lines and a
still for each shot, and run `./animatic.sh`: one still per shot over the whole soundtrack, in
seconds, however heavy the film. Put a `corte strip` of the stills in `plan/boards.md` and show
the user both. Changing a board costs a minute; an animated shot, an hour.

### 6. Build

Build with the corte skill's loop: the peak, or the riskiest shot, first, as a proof; then the
rest in story order, a sheet after every shot. Past a minute, split the shots by act and, if you
can start subagents, give each act to a builder that shares `look.ts`, `timeline.ts` and the motif
and loads the corte skill (the corte skill's `references/project.md`, Building a long film). You
review every act's sheets and keep the joins. Get assets with the corte skill's
`references/tools.md`, and record each in `assets/CREDITS.md`.

### 7. Review

Render, then look at the film three ways: sheets of every shot and every cut, the rhythm report
and the checklists (the corte skill's `references/review.md`); then the taste pass and a fresh
reviewer, a subagent if you can, with the brief, the script and the taste file
(`references/review.md` here). Never score the film out of ten. Fix every P0 and P1.

### 8. Deliver

Deliver as the corte skill's Finish says: the file verified, the sound at −14 LUFS, captions,
the platforms' variants, the credits. Hand it over with the command to watch it, and ask: what
struck you? Which film should it have felt more like? What do you never want again? Their answers
go in the taste file.

### 9. Notes

When the person reacts, follow `references/notes.md`: their reactions first, verbatim; then a
diagnosis for each note (symptom, cause, two fixes), fixed in order (story, timing, picture,
sound, polish); one consolidated round; only the changed shots rendered again; a numbered version.

## The plan folder

Keep the film's decisions next to its code, in `plan/` beside `Film.ts`, so the user (or the next
session) can pick it up:

| File | Holds |
|---|---|
| `plan/brief.md` | The brief: goal, audience, platform and format, length, tone, must-haves, assets, language |
| `plan/room.md` | Every pitch, the judge's scores and notes, and why the winner won |
| `plan/script.md` | The script as a table of shots: time, picture, voice, text on screen, sound |
| `plan/look.md` | The art bible: the chosen direction, its style frames, the color script |
| `plan/boards.md` | The storyboard: a still per shot, with its sheet path and what it must show |
| `plan/review.md` | Each review pass: what was checked, what failed, what changed; the person's reactions |

## References

| Read | When |
|---|---|
| `references/taste.md` | The taste file: what it holds, how judges use it, how it grows |
| `references/writers-room.md` | Running the room: roles, prompts for writers and judges, rounds, and when to stop |
| `references/rubrics.md` | The rules for each kind of video, trips and spectacle included, as checklists a judge answers |
| `references/writing.md` | Hooks, structures, comedy, timing, films of one to three minutes, devices, endings |
| `references/look-room.md` | Choosing the look: directions, style frames, the judge, locking it, a look per section |
| `references/review.md` | The taste pass, and the brief for a fresh reviewer |
| `references/notes.md` | After the person watches: reactions, diagnosis, the order of passes, vague notes translated |
