# Notes: after the user watches

The film is delivered, the user watches it, and says something: "meh", "make it pop", "the middle
drags", "I love the cow". This is how to turn that into a better film without breaking what
works.

## Contents

- Reactions first
- Diagnose, don't obey
- The order of passes
- Vague notes, translated
- Making the changes

## Reactions first

Before fixing anything, get the reaction whole (after Liz Lerman's Critical Response Process,
whose steps are statements of meaning, the artist's questions, neutral questions, then opinions
offered with permission):

1. **What struck them**: ask what stayed with them, where they leaned in, where they drifted.
   The easiest way is the screening room (`screening.md`): the new version beside the last, a note
   typed at the second it's about. Write their words verbatim, with timecodes, in `plan/review.md`,
   and in `studio/notes.jsonl` when they gave them in chat.
2. **Your questions, neutral ones**: "what did you expect after the cube appeared?", not "was
   the cube too long?". Ask which pilot or film it should feel more like.
3. **Their opinions**: now what they'd change, if they want to say.
4. **Reflect back** what you heard ("what I'm hearing is: the trip is great, and the setup
   before it takes too long") and let them correct it.

Record what struck them in the taste file (`taste.md`): reactions to a film they watched are among
the best evidence of taste there is.

## Diagnose, don't obey

When people say something doesn't work, they are almost always right; when they say how to fix
it, they are almost always wrong (Neil Gaiman). So for each note write the symptom (what they
felt), the cause (what in the film produces it) and two candidate fixes, then choose. Pixar's
Braintrust has no authority: the director decides, and here that's you, with the user's taste.
Say what works too, so it's protected from the next round of changes.

## The order of passes

Walter Murch ranks what a cut must serve: emotion, story, rhythm, eye trace, the plane of the
screen, space. Never give up a higher one for a lower one. File every note under one layer and
fix the layers in order:

1. **Emotion and story**: reopens the script and the story reel.
2. **Rhythm and timing**: shot lengths, holds, where hits land. Then the timing is locked.
3. **Picture**: composition, hierarchy, eye trace, color.
4. **Sound**: music, voices, effects, the mix.
5. **Polish**.

Don't polish a shot whose beat may still change, and don't reopen a locked decision (the
direction, the timing) without the evidence and the cost, said in one line (`development.md`,
Locks).

## Vague notes, translated

| Note | Check |
|---|---|
| "Meh", "boring" | Does intensity rise (the corte skill's `scripts/rhythm.py`)? Is there a section that looks and sounds new? An image they haven't seen before? A dead stretch with no change? Is it about the tool rather than something else? |
| "Make it pop" | Which thing should stand out, against what? Then contrast, scale, saturation, a motion accent on the hit, a sound on it |
| "It feels off" | Walk Murch's list from the top: is the emotion right, the story clear, the rhythm right? Then the taste file |
| "It drags" | Find the stretch in the rhythm report; cut beats, not frames: remove the weakest beat whole |
| "Too much" | Remove one accessory per shot (a glow, a label, a second move), then look again |
| "I don't get it" | The story fails muted, or the setup is missing: show it before saying it |

When they can't say what they want, render two versions of the shot or the sequence, put them in
a screening side by side, and let them pick. The pick goes in the taste file's verdict log.

## Making the changes

- Write each note as a defect, a weakness or a taste (`braintrust.md`, How a note is written), with
  its timecode, its layer and the fix you chose.
- Consolidate the notes into one round of changes, then screen the result. Run another round while
  the person still has notes that matter and the budget allows; say what each round costs.
- Before the round, approve frames of what works, in each shot a note leaves alone and in the ones
  it touches: `corte snapshot save Film.ts --scene ending --frames 0,2s,4s`. Each is kept by its
  shot and its frame there, so a shot added or cut before it doesn't lose it.
- After the edit, `corte snapshot check Film.ts --json` draws only those frames: `unchanged`,
  `changed` (with `difference.box`, where, and a `diff` picture: approved, now, and the change in
  red), `missing` (the shot is gone, or shorter than the frame) or `incomparable` (another size,
  rate, backend or input). It never approves. Look at every diff: a change the note asked for is
  approved again with `corte snapshot save` for those frames, a cut shot's frames with
  `corte snapshot forget Film.ts --scene <shot>`; anything else is a regression to fix. A change
  over the whole frame, each pixel a little off (`pixels` near 1, `mean` low), is often grain or
  noise keyed to the film's frame, which moves when a shot before it does: key it to the shot's
  frame if it should hold still, or approve it again. Equal frames say those frames survived, not
  the whole shot, its transitions or its sound.
- Render the revision with `corte render Film.ts --output out/film-v2.mp4 --incremental`: what an earlier
  `--incremental` render drew the same is reused, and only what the note changed is drawn and encoded,
  whichever shots that reaches (`incremental.rasterizationsAvoided` and `misses` in `--json`). Compare the sheets of the
  shots it touched before and after, so a fix doesn't break what worked.
- Number the versions (`out/film-v2.mp4`), add each to the screening room beside the one before,
  and keep a changelog at the end of `plan/review.md`.
- Write what the round taught in `lessons.md` (`taste.md`, Lessons): which fix worked, which didn't.
