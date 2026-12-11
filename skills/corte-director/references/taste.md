# The taste file and the lessons file

A generic judge leans toward the conventional: reward models penalize unconventional images even
when they match the prompt, and designers disagree with each other more than they agree. A judge
told only to "act as the user" agrees with them poorly. What works better is a written profile of
the person built from their own choices, retrieved as examples when judging, and checked against
picks they've already made. That is the taste file. The lessons file keeps the other half: what the
studio tried, and what happened.

## Contents

- Where they live
- Evidence: what people chose to watch
- What the taste file holds
- How judges use it
- How it grows, without overfitting
- Lessons
- Templates

## Where they live

`taste.md` and `lessons.md` in the folder the films live in (the project root unless the user keeps
films elsewhere). They're the user's: tell them the files are there, and that they can read and
correct them. Create them after the first brief if there are none.

They stay in the project. A reusable profile across projects lives in `~/.config/corte/taste.md`
and `~/.config/corte/lessons.md`, and only when the user asks for it: read them if they exist; copy
an entry there only with the user's yes. Never put the user's assets, private facts or other
people's names in them, and never send them anywhere.

## Evidence: what people chose to watch

Taste is clearest in choices between things the person actually watched and heard. Rank evidence
in this order, and say which kind each entry rests on:

1. **Screened**: a choice or a timecoded note in the screening room, between pilots, reels or cuts
   they played (`studio/notes.jsonl`). The strongest: they saw and heard it.
2. **Reacted**: what they said about a delivered film: what struck them, what they never want again.
3. **Edited**: a change they made to a file themselves, turned into the preference it reveals.
4. **Said**: what they told you they like, in the brief or in passing, including films they named.
5. **Inferred**: your guess from any of the above. Weakest; never stated as theirs.

A blind preference is better evidence of taste than an informed one: it wasn't swayed by the
description. When the two disagree, log both.

## What the taste file holds

- **Weights**: what this person values most, in their order (for example: visual ambition, then the
  experience, then tight writing). Rubric items they don't value stop deciding rankings, but still
  catch what's broken.
- **Spectrum**: rows of opposites, each with where they stand and a real example from their history
  as the anchor (restrained to maximal, polished to raw, story-led to spectacle-led, tight to
  immersive, typographic to illustrative, deadpan to loud, short to long).
- **Loves and dislikes**: each a specific attribute, never a whole film, with:
  - their words verbatim, the film, the reel and the second (`pilots-1 B at 0:04`), the date;
  - its **scope**: *lasting* (they said "always" or "never", or it held across two or more films),
    *this film* (a requirement of one brief: "it's for kids", "the brand is blue"), or *a guess*
    (inferred, not yet confirmed);
  - its evidence kind (above) and how many times it's been confirmed.
  When they contradict an entry, log the contradiction beside it rather than overwriting it.
- **Verdict log**: every choice at a screening, as "chose B over A and C, blind, because…", with what
  they rejected and why. Rejections teach as much as picks.
- **Their films, ranked**, with their reasons.

## How judges use it

Every director, judge and critic gets, besides its own brief, a "this viewer" block: the weights,
the lasting loves and dislikes, the relevant entries for this film, and the three to six most similar
past choices from the verdict log as worked examples. A judge returns two verdicts, kept apart:

1. **Craft**: defects and weaknesses, with evidence. The craft floor never moves for taste.
2. **Predicted pick**: which option this person would choose, and how sure it is (low, medium,
   high). When it isn't sure, the question goes to the user.

Calibrate before relying on it when the log is long enough: have a fresh judge predict a few past
choices it hasn't seen. If it gets fewer than about seven in ten right, rewrite the profile from the
log before trusting it.

## How it grows, without overfitting

- After every screening, append the choice, the rejected options and the reasons to the verdict log,
  and each timecoded note that reveals a preference to loves or dislikes.
- After delivery, ask three questions and record the answers verbatim: what struck you, and when?
  Which pilot or film should it have felt more like? What do you never want again?
- A preference becomes *lasting* only after it holds in two films, or the person says it's always
  so. Until then it guides, it doesn't decide.
- Don't let the file become a house style: one director in every studio round works from the taste
  file "one step further", and the others from the subject. A film shouldn't look like the last one
  because the last one was liked: the person liked that film, for that subject.
- Every few films, rewrite the weights and the spectrum from the log, show the user what changed,
  and let them correct it: people find their criteria by judging work, so the profile drifts, and
  should.

## Lessons

`lessons.md` is the studio's notebook: what was tried, on which film, what happened on screen, and
whether to try it again. Not taste (what this person likes) but craft (what works, and how, with
corte):

- experiments from `plan/research.md` and how they came out;
- techniques that worked, with the file and the shot where they live;
- what failed, and why, so it isn't tried again blind;
- gaps in corte a pilot or a build hit, and how they were worked around;
- what each mode actually ran: pilots, reels, render passes and rounds, and which round stopped
  finding anything.

Each entry names its film and its evidence (a screening, a critique, a render). Directors read the
lessons before treatments; a lesson is a starting point, never a rule.

## Templates

```markdown
# Taste

## Weights
1. …

## Spectrum
| Opposites | Where | Anchor |
|---|---|---|
| Restrained … maximal | | |
| Polished … raw | | |
| Story-led … spectacle-led | | |
| Tight … immersive | | |
| Deadpan … loud | | |

## Loves
- <attribute>: "<their words>" (<film>, <reel> at <time>, <date>; lasting | this film | a guess; screened | reacted | edited | said | inferred; confirmed ×n)

## Dislikes
- <attribute>: "<their words>" (… as above)

## Verdict log
- <date> <screening>: chose <X> over <Y, Z>, <blind | informed>, because "<their words>"; rejected <Y> because "<their words>"

## Their films, ranked
1. <film>: <why>
```

```markdown
# Lessons

- <date> <film>: tried <experiment or technique> in <shot, file>. Happened: <what the screening or critique showed>. Again: <yes | no | only when …>.
```
