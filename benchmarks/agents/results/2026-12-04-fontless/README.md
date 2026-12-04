# corte's initial deliveries again, after #106

The [first pilot](../2026-12-04/README.md) found every corte session spending part of its first
delivery on a blank font, because a film without text still had to declare one. #106 made fonts
optional for a film that draws no text. This run repeats corte's four initial deliveries with that
build (`claude/fontless`), with the same model, prompts, briefs and sounds; the other arms and the
revisions were not run again.

## What came out

All four films pass every check. None declares a font or writes one, and each rendered once.

| corte, initial | Tokens | Time | Tool uses | Renders |
|---|---:|---:|---:|---:|
| Before #106 (first pilot) | 106,088 | 150 s | 26.0 | 1 |
| After #106 | 92,216 | 68 s | 15.0 | 1 |
| Remotion (first pilot) | 65,040 | 55 s | 8.8 | 1 |

Means over the four runs. Per run: [`results.json`](results.json) and [`usage.json`](usage.json);
what each session wrote: [`initial/`](initial).

## What it says

- **The detour is gone.** Time per delivery fell by more than half and tool uses by 40%. corte's first
  delivery now costs about 1.4× Remotion's tokens and 1.2× its time, from 1.6× and 2.7×.
- **What's left is checking.** Every session read the docs and checked its film with
  `corte timeline`, the beat sessions with `corte check` too, then decoded frames and measured the
  sound with ffmpeg before answering. Remotion's sessions rendered and stopped.
- **One session still typed a tempo.** corte-beat-1 wrote the beat as `now.fps / 2` (120 BPM)
  inside its view, while its shots took their length from `Tempo.bars(1)`. A revision to 100 BPM
  would move the cuts and leave the flashes behind. The other beat session put the square in a
  `Film.overlay` timed by `Tempo`.

## Limits

The same as the first pilot's: two sessions per brief, one model, simple films. Variance between
sessions is large next to the differences here (85k to 104k tokens for the same brief).
