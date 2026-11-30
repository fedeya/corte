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

Before fixing anything, get the reaction whole (Liz Lerman's Critical Response Process):

1. **What struck them**: ask what stayed with them, where they leaned in, where they drifted.
   Write their words verbatim, with timecodes, in `plan/review.md`.
2. **Your questions, neutral ones**: "what did you expect after the cube appeared?", not "was
   the cube too long?". Ask which film it should feel more like.
3. **Reflect back** what you heard ("what I'm hearing is: the trip is great, and the setup
   before it takes too long") and let them correct it.

Record what struck them in the taste file (`taste.md`): reactions to a finished film are the best
evidence of taste there is.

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

1. **Emotion and story**: reopens the script and the animatic.
2. **Rhythm and timing**: shot lengths, holds, where hits land. Then the timing is locked.
3. **Picture**: composition, hierarchy, eye trace, color.
4. **Sound**: music, voices, effects, the mix.
5. **Polish**.

Don't polish a shot whose beat may still change, and don't reopen a locked gate (the look, the
timing) without saying so.

## Vague notes, translated

| Note | Check |
|---|---|
| "Meh", "boring" | Does intensity rise (`scripts/rhythm.py`)? Is there a section that looks and sounds new? An image they haven't seen before? A dead stretch with no change? Is it about the tool rather than something else? |
| "Make it pop" | Which thing should stand out, against what? Then contrast, scale, saturation, a motion accent on the hit, a sound on it |
| "It feels off" | Walk Murch's list from the top: is the emotion right, the story clear, the rhythm right? Then the taste file |
| "It drags" | Find the stretch in the rhythm report; cut beats, not frames: remove the weakest beat whole |
| "Too much" | Remove one accessory per shot (a glow, a label, a second move), then look again |
| "I don't get it" | The story fails muted, or the setup is missing: show it before saying it |

When they can't say what they want, render two versions of the frame or the shot (an A/B strip)
and let them pick. The pick goes in the taste file's verdict log.

## Making the changes

- Write the notes as P0 (broken), P1 (weak) and P2 (polish), each with its frame, layer and fix.
- One consolidated round per gate, two at most, then deliver.
- Re-render only the shots that changed (`render.sh` with their names), and compare their sheets
  before and after, so a fix doesn't break what worked.
- Number the versions (`out/film-v2.mp4`) and keep a changelog at the end of `plan/review.md`.
