# Development: from pilot to film

How the chosen pilot grows into the whole film without losing what made it the choice. Studios
work out a film cheaply and in motion before making it expensive and final: story reels at Pixar,
previs in live action, animatics and animation tests at motion studios, blocking before polish in
character animation. This file adapts those to corte, where every stage is the same code at more
finish.

## Contents

- The ladder
- Keep the pilot
- The story reel
- Picture and sound together
- Test the riskiest thing early
- Rough cut, fine cut, polish
- Whole sequences and joins
- Locks, and reopening them
- Which stages a film needs

## The ladder

| Stage | What exists | What it decides | What a change costs |
|---|---|---|---|
| Treatment | One page (`directors.md`) | Which film | A paragraph |
| Pilot | A few seconds at audition fidelity | That the film works on screen | Already chosen |
| Script and boards | `plan/script.md`, a board per pose | What happens, in what order, how long | A line, or a board |
| Story reel | The whole film moving at its real timing, with scratch sound | Whether it plays: story, rhythm, staging, camera | A pose or a number in `timeline.ts` |
| Rough cut | Every shot blocked in corte, real timing, scratch or first sound | Story and rhythm, locked at its end | Blocking a shot again |
| Fine cut | Motion splined and timed, the look on every shot, real voices and score | Picture and sound | Retiming motion, recording voices again, reworking the score |
| Polish | Texture, finishing, the mix | Nothing new: only finish | Undoing finish work, and it breaks things |

Climb one rung at a time, and only as far as the decision at hand needs: a question about story
is answered in a reel, never by polishing a shot.

## Keep the pilot

The pilot is the seed: its `look.ts`, its motion, its sound and its code carry into the film. Don't
rebuild it from a fresh template; extend it. The moment the pilot showed is usually the film's peak:
build toward it, and keep it as good as it was (approve its frames with `corte snapshot save` so a
later change that breaks it shows up). Borrow from `studio/ideas.md` when another direction had the
better answer to a part of the film.

## The story reel

An animatic of one still per shot shows timing and sound but not motion, acting, camera or
transitions. The story reel adds them in two steps, both made of the film's own code:

1. **Pose reel.** List key poses per shot in `timeline.ts` (`poses: [0, 0.8, 1.7]`, seconds from
   the shot's start) and run the template's `animatic.sh`: each pose is drawn and held until the
   next, over the whole soundtrack. It shows staging, the key beats inside a shot and where the
   acting changes, in seconds of rendering, however heavy the film. A shot with no `poses` shows
   its middle.
2. **Blocked reel.** Write each shot as blocking: placeholder shapes for anything unfinished, at
   their key poses, moving between them simply (held, or one plain ease), with the real camera moves
   and the real transitions between shots. Render the whole film (`corte render`, `--incremental`
   from the second reel on). Now motion, camera and joins can be judged in time.

Screen each reel in the screening room against the one before (`out/reel-v1.mp4`, `out/reel-v2.mp4`),
and run a first viewer on it (`braintrust.md`). Change boards, timing and staging here: a change is
a pose or a number, not a rebuilt shot.

## Picture and sound together

A voice-over or a score locked before the picture is tested decides the film by accident. So in
development:

- **Scratch first**: scratch voices (a quick synthesized read), temp music (the score's motif and
  tempo map in `score.ts`, roughly orchestrated) and temp effects on the hits. They're there to be
  changed.
- **Change either side**: if a shot needs two more beats, the music gets two more beats; if a line
  lands better a bar later, the picture waits. The tempo map in `timeline.ts` is shared, so both
  move together.
- **Lock sound with the reel**: voices are cast and the score's structure fixed only when the
  story reel is approved. Then the real voices replace the scratch ones, timed with `corte timeline`,
  and `corte listen` checks every line stands over the music.

Music-led films (a music video, visual music) start from the track, which is fixed; there the
picture moves, and the reel checks that every section of the song has its own picture.

## Test the riskiest thing early

Name the shot most likely to fail (a 3D sequence, a generated character that must stay on model,
footage that must sync, a transformation, a sound that carries the film) and build it at final
fidelity right after the pilot is chosen: a **proof** (`directors.md`, Fidelity). If it can't be
done, the film changes now, while change is cheap. Keep the proof's code: it becomes the shot.

## Rough cut, fine cut, polish

- **Rough cut**: the blocked reel built out in corte, every shot at its real length, the real
  transitions, scratch or first sound. Judge story and rhythm: the rhythm report (the corte
  skill's `references/review.md`) against the shape the script meant, a first viewer, the story
  and editing specialists. At its end, timing is locked.
- **Fine cut**: every shot at final motion (anticipation, overshoot, settle; the corte skill's
  `references/motion.md`), the look on everything, the real voices and score. Judge picture,
  sound and every join.
- **Polish**: texture, grain, finishing touches, the mix at delivery loudness. Judge frame by
  frame; nothing new enters here.

Render each pass as a numbered file (`out/rough-v1.mp4`, `out/fine-v1.mp4`) and screen it.

## Whole sequences and joins

A film fails at its joins more than in its shots: a beautiful shot that breaks the rhythm of the
one before is a worse film. At every pass, review sequences whole, never shot by shot only:

- a contact sheet of every cut (the six frames before, the last before, the first after, six after);
- the rhythm report over the whole sequence;
- continuity across the cut: where the eye is when the cut comes and where the next shot puts what
  matters, the direction of motion, color and light, and the sound running through it.

## Locks, and reopening them

A greenlight locks something: the direction, the reel's story and timing, the rough cut's rhythm.
Locks exist so work isn't redone endlessly; they aren't promises never to change. Reopen one only
when evidence shows the locked choice fails (a reel that loses its first viewer at 0:40 because
the story beat isn't there), and say it to the user in one line, with the timecode and what
reopening costs. Write it in `studio/decisions.md`. Don't reopen for a taste or a reviewer's
preference, and don't keep going with a lock that the film keeps proving wrong.

## Which stages a film needs

| Film | Stages |
|---|---|
| A 15 to 30 second social piece | Pilot; pose reel; one build, reviewed whole |
| 30 to 90 seconds | Pilot; pose reel; blocked reel; rough cut; fine cut with polish |
| Over 90 seconds, or anything with characters that act | Every stage, a proof of the riskiest shot, a review at every pass |
| Music-led | The track first; a pose reel cut to it; then rough and fine cuts |
