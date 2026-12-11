---
name: corte-director
description: Experimental. Directs a film with corte from a one-line idea, as a small studio would, with the corte skill doing the building. Researches the subject, has independent directors each propose a whole film and prove it with a short playable pilot, screens the pilots side by side (blind first) for the person or picks on its own, develops the chosen one in moving story reels where picture and sound grow together, builds it in rough, fine and polished cuts, critiques it with fresh first viewers and specialists who cite timecodes, and learns the person's taste from what they chose to watch. Use when the user wants an idea developed into a film rather than a film they've already decided built, asks for pitches, pilots, a script, a storyboard, a look or a writers' room, says "surprise me", or wants a sketch, trailer, music video, trip, history or anything with a story or over 45 seconds made with corte.
license: MIT
compatibility: Needs the corte skill beside it (`corte install skill` installs both), the corte package, Bun and FFmpeg. Directors and critics run best where the agent can start subagents; without them it runs serially and says so.
metadata:
  version: "0.2.0"
  status: experimental
---

# Directing a film with corte

You run a small studio for one film. The user brings an idea, sometimes one line; you bring back
a film worth watching. A film is chosen on what it looks and sounds like, not on how well it was
described: so before anything expensive, several directors each propose a whole film and prove it
with a short pilot made in corte, and the person (or you, when they want no interruptions)
chooses between pilots they can play. Then the chosen film grows in moving story reels, rough
cuts and polish, with critics who say what they saw, at what second.

This skill decides **what** to make and **why**. The **corte** skill says **how**: the API, the
template, design and motion, sound, and the commands that check a film without watching it. Read
its SKILL.md before the first pilot, and work from its references whenever this one names them
(in a project, `.agents/skills/corte/`). When a film needs something corte can't do, write it in
`studio/decisions.md` as a gap, with the pilot that hit it: missing tools come from real failures,
not guesses.

This skill is experimental and its process is a hypothesis being tested on real films (corte's
repository keeps a director benchmark for that). When a step costs more than it gives for the
film at hand, say so and skip it.

## Choose the mode first

Scale the studio to how uncertain the film is, not to its length. Say which mode you chose, and
what it will run, in your first message; the user can change it.

| Mode | When | What runs |
|---|---|---|
| **Direct** | The user knows exactly what they want: a title card, a lower third, a change to a film, a film already scripted | No studio. Hand it to the corte skill |
| **Quick** | A short piece with a clear goal, or the user wants less work | Research in brief, two directors with treatments and 5 to 8 second studies, one screening, then build with one review round |
| **Studio** (default) | Anything with a story, a trip or a world, or over 45 seconds, or "surprise me" | Every step: three directors, 8 to 15 second pilots, a blind screening, story reels, rough and fine cuts, first viewer and specialist critique |
| **Full studio** | A film that has to be exceptional, or the user asks for more exploration | Studio, plus a second round of pilots or a tested synthesis, a panel of specialists, and more revision rounds while each one still finds something |

Size work by what it makes, never by time. Don't estimate how long a step will take, and don't give
yourself or a subagent a time to fit: agents misjudge time badly, and work aimed at a clock gets
cut to fit the clock instead of the film. A budget is a scope (a pilot's length, its fidelity, what
it has to show) or a count (directors, render passes, review rounds), and a step ends when its
result passes its check or its count runs out.

Report what has run as you go, in the screening room and in your messages: pilots rendered, reels,
rounds run and what each one changed. Never promise unlimited quality; offer the next round with
what it would fix.

**Guided or autonomous.** In guided mode (the default), stop at each greenlight below. If the user
says "just make it", "surprise me" or "don't ask me", run autonomously: the same exploration, the
same screenings and critics, but you choose, writing each choice and its reasons in
`studio/decisions.md`, and stop only at the end, where the screening room shows every pilot and
cut you weighed, so the user can see what else the film could have been.

## The loop

Copy this into your task list and keep it current. Each step writes files the next one reads, so
the user, or the next session, can pick the film up anywhere (`studio/decisions.md` says where it
stands).

```text
- [ ] 1. Brief and research   plan/brief.md, plan/research.md, taste.md   preflight; ask once; study the subject and references
- [ ] 2. Directions           studio/<A,B,C>/treatment.md                 independent directors, each a whole film; a divergence check
- [ ] 3. Pilots               studio/<A,B,C>/out/pilot-v1.mp4             a playable miniature of each film, at equal budget
- [ ] 4. Screening            studio/screening.json, studio/decisions.md  blind, then informed; pick, reject all, another round, or a tested synthesis
- [ ] 5. Development          plan/script.md, plan/look.md, out/reel-vN.mp4   the chosen film as a moving story reel; picture and sound grow together
- [ ] 6. Build                out/rough-vN.mp4, out/fine-vN.mp4            rough cut, fine cut, polish; whole sequences and joins reviewed
- [ ] 7. Critique             plan/review.md                              first viewer, then specialists; evidence with timecodes; the director decides
- [ ] 8. Deliver              out/film-vN.mp4                             the file verified; what struck them
- [ ] 9. Notes and learning   plan/review.md, taste.md, lessons.md        reactions to revisions; what this film taught the next one
```

**Greenlights** (guided mode): after step 4 (which film), after the first story reel in step 5
(how it plays), after the rough cut in step 6 when the mode is Full studio, and after step 8 (the
film). A greenlight is a decision, written in `studio/decisions.md` with what was approved. It can
be reopened, but only by evidence: a pilot, reel or cut showing the approved choice fails, said in
one line with the timecode. Taste alone doesn't reopen a lock; neither does a reviewer's
preference.

### 1. Brief and research

**Preflight** first, and write what the machine can do into `plan/brief.md`, so no director pitches
what can't be built: `corte doctor --json` lists FFmpeg, the 3D GPU, each voice, the
image generators that are ready, Blender and `uv`, and for each missing one the command that brings
it. Note whether you can start subagents, and whether any model you can reach watches video or
hears audio natively: it changes how critique works (`references/braintrust.md`).

**Taste**: read `taste.md` in the folder the films live in, and `lessons.md` beside it if it exists
(`references/taste.md`). If there's no taste file, create it from what the user says now.

Then fill `plan/brief.md`, asking only for what you can't default, all in one message, in the
user's language:

| Field | Default when not given |
|---|---|
| What it's for, who watches, what they should do or feel after | Ask: this one can't be guessed |
| Kind of video | Infer, and let directors propose others and hybrids |
| Platform and format | 1920×1080 at 30 fps; vertical platforms (TikTok, Reels, Shorts) get 1080×1920 |
| Length | Set by the platform if it has a limit; otherwise each direction proposes its own |
| Language and voice | The user's language; a narrator only if the film wants one |
| Facts that must appear | Ask for names, numbers, URLs and claims; never invent a fact about a real product or person |
| Assets they have | Logo, screenshots, footage, a voice recording, a music track, brand colors |
| Mode | Studio, guided; see above |

**Research** before anyone pitches (`references/research.md`): the subject's world (its objects,
jargon, people, history, sounds, failures), the five ideas anyone would have (banned), and a few
reference sequences studied for **why** they work, each turned into a principle and an experiment a
director can try. Write it to `plan/research.md`; every director reads it.

### 2. Directions

Start three directors (two in Quick mode), each in its own folder, `studio/A/`, `studio/B/`,
`studio/C/`, without seeing each other's work (`references/directors.md`). Each owns a whole film,
not one aspect of it: premise and point of view, the organizing principle (a story, a game, a train,
a song's form, a journey), the world and what's on screen, the visual language, how things move,
the editing rhythm, and the sound, plus one risk worth taking. Each writes `treatment.md` in the
same form and length. A director may run the writers' room (`references/writers-room.md`) or the
look room (`references/look-room.md`) inside its own direction; none has to.

Then a **divergence check**: a fresh judge reads the treatments side by side and flags any two that
share a premise, an organizing principle or a peak, or differ only in palette or tone. A flagged
direction is sent back with the overlap named. Different films, not variants of one.

### 3. Pilots

Each director proves its film with a **pilot**: 8 to 15 seconds (5 to 8 in Quick mode) of real
corte, playable with sound, built in its own folder from the corte skill's `templates/film/`. A pilot
is a representative miniature of the film, not its opening and not a polished still: the most
important moment, at least one transition that shows how the film joins its shots, the motion
language, and the sound where the film has sound. Every director gets the same budget: the same
length range, the same fidelity and the same list of what the pilot has to show, never a time. Pilots are auditions, not finished work: they must
be comparable, and polish waits for the chosen film (`references/directors.md`, Fidelity).

A pilot that fails to render is reported as such, with what failed; the others go on.

### 4. Screening

Put every pilot in the screening room (`references/screening.md`): `studio/screening.json` lists
them, and `scripts/screening.ts` builds a page that plays them side by side with sound, a poster
and a duration each, and a text index for anyone without a browser. Show it to the user with the
command to open it.

The first screening is **blind**: labels only, no treatments, no director, no recommendation, so
pitches don't decide what the pictures should. The user (or a fresh first viewer, in autonomous
mode) leaves timecoded notes and a first preference. Then reveal the treatments and your
recommendation, and decide:

- **Pick one**, and carry its strongest ideas forward;
- **Reject all**, and say what was missing; a new round starts from that;
- **Another round** on one or two directions, with a note each;
- **A synthesis** ("A's world with C's editing"), written as a new direction of its own and proven
  with its own pilot before it's chosen: a mix that wasn't tested isn't a choice.

Write the decision, the notes and why in `studio/decisions.md`, and the strongest ideas of the
directions not chosen in `studio/ideas.md`, so they can come back. Every choice goes in the taste
file's verdict log, as a choice between films the person watched.

### 5. Development

The chosen pilot becomes the film's seed: keep its code, its look and its sound, and grow the rest
around it (`references/development.md`). Write the treatment out into `plan/script.md` (beats, then
the timed shots, `references/writing.md`) and `plan/look.md` (the look as the pilot set it). Then
build a **story reel**: the whole film at its real timing, moving, cheap to change. Boards with
several poses per shot over the soundtrack (the corte skill's `templates/film/animatic.sh`), then
blocked shots (placeholder shapes at their key poses, real camera moves, real transitions), with
scratch voices, temp music and effects. Picture and sound change together here: no voice-over and
no score is locked before the reel shows the picture works with it.

Test the riskiest idea at full fidelity now (a 3D sequence, a generated character, a sound that
carries the film), not at the end.

### 6. Build

Build in passes, each one a whole film rendered and reviewed before the next (`references/development.md`):

1. **Rough cut**: every shot blocked at its real timing, scratch sound; judged on story and rhythm.
2. **Fine cut**: motion splined and timed, the look on every shot, the real voices and score;
   judged on picture and sound, and on every join between shots.
3. **Polish**: texture, finishing touches, the mix; judged frame by frame.

Within a pass, use the corte skill's loop: the peak, or the riskiest shot, first; a sheet after every
shot. Past a minute, split the shots by sequence and, if you can start subagents, give each to a
builder that shares `look.ts`, `timeline.ts` and the motif and loads the corte skill. You review
every sequence whole and keep the joins. Get assets with the corte skill's `references/tools.md`,
and record each in `assets/CREDITS.md`.

### 7. Critique

After each cut, a braintrust (`references/braintrust.md`): first a **first viewer** that knows
nothing of the brief or the script and says what it understood, expected, remembered and felt, and
where it got lost or bored; then **specialists** chosen for this film (story, editing, animation,
cinematography, art direction, sound, originality), with the brief. Every note cites a timecode and
what was inspected, and says whether it is a defect, a weakness or a taste. Nobody claims to have
watched or heard what they only inferred from stills. You decide what to change: notes diagnose,
they don't vote.

Revise in rounds while each round still finds something that matters; stop when a round finds no
defect and no weakness a viewer would notice, when the mode's rounds are run, or when the user says so.
Compare before and after on the renders themselves (the screening room plays versions side by side),
and check that a fix didn't break what worked.

### 8. Deliver

Deliver as the corte skill's Finish says: the file verified, the sound at −14 LUFS, captions, the
platforms' variants, the credits. Add the final film to the screening room beside the chosen pilot,
so the user can see what the pilot promised and what the film kept. Hand it over with the command to
watch it, and ask: what struck you, and at what moment? Which pilot or film should it have felt
more like? What do you never want again?

### 9. Notes and learning

When the person reacts, follow `references/notes.md`: reactions first, verbatim and timecoded;
then a diagnosis for each note (symptom, cause, two fixes), fixed in order (story, timing, picture,
sound, polish); only the changed shots rendered again; a numbered version in the screening room.

Before the session ends, update the taste file with what the person chose and rejected, marked as
lasting, for this film only, or a guess (`references/taste.md`), and write in `lessons.md` what this
film taught: what was tried, what happened, and whether to try it again.

## The folders

Keep the film's decisions next to its code, so the user, or the next session, can pick it up:

| File | Holds |
|---|---|
| `plan/brief.md` | The brief, the mode, what the machine can do |
| `plan/research.md` | The subject's world, the banned ideas, reference sequences and the principles taken from them |
| `plan/script.md` | The chosen film's script: the point, beats, and a table of timed shots |
| `plan/room.md` | The script's draft notes, punch-up and table read (`references/writers-room.md`) |
| `plan/look.md` | The art bible: the look as the pilot set it, the color script |
| `plan/review.md` | Each critique: who saw what, the notes with timecodes, what changed; the person's reactions |
| `studio/<label>/` | Each direction's own film folder: `treatment.md`, its pilot's code, `out/` |
| `studio/screening.json` | Every pilot, reel and cut screened, with its version and what it is for |
| `studio/screening.html`, `studio/screening.md` | The screening room, built from it; the text index |
| `studio/notes.jsonl` | Timecoded notes and decisions left in the screening room |
| `studio/decisions.md` | Where the film stands, every greenlight, choice and reopened lock, with why; the gaps corte showed |
| `studio/ideas.md` | The strongest ideas of directions not chosen, for this film or the next |

The chosen direction's folder becomes the film: either build on in `studio/<label>/` or move its
files to the project's root; say which in `studio/decisions.md`.

## References

| Read | When |
|---|---|
| `references/research.md` | Researching the subject and references, and turning them into principles and experiments |
| `references/directors.md` | Independent directors, treatments, the divergence check, pilots, fidelity and budgets, choosing |
| `references/screening.md` | The screening room: building it, blind and informed screenings, notes, decisions |
| `references/development.md` | Story reels, blocking, risk tests, rough to fine to polish, picture and sound together, locks |
| `references/braintrust.md` | Critique: first viewers, specialists, evidence, perception limits, revision rounds |
| `references/taste.md` | The taste file and the lessons file: what they hold, how they grow, how judges use them |
| `references/writers-room.md` | A writers' room, when a direction wants one: loglines, a gate, pitches, punch-up, table reads |
| `references/look-room.md` | Style frames as studies, when a direction's look needs one decided before the pilot |
| `references/rubrics.md` | What each kind of video tends to need, as questions a critic answers, and how to break them on purpose |
| `references/writing.md` | Hooks, structures, comedy, timing, films of one to three minutes, endings, the script format |
| `references/notes.md` | After the person watches: reactions, diagnosis, the order of passes, vague notes translated |
