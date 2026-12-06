# Pilot, 2026-12-04

Three arms (corte, Remotion 4.0.548, Revideo 0.11.0), two briefs (`dialogue`, `beat`), two
independent sessions each: 12 initial deliveries and 12 revisions, all run by the same model with
the prompts in [`prompt.md`](https://github.com/fedeya/corte/blob/main/benchmarks/agents/prompt.md). corte was the package built from the stack as it stood that day (`claude/release-fixes`).

## What came out

Every film passed: 24 of 24, none with a regression after its revision. They were scored again once review tightened the checker (the square's footprint, each shot filling the frame, the end of short sounds, silence outside the brief's sounds), and all still pass.

| Arm | Phase | Tokens | Time | Tool uses | Renders |
|---|---|---:|---:|---:|---:|
| corte | initial | 106,088 | 150 s | 26.0 | 1 |
| Remotion | initial | 65,040 | 55 s | 8.8 | 1 |
| Revideo | initial | 118,161 | 219 s | 31.3 | 4–7 |
| corte | revision | 62,566 | 35 s | 8.3 | 1 |
| Remotion | revision | 58,332 | 41 s | 7.0 | 1 |
| Revideo | revision | 59,946 | 57 s | 7.3 | 1–3 |

Means over the four runs of each arm; renders as a range. Per run: [`results.json`](results.json)
and [`usage.json`](usage.json).

What each revision changed, outside the sounds (the full diffs are in [`revisions/`](revisions)):

| Run | Source lines changed | Sound copied into `public/` | Lengths or totals retyped |
|---|---:|---:|---|
| corte-dialogue-1 | +3 −0 | — | none |
| corte-dialogue-2 | +2 −0 | — | none |
| corte-beat-1 | +10 −11 | — | none (see below) |
| corte-beat-2 | +2 −2 | — | none |
| Remotion-dialogue-1 | +15 −10 | b.wav | b.wav's length (`B_LEN = 1.8`) |
| Remotion-dialogue-2 | +13 −9 | b.wav | every frame after the yellow shot, and the film's length |
| Remotion-beat-1 | +7 −4 | click.wav | none |
| Remotion-beat-2 | +6 −5 | click.wav | the tempo, in two files |
| Revideo-dialogue-1 | +13 −9 | b.wav | b.wav's length in frames, and the film's |
| Revideo-dialogue-2 | +10 −7 | b.wav | the render range |
| Revideo-beat-1 | +6 −5 | click.wav, a padded hit | frames per beat, and the render range |
| Revideo-beat-2 | +5 −5 | click.wav | the render range |

## What it says

- **corte's revisions carried no facts by hand.** A longer take needed no change at all: the
  dialogue revisions only added the yellow shot (`Film.shot(Yellow, Effect.sleep("1 second"))`),
  and every later cut, sound and the film's length moved with `b.end`. The beat revisions changed
  the tempo layer and the order of the bars. Remotion and Revideo copied each new take into
  `public/` by hand, and seven of their eight revisions retyped a fact the sounds or the code already held: a
  take's length, the frames after the change (`from={120}`, `durationInFrames={303}`), the tempo
  in a second file, or a render range. Nothing would have caught a stale copy or a missed number. corte-beat-1's larger diff fixed its
  own first film: that one had written in the 0.5 s beat, and the revision replaced it with
  `Cut.beat` so the flashes follow the tempo.
- **corte's first delivery is the expensive one.** It cost about 1.6× Remotion's tokens and 2.7× its
  time. All four corte sessions report the same detour: a film with no text still has to declare
  a font, so each wrote a generator for a blank TTF (one first tried to copy a system font and was
  refused). That's [#106](https://github.com/fedeya/corte/issues/106). The rest went to reading
  the docs and checking the film with `corte timeline`, `corte inspect` and `corte listen`.
- **Revideo passed only after working around it.** Every initial session hit its rendering bugs:
  `waitFor` drifting cuts by a frame, the first frame of each sound dropped, one frame too many,
  the audio stopping at 8 s, and the mixer doubling a sound's level once another ended. Each took
  4 to 7 renders to find and patch. See [`notes.md`](notes.md).
- **Remotion's first delivery was the cheapest:** `<Sequence from durationInFrames>` over lengths
  measured with ffprobe and typed in, written once and rendered once. Those typed-in lengths are
  what its revisions had to find and change.

## Limits

- Two sessions per cell, one model: enough to find bottlenecks, not to rank tools.
- Two of the five revisions #61 lists (a longer line with an inserted shot; a new tempo with
  reordered bars). Nothing yet on transitions, captions, concurrent events, or fixing a local
  visual issue, and no fframes or HyperFrames arm.
- The checker grades timing and colour, not quality: these films are coloured shots and tones.
- "Lines with a number in them" in `results.json` is a coarse count; the table above was read
  from the diffs.
- Each revision was made from the same session's first film, not from one shared starting film,
  so it also measures how revisable that session left its own code.
- Sessions were told not to read outside their project; nothing enforced it.

[`initial/`](initial) holds what each session wrote for its first film.
