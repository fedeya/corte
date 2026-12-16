---
title: Listening to a mix
summary: Measure whether each line stands over the music, how loud the film is, and whether the words come through, with corte listen.
order: 6
---

A frame can't tell you whether a line is buried under the music. `corte listen` measures it from the mix: run it after every change to the sound.

## Running corte listen

```sh
corte listen Trailer.ts
```

```text
-16.4 LUFS · true peak -1.6 dBTP · platforms play at about -14

Voices, in dB over everything else, and what was heard
[67, 144)       +20.3 dB  ✓  NARRATOR: The pampas of Argentina.
[1579, 1661)     -4.0 dB  ✗  NARRATOR: Spot is now seeing in one bit.  → "Spock is now seeing help in one bit."

Warnings
frame 1579       52.6s  NARRATOR ("Spot is now seeing in one bit.") is 4.0 dB below the rest of the mix and may be hard to make out
```

- **Each line's margin**: how many dB it stands over what plays under it. Under 6 dB may be hard to follow; narration usually sits 10 or more over music. To fix one, [turn the music down under it](/docs/sound/mix#let-one-sound-turn-down-another).
- **Loudness**, in LUFS; most platforms play at -14. With `--loudness -14`, as `corte render` takes it, it hears the mix as delivered and warns if the limiter keeps it short.
- **True peak**, which should stay under -1 dBTP.

## Checking the words

With a speech recognizer installed, it also transcribes each line from the finished mix and compares it with the script:

```sh
corte install hearing      # Whisper small, 250 MB, MIT
```

When it hears a line differently, look for competing voices and check the words before you change the delivery.

## What the film listens to

For a film that uses [`Mix.listen`](/docs/sound/picture-from-sound), it lists each listening's quiet and loud (what `relative` reads as 0 and 1, in dBFS) and its onsets' frames:

```text
What the film listens to, in dBFS (its quiet and loud where it's heard: 10th and 90th percentile), and its onsets' frames
group Drums 30–150 Hz    -97.8 to -8.4 dB   onsets 0 30 60 90
music                    -29.4 to -7.2 dB   onsets 0 7 22 30 37 52 60 67 82 90 97 112
```

## Reading the report as JSON

`corte listen Film.ts --json`, and `Movie.listen` from a program, report dialogue in `lines` and the other roles in `sounds`. A transcriber you pass to `Movie.listen` may need its own services, and its errors come back as they are.

Each playback has a `balance` against everything else, other voices included, so of two overlapping speakers a loud one can drown a quiet one. Levels include what sidechains, delivery loudness and the limiter did to the mix.

| `balance` | Means |
|---|---|
| `Measured` | Its `level` and the `rest`, in LUFS; their difference is the `margin` in dB, positive when the playback is louder |
| `Shared` | An effect, named by its `stage`, processed it together with others, so it has no margin of its own |
| `Silent` | The finished mix is silent there; recognition skips it |
| `BelowGate` | The mix has sound there, but this playback never rose above -70 LUFS |

`line.dialogue` has all voices together, `voice` over `under`, before the master's inserts and limiter. `recognition` is `silent`, `unrequested` (no recognizer), `noWords` or `recognized`; only a recognized line has a score. `window` places a playback in the selection (add `selectionStart` to `startFrame` for the film's frame), `through` lists the nests it's in from the outside, and `index` numbers it in its cut, for this edit only.

The meter compares 400 ms blocks every 100 ms, counting only blocks above the gate and within 15 LU of the playback's loudest. It stops where the playback's source ends, so a reverb tail after it counts as background for another sound.
