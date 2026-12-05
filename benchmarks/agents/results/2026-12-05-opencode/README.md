# corte and Remotion again, with another model

The earlier runs ([pilot](../2026-12-04/README.md), [after #106](../2026-12-04-fontless/README.md),
[after #109](../2026-12-04-fonts/README.md)) ran their sessions as Claude subagents. This one ran
every session with the opencode CLI (`opencode run -m openai/gpt-6.2-sol#high --auto`), so its
figures don't compare with theirs: it ran corte's arm and Remotion's again, side by side. corte was
built from the top of the stack (`claude/frame-rates`, #114), where `Cut.beat` gives the beat's line
and the next as moments (#111). Remotion, the prompts, briefs and sounds are as in the pilot; Revideo
was not run. The four sessions of an arm ran at once, corte's first, then Remotion's.

## What came out

All 16 films pass every check, with no regressions after the revisions.

| Arm | Phase | Tokens, last step | Tokens, all steps | Time | Tool uses | Renders |
|---|---|---:|---:|---:|---:|---:|
| corte | initial | 52,987 | 606,263 | 101 s | 34.0 | 1 |
| Remotion | initial | 46,575 | 640,263 | 205 s | 49.5 | 1–3 |
| corte | revision | 36,527 | 317,774 | 73 s | 23.0 | 1 |
| Remotion | revision | 30,627 | 246,070 | 70 s | 28.3 | 1 |

Means over the four runs of each arm. "Last step" is the context of a session's last model call, the
nearest to what the earlier runs reported; "all steps" sums every call's context, which is what the
session cost. Per run: [`results.json`](results.json), [`usage.json`](usage.json) (last step, what
`score.ts` reads) and [`usage-cumulative.json`](usage-cumulative.json).

| Run | Revision's source lines | Facts retyped |
|---|---:|---|
| corte-dialogue-1 | +5 −0 | none |
| corte-dialogue-2 | +5 −0 | none |
| corte-beat-1 | +2 −2 | none: the tempo layer's bpm, and the bars' order |
| corte-beat-2 | +2 −2 | none: the tempo layer's bpm, and the bars' order |
| Remotion-dialogue-1 | +10 −4 | b.wav's length, in a comment and in frames (`bDuration = 54`) |
| Remotion-dialogue-2 | +11 −3 | b.wav's length (`bDuration = frames(1.8)`) |
| Remotion-beat-1 | +6 −5 | none: the bpm constant, and the hit moved into the green shot |
| Remotion-beat-2 | +4 −3 | none: the bpm constant, and the hit placed from the green bar's index |

## What it says

- **The beat films keep time from the tempo again.** Both corte beat sessions flashed the square with
  `Cut.beat` and `Video.since(now, beat.from)`, as `compositions.md` now shows, and set the bars'
  length with `Tempo.bars(1)`: the revision to 100 BPM changed the tempo layer and the order of the
  bars, and nothing else. After #109 both had written the beat's length as a constant and retyped it.
- **corte's dialogue revisions still carry nothing by hand.** Each added the yellow shot, and every
  later cut and sound moved with the take's end. Both Remotion dialogue revisions measured the new
  take and typed its length in.
- **With this model, corte's first delivery took half Remotion's time,** 101 s against 205 s, with
  fewer tool uses and one render each. Remotion's sessions rendered up to three times, two of them
  saying why: AAC padding at the end, and soft edges on the flash. In tokens the two are within the
  variance between sessions (corte's last step 1.14× Remotion's, its total 0.95×).
- **Revisions cost about the same in time;** corte's read more, 1.3× the tokens in all.
- **Every session checked its film the same way:** decoding every frame and matching the sound
  against the WAVs with ffmpeg, whatever the tool. None of the corte sessions reported a blocker.

## Limits

Two sessions per brief, one model, simple films (coloured shots and tones), two of the five
revisions #61 lists, and no Revideo, fframes or HyperFrames arm. The two arms ran in separate
batches, so the machine's load differed between them. Sessions were told not to read outside their
project; nothing enforced it.

[`initial/`](initial) holds what each session wrote for its first film, and
[`revisions/`](revisions) what it changed.
