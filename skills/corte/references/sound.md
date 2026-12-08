# Sound

Music, voices, sound effects, silence, and mixing in corte — separating mandatory delivery specs
and perceptual principles from craft choices. The API is in `references/corte-api.md`; asset
sources and licenses are in `references/tools.md`.

## Contents

- Mandatory delivery specs vs. creative choices
- Sound philosophy and spotting
- Building the world's own sounds
- Music and rhythm
- Voices
- Effects and A/V sync
- Silence and restraint
- The mix
- Loudness and delivery
- A picture that follows the sound
- Checking what you can't hear

## Mandatory delivery specs vs. creative choices

- **Mandatory (`TECH`)**: valid declared audio assets, no unintended clipping (true peak ≤ −1.5 dBTP
  on delivery), platform delivery loudness (`--loudness -14` web/social, `-23` broadcast) when
  delivering finished audio, AAC-LC 48 kHz (corte's default), and license/synthetic-voice
  disclosure in `assets/CREDITS.md`.
- **Perceptual (`PERC`)**: audiovisual synchronization detectability (ITU-R BT.1359-1), and
  speech-over-background intelligibility when dialogue must be clearly understood.
- **Craft & aesthetic (`CRAFT` / `AESTH`)**: how dense foley is, whether hits have sound effects,
  whether sound lives off-screen, how much silence to hold, and whether music changes or stays
  hypnotically steady. Derive these from the brief, genre, and references.

## Sound philosophy and spotting

Sound does not exist just to mirror every visible movement. Film sound theory (Michel Chion,
*Audio-Vision*) highlights three concepts that guide better creative choices than "every hit gets a
sound":

- **Synchresis**: when a sound and a visual event land together, the brain automatically welds them
  into one physical cause. Use this selectively for moments you want to feel tactile or weighty.
- **Added value**: sound changes what an image *means* (calm, uneasy, huge, fragile, funny) even
  when nothing is hitting or moving on screen.
- **Acousmatic (off-screen) sound**: hearing something you do *not* see (room tone, distant
  traffic, a breath before a cut, an off-screen door) builds space and anticipation. A sound does
  *not* need a visible source on screen.

**Contrasting valid sound approaches (pick what serves the brief):**
- **Selective / cinematic spotting**: leave routine UI slides or minor moves silent; reserve
  crafted sounds for structural turns, key physical interactions, and spatial ambience.
- **Minimal / quiet / silent**: room tone, sparse single accents, or complete silence when the
  brief calls for calm, intimacy, or muted visual contemplation. (Verify whether the target feed
  autoplays muted — even in rich-sound films, essential information should survive muted playback
  via captions or picture.)
- **Kinetic / hyper-tactile foley**: dense, rhythmic, playful sound design synced tightly to motion
  for slapstick, arcade/retro, or high-energy motion promos.
- **Music-led**: a strong track carries momentum and structure; foley stays minimal or absent so it
  doesn't clutter the mix.

Write a short sound plan before building: music (or intentional absence), voices (if any), spatial
ambience (if any), and the specific moments worth accenting.

## Building the world's own sounds

When a piece has a distinct physical or sonic world, bespoke sounds beat generic stock whooshes.
Most world-specific textures are a few lines of `Sound.synth` (`references/corte-api.md`):

- **A bed**: filtered noise for wind, rain, a room, or a crowd (`noise() * gain`, smoothed), played
  with `Sound.loop`.
- **A tone**: sines or harmonics for beeps, hums, test signals, or glides.
- **A mechanism**: short noise bursts at a machine's cadence (projector, clock, typewriter), slightly
  irregular.
- **A voice-like texture**: buzz through 2–3 band-pass filters at vowel formants, or FM
  (`references/score.md`).
- **Wear**: rare loud clicks over faint hiss, slow pitch wobble (tape wow), or bitcrush.

corte's built-in `Foley.*` (`whoosh`, `impact`, `click`, `clack`, `snip`, `shing`, `zap`,
`powerDown`, `chop`, `kaching`, `chime`, `sweep`, `riser`, `pop`) are fast glue and prototypes;
rely on them selectively or replace them with custom `Sound.synth` / CC0 recordings (`references/tools.md`)
when the sound is a signature moment.

## Music and rhythm

- **Frames per beat**: `fps × 60 / BPM` (at 30 fps: 60, 72, 75, 90, 100, 120, 150, 180 BPM yield
  whole frames per beat). In corte, wait in beats via `Tempo.beats(n)` and `Tempo.next("beat")` so
  timing stays exact in flicks at any BPM, and animate from `Video.since(now, beat.from)`.
- **Supplied track**: find its BPM and first downbeat (in seconds), set BPM in `timeline.ts`, and
  start the track aligned on a bar line with `Sound.play(track, { trimStart: "0.42 seconds" })`.
- **Synthesized score**: see `references/score.md` for forms, motifs, tempo maps, and DSP recipes.
  `templates/film/score.ts` is a structural scaffold, not a finished sound.
- **Musical shape**: in narrative or arc-driven pieces, changing arrangement at story turns (adding
  or stripping layers, shifting register, dropping out) reinforces progression. In hypnotic,
  minimal, ambient, or meditative pieces, a steady unchanging bed or drone can be the right choice
  so subtle visual changes stand out.

## Voices

| Model | Use it for |
|---|---|
| `supertonic-3` | Non-English languages (Spanish, French, German, Portuguese, Japanese and 26 more); ten voices (`F1`–`F5`, `M1`–`M5`) |
| `kokoro` | English narration (`af_heart`, `af_bella`, `am_michael`, `bm_george`, etc., US and UK) |
| `kitten-nano` | Short English parts and characters (`Bella`, `Luna`, `Rosie`, `Kiki`, `Jasper`, `Bruno`, `Hugo`, `Leo`) |
| `chatterbox` | Expressive acting (shouts, whispers, threats) in 19 languages via `intensity` (0–2), or voice cloning from a recording. Slower — reserve for lines that need it |

- **Casting**: keep one narrator consistent across a film (unless multi-voice is the concept); give
  distinct characters distinguishable voices; use spatial filters (`Futz.radio()`, `Futz.telephone()`,
  `Futz.megaphone()`, `Futz.hall()`, `Futz.cave()`, `Futz.nextRoom()`) when a voice belongs in a
  physical space or device. Declare each `Speech.Voice` class once.

  | Character / tone | Starting point |
  |---|---|
  | Deadpan documentary narrator (UK) | `kokoro` `bm_george` (speed ~0.9–0.95) or `bm_lewis` |
  | Warm, plain narrator (US) | `kokoro` `af_heart`, `am_michael` |
  | Bright or young character | `kitten-nano` `Kiki`, `Bella`, `Jasper` |
  | Announcer, arcade, robot | `kitten-nano` through `Futz.megaphone()`, `Futz.stadium()`, or `Futz.robot()` |
  | Monster, ghost, chipmunk | any voice through `Futz.monster()`, `Futz.ghost()`, `Futz.chipmunk()` |
  | Expressive shout / whisper / intensity | `chatterbox` with `acts: ["intensity"]` (`intensity` 1.5–2) |
  | Non-English narration | `supertonic-3` with `language`, `F1`–`F5` or `M1`–`M5` |

- **Audition**: when voice tone matters and you can't hear takes, render a short `.wav` audition
  (`bunx corte render audition.ts --output out/audition.wav`) with 2–3 candidate voices and let the
  user choose.
- **TTS technical limits**: keep `speed` roughly within 0.9–1.1 (outside that range current local
  models introduce audible artifacts — edit word count instead). `kokoro`, `kitten-nano`, and
  `supertonic-3` read text literally: shape phrasing through punctuation, splitting breath pauses
  with `Effect.sleep`, and spelling numbers/acronyms phonetically while giving captions the written
  form.
- **Pacing between lines**: `say` waits until a line finishes; use `Effect.sleep` for natural
  breaths (e.g., ~0.15–0.25 s within one speaker, ~0.25–0.5 s between speakers, longer before/after
  a major reveal — or overlap deliberately for rapid banter).
- **User recordings & cloud voices**: declare recordings with `Assets.sound("Take", file, { role: "dialogue" })`
  and align picture via word timestamps (`references/tools.md`). Cloud voices (ElevenLabs or custom
  `Narrator.toLayer`) should be wrapped in `Speech.cached` so lines aren't billed repeatedly. Note
  Supertonic's license requires disclosing machine-generated voices in credits and prohibiting
  impersonation.

## Effects and A/V sync

- **Perceptual A/V sync (ITU-R BT.1359-1)**: human observers are asymmetrically sensitive to sound
  timing — in broadcast lip-sync evaluations, detectability averages roughly **+45 ms early**
  (~1.3 frames at 30 fps) versus **−125 ms late** (~3.75 frames at 30 fps), because light reaches us
  before sound in physical space. For sharp percussive hits, place the transient on the contact
  frame (or 1 frame after if testing by ear); avoid triggering impact transients early unless you
  want a deliberate anticipatory cue.
- **Sync points in corte**: use `sync` instead of manual math —
  `Sound.play(Foley.riser({ length: "2 seconds" }), { sync: "end" })` ends on the reveal;
  `Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" })` peaks on the fastest frame.
- **Restraint over clutter**: layering a sub boom + crisp click works for a major impact, while
  putting a whoosh on every slide creates fatigue. Leave secondary moves silent when the mix is
  already carrying music or voice.

## Silence and restraint

Silence is an active design element, not an error to patch:

- **Trailer stopdown** (one common commercial pattern): duck or cut music ~0.3–0.6 s before a
  reveal or punchline (`Effect.sleep("0.5 seconds").pipe(Mix.fade("music", { to: 0, over: "0.15 seconds" }))`),
  then land the turn. Effective in promos and comedy, clichéd if used in every film.
- **Sustained quiet / room tone**: holding low-level room tone or pure silence lets small visual
  details or a single quiet voice carry huge weight.
- **Abrupt silence**: cutting sound dead on a visual shock creates immediate tension.
- **Natural ring-out**: letting a final chord, reverb tail, or room tone decay naturally often
  lands better than an abrupt cut at the last frame.

## The mix

- **Dialogue intelligibility (perceptual/broadcast practice)**: when speech must be effortlessly
  understood (explainers, tutorials, voiceover), keep speech clearly above background beds — aim
  for **≥ 10 LU** above music and ~15 LU above ambience (check per-line margins in `corte listen`;
  corte's mix automatically ducks `music` and `ambience` under spoken lines). Start music around
  `gain: 0.3–0.5` under narration (dense synth loops often need ~0.1–0.2) and `0.6–0.9` in
  instrumental stretches, or shape explicitly with `Mix.fade`.
  - *Expressive exceptions*: music-led edits, crowded diegetic scenes, or stylized vocals may
    intentionally narrow this margin when effortless narration is not the goal.
- **Effects under speech**: keep foley/impacts below voice level when they overlap spoken words.
- **Shared acoustic space**: route sounds in the same room through one `Mix.group("Hall", { role, filters: [Mix.reverb(…)] })`
  with `through: Hall`. Keep each voice's base `{ gain, pan, filters, through }` on its voice class.
- **Headroom**: corte's limiter caps true peak under −1.5 dBTP. If a mix slams the limiter it
  sounds squashed — reduce the loudest peaks rather than pushing everything up.

## Loudness and delivery

| Destination | Standard / Target |
|---|---|
| Web & social (YouTube, X, TikTok, Instagram, LinkedIn) | −14 LUFS integrated, true peak ≤ −1.5 dBTP |
| Online video (AES TD1008) | −16 ±1 LUFS, −1 dBTP |
| Broadcast (EBU R 128) | −23 LUFS, −1 dBTP |

corte's unnormalized mix often lands near −20 LUFS. Deliver at target loudness with `--loudness`
(and check with the same flag on `corte listen`):

```sh
bunx corte render Film.ts --output out/film.mp4 --loudness -14
bunx corte listen Film.ts --loudness -14
```

In code, pass `loudness` to `Movie.render`, `Movie.soundtrack`, or `Movie.listen`. Loudness
normalization applies a single gain across the full film before the limiter (capping peak
reduction at ~3 dB so dynamics aren't crushed; `corte listen` warns if dynamic peaks prevent
reaching target). Keep destination loudness on the CLI so one film can export at −14 LUFS for web
and −23 LUFS for broadcast. Delivered audio is AAC-LC stereo at 48 kHz.

*(Note: if a film is intentionally silent or whisper-quiet — e.g. subtle room tone only — do not
blindly boost quiet ambience up to −14 LUFS, which would make room tone roar.)*

## A picture that follows the sound

For audio-reactive visuals, read the actual audio (`Mix.listen` in timeline, `Mix.Listening` prop,
`Cut.level`, `Cut.spectrum`, `Cut.waveform`, `Cut.onset` in views — see `references/corte-api.md`):

- **Listen to the narrowest source**: a mouth listens to its voice (not the mix); a kick pulse
  listens to lows (`{ hz: { from: 30, to: 150 } }`); an audience meter listens to `"mix"`.
- **Use `{ relative: true }`** so normalized `0..1` dynamics survive mix-level changes; use dBFS
  only when visualizing literal loudness.
- **Use `Cut.onset` for hits** (animating decay from `Video.since(now, on.from)`) rather than raw
  level thresholds, which flicker on sustained notes and miss quiet transients.
- **Verify visually**: draw one `corte frame` on an onset from `corte listen` and one between
  onsets to confirm the visual responds cleanly.

## Checking what you can't hear

- `bunx corte timeline Film.ts`: inspects every sound/line range, overlapping lines, out-of-bounds
  sounds, and `silences` (check whether empty `under` gaps are intentional silence or dead air).
- `bunx corte listen Film.ts [--loudness -14]`: measures integrated loudness, true peak, per-line
  speech-to-bed margin in dB (warns under 6 dB), and with `corte install hearing`, Whisper
  transcription (✓/✗ per line).
- `bunx corte rhythm Film.ts out/film.mp4`: plots loudness over time and flags `silence`, `drop`,
  `clip`, and `true_peak`. Treat `clip` and `true_peak` as technical defects; diagnose `silence`
  and `drop` against the brief's intent.
- **Perception boundary**: metrics confirm loudness, intelligibility margins, and timing, but
  cannot judge timbre, groove, emotional fit, or subtle synthesis harshness. When delivering a film
  with significant sound or score, invite the user to listen in `corte preview` with targeted
  questions (e.g., whether lines sit clearly over music, whether key hits feel right, whether any
  synth tone sounds harsh).
