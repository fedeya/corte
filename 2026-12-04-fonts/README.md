# corte's arm again, after fonts became values

The [first pilot](../2026-12-04/README.md) ran three arms; [the second](../2026-12-04-fontless/README.md)
repeated corte's initial deliveries once a film without text no longer needed a font (#106). This
run repeats corte's arm, initial deliveries and revisions, on the build where fonts are values and a
film that declares none is set in Google's Inter (`claude/fonts`, #109). Same model, prompts, briefs
and sounds; Remotion and Revideo were not run again.

## What came out

All eight films pass every check, with no regressions after the revisions. No session declared or
wrote a font.

| corte, initial | Tokens | Time | Tool uses | Renders |
|---|---:|---:|---:|---:|
| First pilot | 106,088 | 150 s | 26.0 | 1 |
| After #106 | 92,216 | 68 s | 15.0 | 1 |
| After #109 (this run) | 83,844 | 64 s | 14.0 | 1–2 |
| Remotion (first pilot) | 65,040 | 55 s | 8.8 | 1 |

| corte, revision | Tokens | Time | Tool uses | Renders |
|---|---:|---:|---:|---:|
| First pilot | 63,000 | 35 s | — | 1 |
| This run | 59,281 | 34 s | 7.3 | 1 |

Means over the four runs. Per run: [`results.json`](results.json) and [`usage.json`](usage.json);
what each session wrote: [`initial/`](initial) and [`revisions/`](revisions).

| Run | Revision's source lines | Facts retyped |
|---|---:|---|
| corte-dialogue-1 | +3 −0 | none |
| corte-dialogue-2 | +9 −0 | none |
| corte-beat-1 | +5 −4 | the tempo, and the frames per beat worked out from it |
| corte-beat-2 | +6 −4 | the beat's length, and the frames per beat |

## What it says

- **The first delivery keeps getting cheaper,** about 1.3× Remotion's tokens and 1.2× its time.
  These briefs draw no text, so fonts as values change nothing in them: the difference from the
  second run is within the variance between sessions (77k to 105k tokens for the same brief here).
- **The dialogue revisions still carry nothing by hand.** A longer take needed no change; each
  only added the yellow shot, and every later cut moved with the take's end.
- **The beat films went back to typing the tempo.** Neither session used `Tempo` or `Cut.beat`:
  both wrote the beat's length as a constant, flashed the square with `Video.during` at frames
  worked out from it, and the revision retyped both for 100 BPM. In the first pilot both beat
  revisions changed only the tempo layer. The docs teach `Tempo.layer` and `Cut.beat` in
  `compositions.md`, but the films and views agents copy from don't show a flash on a beat, so the
  constant is what they reach for. That's a gap in the docs, not a failure the checker sees: the
  films pass.

## Limits

Two sessions per brief, one model, simple films, and only corte's arm, so the comparison with
Remotion's figures crosses runs.
