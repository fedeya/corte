# Director benchmark

Whether a change to the `corte-director` skill makes better films: a creative evaluation, kept apart
from the [agent pilot](../agents), which grades technical conformance. The agent pilot asks "did it
make what was specified?"; this asks "would people rather watch it?", and the answer comes from
people watching, blind.

Nothing here has been run yet. The skill's v2 (directors, pilots, screening, story reels, critique)
is a hypothesis; this is how to test it against v1 before saying it's better.

| File | What it is |
|---|---|
| [`briefs.md`](briefs.md) | The public briefs, versioned: what each film is for, its kind and length, nothing about how to make it |
| This README | The protocol: arms, what's held fixed, how films are compared, what's recorded |

## Arms

| Arm | Skill |
|---|---|
| `v1` | `skills/corte-director` at `85b6454e` (writers' room, style frames, one-still animatic), the baseline |
| `v2` | `skills/corte-director` as of the change under test |
| Ablations, once v2 is measured | v2 with one directors' pilot instead of three; static style frames instead of pilots; one reviewer instead of the braintrust; no research step |

Ablations separate what the workflow does from what spending more does: report each arm's tokens
and time beside its films, and compare v2 against v1 given the same budget as well as unbounded.

## What's held fixed

For every arm of a comparison: the model and its version, the agent harness and its tools (subagents
or not), corte at one commit, the machine (`corte doctor --json` saved with the run), the brief and
its assets, autonomous mode (the agent chooses at every gate, so no person steers one arm more than
the other), and a time and token cap per film, the same for both arms unless the comparison is
about budget.

Run each brief three times or more per arm: one run of a creative process says little.

## Briefs

`briefs.md` holds the public set, one per kind the skill claims to handle: product launch,
dialogue-free short, music video, comedy, documentary or history, psychedelic or experimental
sequence, scientific explainer, cinematic trailer, UI or product demo. Each says what the film is
for and who watches it, its kind, its length and format, and any facts or assets it must use, never
how to make it.

**Held-out briefs** test whether a gain generalizes: keep a second set out of this repository (on
the `bench` branch, written after the skill change is frozen, or held by the person running the
evaluation), so no one tunes the skill to them. Claim an improvement only when it holds on them too.

When a brief changes, bump the set's version in `briefs.md` and never compare runs across versions.

## Comparing films

People judge; models assist. For each brief, put one film from each arm in a screening (the
corte-director skill's `scripts/screening.ts`, with `"blind": true`), in random order, labeled A and
B, with no arm, no treatment and no transcript of the process. Each judge:

1. watches both whole, with sound, in turn;
2. picks the one they'd rather watch again, or neither;
3. answers, for each, yes / partly / no with a timecode where it applies:
   - did it do what the brief asked (fulfillment)?
   - did you understand what was happening (clarity)?
   - was there something you hadn't seen before (originality)?
   - was it well made: picture, motion, editing, sound (craft)?
   - did picture and sound work as one (integration)?
   - did it make you feel something, and what (impact)?
   - what one moment will you remember (memorability)?
4. notes anything broken, separately.

Keep the answers apart: don't add them into a score. Report the pairwise preference with how many
judges and how much they agreed, and each criterion as counts. Use at least five judges per pair,
some who know film and some who don't. A model judge can be added as one more voice, labeled as
such, with what it perceived (`references/braintrust.md` in the skill), and its agreement with the
people reported; never as the verdict.

## What else to record

- **Technical correctness**, separately: does the film render, pass `corte check`, hit delivery
  loudness, run its length.
- **Diversity** across a run's directions: a judge's similarity rating of each pair of pilots, as
  Dow et al. measured divergence.
- **Pilot to final**: does the final film keep what the chosen pilot promised? Screen them side by
  side.
- **Improvement after notes**: give each arm the same scripted note on its delivered film, and
  compare the revision with the original, blind.
- **Cost**: tokens, tool calls, wall time and renders per film, per stage.
- **Failures**: films that didn't finish, and why; disagreement between judges, and on what.

## A run

Each run keeps, outside the repository (as the agent pilot's runs do, on the `bench` branch): the
brief and its version, the arm and its commit, the model, `corte doctor --json`, the whole project
folder (`plan/`, `studio/`, `out/`), the harness's usage, and the judges' answers. With those, a run
can be screened again and a later skill change compared against it.

## Turning results into the skill

A lesson goes into the skill when it holds across briefs and runs and on the held-out set: say in
the change which runs showed it. A result that didn't hold is worth writing down too, so the next
change doesn't try it again blind. Watch for overfitting: a skill that wins on these briefs by
recognizing them has learned nothing.
