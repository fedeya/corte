# The braintrust: critique

How a film gets better between passes: viewers who didn't make it say what they saw and felt, with
the second it happened, and the director decides what to do. The corte skill's
`references/review.md` says which frames to look at, how to read `corte rhythm`, the
checklists, and how to verify sound and the delivered file; those catch what's broken. This file is
about what's weak, dull or unclear in a film that isn't broken.

Pixar's Braintrust is the model: candid notes from peers who have no authority over the film. The
director doesn't have to take any note; the notes are there to find the problem.

## Contents

- Who critiques
- What they can perceive
- The first viewer
- Specialists
- How a note is written
- The director decides
- Before and after
- Rounds, and when to stop
- Without subagents

## Who critiques

| Critic | Knows | Answers |
|---|---|---|
| First viewer | Only the film: no brief, no script, no treatment | What it understood, expected, remembered and felt; where it got lost or bored |
| Specialists | The brief, and the parts of the plan their craft needs | What in their craft is weak, why, and what would fix it |
| The taste reader | The taste file and the verdict log | What this person would say first; where the film is being safe |

Critics are fresh subagents that didn't make what they judge. Give them labels, not authors ("cut
v2", not "the version you fixed"). Where you can choose models, use a different one from the
builder's: models favor work like their own. Run the first viewer before the others, and don't
show it their notes.

## What they can perceive

Say exactly what each critic got, and never let a critic, or yourself, claim to have watched or
heard what was only inferred.

- **An agent that takes video and audio natively** (some models accept a video file): give it the
  render. Still give it the timeline and `corte rhythm`'s report, and ask it to cite timecodes.
- **An agent that sees images and reads text** (most): it can't watch, so give it what time looks
  like in pictures and numbers:
  - contact sheets of every shot and every cut (`corte strip`), and a whole-film sheet of the
    render itself, timecoded (`corte strip out/film.mp4 --samples 24`): an older cut's file reads
    the same, with no rebuild;
  - dense samples where things happen, not only at even spacing: around each cut, each flag and
    hit `corte rhythm` gives, each motion peak and each line of dialogue;
  - motion paths of the things that move (`corte motion --output`);
  - the rhythm, `corte rhythm Film.ts out/film.mp4 --output out/rhythm.png`, its text and its
    picture: motion, cuts, loudness and intensity, second by second;
  - `corte timeline` for every sound and line, and `corte listen --json` for the mix: loudness,
    each line's margin over the music, and the words a transcriber actually heard; for a render,
    `corte listen out/film.mp4 --json`, its words phrase by phrase at their timecodes.
- **Nobody heard the music.** Without native audio, the score is judged from its plan (`score.ts`,
  the tempo map), `corte rhythm` and `corte listen`. Say so in the note: "from the loudness
  curve, the drop at 0:42 is 3 LU", not "the drop feels weak".

In every critique, list what was inspected at the top (which sheets, which samples, which reports),
so a note can be traced to its evidence.

## The first viewer

```text
You are seeing a short film for the first time. You know nothing about it beyond what's here.
<What you can perceive: the video file, or: contact sheets of every shot with timecodes, dense
samples round each cut and each event, its rhythm from corte rhythm, and a transcript of every line with its
time, from corte listen.> Look at all of it, in order, as if watching.

Then answer, citing the second for each:
1. What is this film about, and what is it trying to make you feel or do?
2. What did you expect would happen next, at each turn, and were you right?
3. Where did you lean in? Where were you confused? Where did your attention drift?
4. What will you remember tomorrow: one image, one sound, one line?
5. How did the ending land?
Say what you couldn't perceive (motion between samples, the music itself) rather than guessing.
Don't suggest fixes.
```

Its answers are evidence, not verdicts: when it misunderstood the film, the film is unclear there,
whatever the script meant.

## Specialists

Pick the critics the film needs, not all of them:

| Specialist | Looks at | Most useful when |
|---|---|---|
| Story | Point, setups and payoffs, the turns, the ending; whether it fails muted | Anything with a story or an argument |
| Editing | Shot lengths, where cuts land, joins, the shape `corte rhythm` shows | Always past the rough cut |
| Animation | Anticipation, weight, timing, holds, arcs; poses at full size (`corte frame --focus`) | Characters or objects that act |
| Cinematography | Framing, lens, camera moves, light, depth, where the eye goes | Space, 3D, staged scenes |
| Art direction | Palette, type, texture, consistency with `plan/look.md` | Every film at the fine cut |
| Sound | Motif, music against picture, voices over music, effects on hits, silences | Every film with sound |
| Originality | What's generic: the banned list, the corte skill's generated-looking defaults, what a hundred others would make | Studio and Full studio, at each cut |

Quick mode runs one critic with the story and editing questions; Studio runs the first viewer and
two or three specialists; Full studio runs the panel. Give each the brief, `plan/research.md`'s
banned list, its checklist from the corte skill's `references/review.md`, the rubric items of the
film's kind (`rubrics.md`), and the taste file.

## How a note is written

```text
[defect | weakness | taste]  <shot>  <timecode or frame>
Saw: <what is on screen or in the reports, quoted; and how it was perceived: sheet, sample, report>
Effect: <what it does to the viewer>
Cause: <what in the film produces it>
Alternatives: <two ways to fix it, different from each other>
```

- A **defect** is broken or wrong: illegible text, a cut on a frame of black, a line under the music,
  a wrong fact. It's fixed.
- A **weakness** is a choice that works against the film's intent: a stretch with no change, a
  peak spent too early, a joke whose setup isn't on screen. It's weighed.
- A **taste** is a preference: say whose (the critic's, or the taste file's). It's weighed lightly.

Every critique also names what **works** and must be kept: the image, the timing, the sound that
carries the film. Those frames are approved (`corte snapshot save`) before the next round touches
anything, so a fix can't break them unnoticed.

No scores out of ten, no total: a number hides which note matters.

## The director decides

You read every note, then decide: take it, take another fix for the same problem, or leave it, and
write which and why in `plan/review.md`. Don't average the notes, and don't apply them in the order
received. When two critics disagree, look at the evidence again yourself; when a note conflicts with
the taste file, the taste file wins on taste, never on a defect. When a note asks to reopen a
locked decision, follow `development.md`, Locks.

## Before and after

A fix is proven on the renders, not by having made it:

- render the revision with `--incremental`, and screen it beside the version before it in the
  screening room;
- run `corte snapshot check`: frames that changed should be the ones the note meant to change;
- sheet every cut the change touched, and the shots on either side, to check continuity;
- run the first viewer again on the revised sequence, with the earlier answers hidden from it, and
  compare: did the confusion at 0:40 go?

Equal frames say those frames survived, not that the film got better: that's for viewers to say.

## Rounds, and when to stop

Revise in rounds: critique, decide, fix, render, check. Stop when:

- a round finds no defect, and no weakness a first viewer would notice;
- a round finds only what the last round found, or variants of it (then the problem is upstream:
  go back a rung on the ladder in `development.md`);
- the budget for the mode is spent (tell the user what another round would likely fix, and what it
  costs); or
- the user says so.

There's no fixed number of rounds, and passing every checklist item proves the film isn't broken,
not that it's good.

## Without subagents

Do the same yourself in separate passes, each from the files alone: finish building, then read the
evidence cold as a first viewer before rereading the script, writing every note before fixing
anything. It's less independent: say so in `plan/review.md`, and lean on the user's screening.
