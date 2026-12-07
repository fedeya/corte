# Sound

Music, voices, effects and the mix: what to put where, and how to check what you can't hear.
Frames are at 30 fps. The API is in `corte-api.md`; files and licenses in `tools.md`.

## Contents

- The sound plan
- Where a sound comes from
- Music on the grid
- Voices
- Effects
- Silence
- The mix
- Loudness and delivery
- A picture that follows the sound
- Checking what you can't hear

## The sound plan

Write it down before building, beside the script, as part of the design:

- **Music**: which (a track the user may use, one from a library with its license, or a score
  synthesized on the grid), its BPM and first downbeat, and how it changes with the story: where
  it builds, drops out, turns, ends.
- **Voices**: who speaks, with which model and voice, through which filter (a radio, a phone, a
  hall).
- **Effects**: one for every visible hit, and the bed under each place (a room tone, a crowd, a
  machine).

Most feed video autoplays muted, so the film should work muted, and sound should reward whoever
unmutes it: music that turns with the story, hits you feel, voices with character.

## Where a sound comes from

As a look comes from the subject (`design.md`), so does a sound. Before choosing any stock effect,
list five sounds only this world makes, and build them: a projector's clatter at eighteen frames a
second, the 2,525 Hz beep that keyed a radio from the Moon, a record's crackle, a cowbell on the
pampa, a moo through formants. Most are a few lines of `Sound.synth` (`corte-api.md`):

- **A bed**: filtered noise for wind, rain, a room, a crowd; `noise() * gain`, smoothed.
- **A tone**: a sine or a few, for beeps, hums, test signals, a theremin glide.
- **A mechanism**: a short noise burst repeated at the machine's rate (a projector, a clock, a
  typewriter), slightly irregular.
- **A voice-like sound**: a buzz through two or three band-pass filters at vowel formants (a moo,
  a groan, a robot), or FM (`score.md`).
- **Wear**: crackle (rare loud clicks over a faint hiss), tape wow (a slow pitch wobble), a
  bitcrush for an old machine.

corte's built-in effects (`Foley.impact()`, `whoosh`, …) are placeholders and glue: fine for a hit,
never the film's signature.

## Music on the grid

- Frames a beat: `fps × 60 / BPM`. At 30 fps, 120 BPM is 15 frames, 128 is 14.06, 140 is 12.86,
  150 is 12. Tempos with whole frames a beat at 30 fps: 60, 72, 75, 90, 100, 120, 150, 180. That's
  for planning: the timeline waits in beats, `Tempo.beats(n)` and `Tempo.next("beat")`, which keep
  each moment exact, and a view counts from the beat's line, `Video.since(now, beat.from)`.
- A track you were given: find its BPM (often in the file name or metadata; otherwise count beats
  over 30 seconds) and where its first downbeat is, in seconds. Set the BPM in `timeline.ts` and
  play the track from that downbeat on a bar line, `Sound.play(track, { trimStart: "0.42 seconds" })`,
  so its beats fall on the film's.
- A synthesized score: `score.md` has how to write it (a motif first, instruments from the
  subject's world, a tempo map, an arrangement that changes at every section) and the recipes:
  drums, acid bass, bells, plucks, pads, chiptune, reverb and delay. `templates/film/score.ts` is a
  scaffold with that structure, not a sound to keep.
- The music changes where the story changes: a new section, a drop, a key change, a stop. Music
  that runs unchanged under a whole film flattens it.
- On TikTok, sound is on, and TikTok's own research reports tracks above 120 BPM raise
  view-through (a platform's figure for its feed).

## Voices

| Model | Use it for |
|---|---|
| `supertonic-3` | Anything not in English: Spanish, French, German, Portuguese, Japanese and 26 more; ten voices, `F1`–`F5` and `M1`–`M5` |
| `kokoro` | English narration: `af_heart`, `af_bella`, `am_michael`, `bm_george` and more, American and British |
| `kitten-nano` | Small English parts and characters: `Bella`, `Luna`, `Rosie`, `Kiki`, `Jasper`, `Bruno`, `Hugo`, `Leo` |
| `chatterbox` | A part that has to act: a villain's threat, a scream, a whisper, in 19 languages; `intensity` from 0 flat to 2 a shout; any voice copied from a recording. Slow, so keep it for the lines that need it |

- **Cast** like a director: one narrator for the whole film; every character a voice of their own
  that you'd tell apart with your eyes closed; a filter for where they are (`Futz.radio()` for a
  speaker, `Futz.telephone()`, `Futz.megaphone()`, `Futz.hall()`, `Futz.cave()`, `Futz.nextRoom()`). Each is a `Speech.Voice` class, cast
  once in `Film.ts`. Starting points:

  | Want | Try |
  |---|---|
  | A deadpan documentary narrator, British | `kokoro` `bm_george` at 0.9 to 0.95 (Turbina's) or `bm_lewis` |
  | A warm, plain narrator, American | `kokoro` `af_heart`, `am_michael` |
  | A bright or young character | `kitten-nano` `Kiki`, `Bella`, `Jasper` |
  | An announcer, an arcade, a robot | `kitten-nano` through `Futz.megaphone()`, `Futz.stadium()` or `Futz.robot()` |
  | A monster, a ghost, a chipmunk | any voice through `Futz.monster()`, `Futz.ghost()`, `Futz.chipmunk()` |
  | A line that shouts, threatens or breaks | `chatterbox` with `intensity` 1.5 to 2 on that line, its voice declaring `acts: ["intensity"]` |
  | Spanish, French, German, Portuguese, Japanese… | `supertonic-3` with `language`, `F1`–`F5` or `M1`–`M5` |

- **Audition**: you can't hear the voices, the user can. Before the script gate, say one line of
  the script with two or three candidate voices (a scratch film whose timeline says it once in
  each, then `bunx corte render audition.ts --output out/audition.wav`, the sound alone) and let the
  user pick.
- `speed` from 0.9 to 1.1. Past that, cut words instead.
- `kokoro`, `kitten-nano` and `supertonic-3` read a line as written: no emotion, emphasis or pitch
  to ask for. What directs their reading is the text and the time around it: punctuation (a full
  stop lands, a question rises, an ellipsis trails), short lines split where a breath goes, a
  faster `speed` for panic and a slower one for a punchline, and the silence before a reaction. A
  line that has to act, a threat, a shout, a whisper, is `chatterbox`'s with `intensity`, or a
  cloud voice's, ElevenLabs (`tools.md`); a sung line is a recording's.
- Spell numbers and acronyms as they're said, and give the caption the written form.
- Lines follow each other, since `say` waits until a line is said: pause between them with
  `Effect.sleep` in seconds: 0.15 to 0.25 between lines of one speaker, 0.25 to 0.5 between
  speakers, half a second or more before a punchline lands.
- The user's own recording: `Assets.sound("Take", file, { role: "dialogue" })`, declared in
  `assets.sounds` and played with `Sound.play`. It isn't captioned: put its words on screen
  yourself, or cast a voice with it (`tools.md`). To key the picture to its words, transcribe it
  with word timestamps (`tools.md`) and return each word's moment as a mark,
  `Moment.add(start, Duration.seconds(word.start))`.
- Supertonic's license asks you to say the voice is machine-generated (in the credits) and to
  impersonate no one. A cloud voice casts a voice as a model does: ElevenLabs is
  `Villain.toLayer(ElevenLabs.voice(id, { model, language }))`, any other service
  `Narrator.toLayer({ speak })`, and `Speech.cached` keeps its takes in corte's cache so a line
  isn't paid for twice (`tools.md`).

## Effects

- An **impact** sits on the contact frame, or two frames after the picture: the eye forgives
  sound up to two frames late and notices it one frame early.
- A **riser** ends exactly on the reveal. A **whoosh** peaks on the fastest frame of the move it
  goes with, so it starts a little before it. Don't work out where they start: play them where
  the moment is and say which of their points lines up with it, `sync`.
  `Sound.play(Foley.riser({ length: "2 seconds" }), { sync: "end" })` at the reveal,
  `Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" })` at the move's fastest.
- Layer for the big moments (an impact with a low boom and a click on top); keep whooshes
  restrained: a whoosh on every move is noise.
- A bed under each place (room tone, wind, a crowd, a projector) makes a picture a place. Build
  one with `Sound.synth` and a little seeded noise, played with `Sound.loop` under its shots.
- corte's effects: `whoosh`, `impact`, `click`, `clack`, `snip`, `shing`, `zap`, `powerDown`, `chop`,
  `kaching`, `chime`, `sweep`, `riser`, `pop`, and `Sound.synth(name, { length, render: (age, noise) => sample })`
  for anything else. Every one is synthesized: nothing to license, same on every render.
- For effects corte can't synthesize well (a real door, a crowd laughing, rain), use a CC0 file
  (`tools.md`), declared with `Assets.sound`, and credit it.

## Silence

A gap before an impact makes it hit harder, and silence only works against sound. Pull the music
out a third to two thirds of a second (10 to 20 frames) before a reveal or a punchline,
the held beat wrapped in a fade, `yield* Effect.sleep("0.5 seconds").pipe(Mix.fade("music", { to: 0, over: "0.15 seconds" }))`,
then land the hit on the downbeat, `Tempo.next("bar")`. After the end card's sting, let the last chord ring out rather than
cutting it.

## The mix

- **Speech at least 10 LU above music**, and 15 above ambience. A film's mix dips every `music`
  and `ambience` sound under every line with a compressor: about 10 dB under a normal voice, less
  under a quiet one, such as a recording played as dialogue. Start from a music `gain` of 0.3 to
  0.5 under narration and 0.6 to 0.9 where nothing is said, bring a role down around a line with
  `effect.pipe(Mix.fade(role, { to, over, release }))`, and measure with `corte listen`, which gives every line's margin,
  a recording's too. Dense synthesized loops are louder than they look: they often end near 0.1.
- Effects sit under the voice too; an impact louder than the line it lands on hides the line.
- Sounds that share a space share a group: `Mix.group("Hall", { role, filters: [Mix.reverb(…)] })`
  and `through: Hall` on each, so they ring in one room rather than each in its own. A voice's
  level, side and color belong on its class (`{ gain, pan, filters, through }`), not on every line.
- corte's mix ends in a limiter that holds its true peak, between samples too, under −1.5 dBTP,
  so an encoder doesn't clip it; `corte listen` prints the true peak. A mix pushed into the
  limiter sounds squashed: raise the quiet parts rather than everything.

## Loudness and delivery

| Destination | Target |
|---|---|
| Social and the web (YouTube, X, TikTok, Instagram, LinkedIn) | −14 LUFS integrated, true peak −1.5 dBTP or lower |
| AES recommendation for online video | −16 ±1 LUFS, −1 dBTP |
| Broadcast (EBU R 128) | −23 LUFS, −1 dBTP |

YouTube turns louder uploads down to −14 but never turns quieter ones up, so a quiet film plays
quiet. corte's own mix often comes out around −20 LUFS: deliver it at the destination's loudness
with `--loudness`, and listen to it the same way, since `corte listen` without it measures the mix
as it's mixed:

```sh
bunx corte render Film.ts --output out/film.mp4 --loudness -14
bunx corte listen Film.ts --loudness -14   # what that delivers: -14.0 LUFS, its true peak, the lines
```

In code it's `loudness` on `Movie.render`, `Movie.soundtrack` and `Movie.listen`. The whole mix is
turned by one gain before its limiter, so the voices stand as far over the music as before and no
peak passes −1.5 dBTP. It's measured over the whole film: `--scene Hook` gets the film's gain and
sounds as it does in the film. It's turned up no further than where the limiter would pull the
peaks down more than 3 dB, so a mix with loud hits over quiet parts stays short, and `corte listen`
says by how much: turn the loudest sounds down rather than everything up. Where it's delivered
belongs on the command line, since one film goes out at −14 for the web and −23 for broadcast; a
`Mix.loudness` on the master is the film's own level, which every delivery starts from.

For a file corte didn't make, this skill's `scripts/loudness.sh` measures it and normalizes it,
copying the picture. The skill's folder is the one its SKILL.md was loaded from:
`.agents/skills/corte` when it's installed in the project (`skills/corte` in the corte repository):

```sh
.agents/skills/corte/scripts/loudness.sh in.mp4                # measure
.agents/skills/corte/scripts/loudness.sh in.mp4 in-final.mp4   # -14 LUFS, -1.5 dBTP
```

The delivered audio is AAC-LC stereo at 48 kHz, which is what corte writes.

## A picture that follows the sound

A visualizer, a mouth that opens with a voice, a ring that swells with the bass, a cut on every
kick: read the sound the film plays rather than animate a guess of it. `Mix.listen` in the
timeline, a `Mix.Listening` in the shot's props, `Cut.level`, `Cut.spectrum`, `Cut.waveform` and
`Cut.onset` in the view (`corte-api.md`, Sounds).

- **Listen to the narrowest thing that moves the picture.** A mouth listens to its voice, not to
  the mix, or the music opens it. A pulse on the kick listens to the music's lows,
  `{ hz: { from: 30, to: 150 } }`, not the whole track, or every hat flashes it. A meter of what
  the audience hears listens to `"mix"`, ducked under the voices as they hear it.
- **Read it relative.** `{ relative: true }` reads 0 at the listening's quiet and 1 at its loud,
  so turning the music down for a line doesn't shrink what swells with it, and no range has to be
  guessed. Read dBFS only when the picture should follow the level as heard, a meter: then map the
  quiet and loud `corte listen` lists with `Animation.interpolate`, and run it again after the mix
  changes.
- **Hits are onsets, not thresholds.** `Cut.onset` is the last hit and the next, as `Cut.beat` is a
  beat: a flash is a few frames from `on.from`, a decay a few frames from it too
  (`Video.since(now, on.from)`), so it doesn't stretch to the next hit or the film's end. After the
  last hit there's no `to`. A level over a threshold flickers on a sustained note and misses a quiet
  hit.
- **Check it on frames.** `corte frame` at an onset's frame from `corte listen` and at a frame
  between two: the picture should differ. `corte strip` over a bar shows the motion.

## Checking what you can't hear

- `bunx corte timeline Film.ts` gives every sound's and line's frames, and warnings about a voice
  over its own last line, or a sound before or past the film.
- Its `silences` (a `silence` row in the text) are the beats between lines: the frames and seconds
  no line plays, the lines on either side, and what plays `under` it. Check each held beat there,
  not by subtracting frame ranges; an empty `under` is dead air, nothing at all plays.
- `bunx corte listen Film.ts` measures the mix as a whole, and each line against what plays under
  it, in dB: under 6 it warns that the line may be hard to make out; aim for 10 or more. After
  `corte install hearing`, it also transcribes every line with Whisper and marks it ✓ or ✗ by
  whether the words came through: the check for a line nobody can make out.
- `corte rhythm Film.ts out/film.mp4` reads a render's loudness second by second, and flags
  silences, drops and clipping (`review.md`, Verifying audio).
- A view that reads the sound: `corte listen` lists what the film listens to, its range in dBFS
  and its onsets' frames; draw a frame on an onset and one between.
- Then ask the user to listen, with specific questions: is every line clear over the music?
  Does the hit at 0:12 land? Is anything too loud, or too quiet?
