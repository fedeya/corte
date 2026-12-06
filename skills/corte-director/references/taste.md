# The taste file

A generic judge leans toward the conventional: reward models penalize unconventional images even
when they match the prompt, and designers disagree with each other more than they agree. A judge
told only to "act as the user" agrees with them poorly. What works is a written profile of the
person built from their own choices, retrieved as examples when judging, and checked against
picks they've already made. That is the taste file: it persists across films, every writer, art
director, judge and reviewer reads it, and every gate and every reaction adds to it.

## Contents

- Where it lives
- What it holds
- How judges use it
- How it grows
- A template

## Where it lives

`taste.md` in the folder the films live in (the project root unless the user keeps films
elsewhere). If `~/.config/corte/taste.md` exists, read it too: it's the user's taste across
projects. Create the file after the first brief if there is none, and tell the user it's there:
it is theirs to read and correct.

## What it holds

- **Weights**: what this person values most, in their order (for example: visual ambition,
  then the experience, then tight writing). Rubric items they don't value stop deciding
  rankings, but still catch what's broken.
- **Spectrum**: rows of opposites, each with where they stand and a real example from their
  history as the anchor, since one person's "extreme" is another's "mild" (10up's design
  spectrum): restrained to maximal, polished to raw, story-led to spectacle-led, tight to
  immersive, typographic to illustrative, deadpan to loud, short to long.
- **Loves and dislikes**: each a structured attribute, with their words verbatim, the film, the
  date, and how many times it has been confirmed. When they contradict an entry, log the
  contradiction next to it rather than overwriting it.
- **Verdict log**: every pick at a gate as a pair ("chose B over A, because…"), and every edit
  they made to a file, turned into a preference ("cut the narrator's second line: prefers the
  picture to carry the joke").
- **Their films ranked**, with their reasons.

## How judges use it

Every judge in the writers' room, the look room and the review gets, besides the rubric, a
"this viewer" block: the weights, the top loves and dislikes, and the three to six most similar
past pairs from the verdict log as worked examples. It returns two verdicts, kept apart:

1. **Craft**: rubric failures, with evidence. The craft floor never moves.
2. **Predicted pick**: which option this person would choose, and how sure it is. When it isn't
   sure, the question goes to the user.

Calibrate before a room when the log is long enough: have a fresh judge predict a few past
pairs it hasn't seen. If it gets fewer than about seven in ten right, rewrite the profile from
the log before trusting it.

## How it grows

- At every gate, append the pick and why to the verdict log.
- When the user edits something, write the preference it reveals.
- After delivery, ask three questions and record the answers verbatim: what struck you? Which film
  should it have felt more like? What do you never want again?
- When the user ranks or reacts to films, add them with their reasons.
- Every few films, rewrite the weights and the spectrum from the log: people find their criteria
  by judging work, so the profile drifts, and should.

## A template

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
- <attribute>: "<their words>" (<film>, <date>, confirmed ×n)

## Dislikes
- <attribute>: "<their words>" (<film>, <date>, confirmed ×n)

## Verdict log
- <date> <gate>: chose <X> over <Y>, because "<their words>"

## Their films, ranked
1. <film>: <why>
```
