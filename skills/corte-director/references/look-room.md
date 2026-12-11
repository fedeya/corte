# The look room

How a look gets decided in stills: art directors propose looks, each proven with two style frames
rendered in corte, and a judge checks them. It's the writers' room for the picture, modeled on how
motion studios work (references, style frames, a locked look, then boards and animatic).

In this studio the look is part of each director's whole film, and it's chosen on the pilot, in
motion, not on stills. So the look room is a **study** (`directors.md`, Fidelity) a director runs
when its look has an open question before the pilot ("engraving or 1-bit?"), or that you run after a
direction is chosen, to extend the pilot's look to sections the pilot didn't show. Its frames are
never screened against another direction's pilot.

## Contents

- Why style frames
- Before the room: the look question
- Round 1: directions
- Round 2: the look judge
- Choosing
- Locking the look
- Films made of several looks

## Why style frames

A mood board gathers references; a style frame decides. It shows every decision for real: color
and light, the actual faces, composition and hierarchy, texture and depth, and it has to work
frozen, since motion doesn't rescue a weak composition. "One beautiful frame proves a moment;
two prove a language" (Art of Styleframe), so each direction is shown as two frames: the hero
shot, and one contrasting shot (busy against calm, day against night). Studios show two or three
directions, never more: with six, clients compare frames with each other instead of with the
brief. And never show a direction you wouldn't want picked.

Studios treat approval of a style frame as approval of the look: Giant Ant runs its process as
gates it intends never to go back through. Here a still can't prove how a look moves, so the look
is approved with the pilot, and the style frames serve the director's own choice before it.

## Before the room: the look question

Write the look question from the treatment (or, after a direction is chosen, the script), before
any frame, in `look.md` in the folder whose look it decides:

1. **Five answers** (Caroline Le): who it's for, who the protagonist is, what changes, the
   tone, and which images carry the most weight, literal or as metaphor.
2. **The adjectives, made specific.** The brief's words ("modern", "fun", "trippy") each answer
   "what kind of?": modern like what, fun compared with whom, trippy as in 1968 or as in a
   rendering glitch?
3. **Wrong for this film**: two directions that would fail, and why. When you can name what's
   wrong, you can aim.
4. **Banned**: the defaults that make a film look generated (the corte skill's SKILL.md lists
   them), `plan/research.md`'s banned list, and the dislikes in the taste file (`taste.md`).

Look for what the picture is made of in the subject before looking at other films: starting from
references, "you're apt to repeat what somebody else has already done" (Diego Contreras), and
"sometimes a reference doesn't exist, and that's probably a good thing".

## Round 1: directions

Art directors, subagents in parallel (or passes, one after another, without them), one angle
each; two or three angles are enough for a study:

| Angle | Asks |
|---|---|
| The subject's material world | What is this world made of: its objects, surfaces, printed matter, screens, light? |
| Through the protagonist's eyes | How does the hero see it? *Into the Spider-Verse*: "production design… from the standpoint of character", not of style |
| A medium or an era | Which medium could this film have been made in: an engraving, a 1-bit Mac, a Technicolor print, a VHS tape, a CRT, a printed manual? |
| No reference exists | A look you can't point to anywhere, from what only corte can do (a shader over any scene, a 3D world dithered to one bit, film inside film) |
| The user's taste, one step further | The taste file's loves, pushed past where the user has been |

Art director prompt:

```text
You are an art director proposing one visual direction for a short film. Treatment or script:
<treatment.md or plan/script.md>. Look question: <look.md>. Taste of the person it's for: <taste.md>.
Your angle: <angle>. Banned: <list>.

Propose one direction: a name, one sentence on the idea, and its tokens as numbers: four to six
named colors (hex) with a role each, the faces (real fonts you can name), type sizes, texture
(grain, dither, halftone, none) and the motion vocabulary (how things enter, leave, hit). Then
draw two style frames in corte, the hero shot (<shot>) and the contrasting shot (<shot>), at
full size, as `out/look/<name>-hero.png` and `out/look/<name>-contrast.png`, with `corte frame`.
Look at both frames before you finish. Return the name, the sentence, the tokens and the paths.
```

Every direction draws the same two shots, so the directions compare side by side and only the
style differs. Each art director works in a folder of its own (a copy of the film's `look.ts` and
the two shots), so their files don't collide.

## Round 2: the look judge

A fresh judge, who drew none of them, sees the frames labeled A, B, C… in random order, with the
script and the look question. For each direction it quotes what it sees, then answers yes, partly
or no:

1. The frames work frozen: composition, hierarchy and contrast hold without motion.
2. Every decision is visible: real faces, real colors, real texture, nothing placeholder.
3. The two frames read as one language.
4. It could only be this film: swap the subject and the look breaks.
5. Nothing from the banned list.
6. It can be built in corte for every shot, with what corte draws and the assets you can get.
7. There is at least one image the viewer hasn't seen before.

Then it compares the survivors in pairs, both orders, and gives two separate verdicts: **craft**
(the checklist failures, with evidence) and **predicted pick** (which this person would choose,
from `taste.md`, with its confidence). A low-confidence prediction goes to the user as a
question, not as a pick.

## Choosing

The director who ran the study chooses, with the judge's notes, and builds the pilot in that look.
To combine ("the colors of A with the type of B"), merge the tokens in `look.ts` and render the two
frames again; don't paste frames together. Keep the frames: the user may ask why the pilot looks as
it does. When the user wants a say in a look before the pilot (a brand with strict rules, say),
show them two or three directions at most, each by name with its two frames side by side, and
record the choice in the taste file's verdict log.

## Locking the look

The look is locked with the chosen pilot, and becomes:

- `look.ts`: the pilot's tokens, for every shot to use;
- the art bible in `plan/look.md`: its rules, do's and don'ts, what may never appear, with frames
  from the pilot as the reference;
- a color script: one small flat frame per shot, laid on one `corte strip`, mapping the color
  and light of the film from start to end, so the arc of the look is seen whole.

The story reels are drawn in the locked look. Reopening it takes evidence (`development.md`, Locks).

## Films made of several looks

When the story travels (eras, states of mind, worlds inside worlds), a look per section is the
point: Cuadro sets each era in its own film stock and type; a trip changes look at every stage.
Then design a token set per section, and one invariant that carries across all of them (a
melody, a character, a frame shape, a color that survives), so the film stays one film. The look
room proposes the system: the sections' looks as a color script, plus the invariant, with style
frames from two contrasting sections.
