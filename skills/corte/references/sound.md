# Sound

Delivery specs, voice casting, foley/sync mechanics, mixing, and audio-reactive views in corte.
The API is in `corte docs` (`corte docs Sound`, `corte docs Mix`, `corte docs Speech`); stock libraries and licenses in `references/tools.md`.

## Delivery & perceptual specs

- **Loudness & headroom**: web/social **−14 LUFS** (true peak ≤ −1.5 dBTP), AES online **−16 ±1 LUFS**,
  broadcast EBU R 128 **−23 LUFS**. Delivered audio is AAC-LC stereo 48 kHz. Pass `--loudness -14`
  on both `corte render` and `corte listen` (skip boosting to −14 LUFS on intentionally silent or
  whisper-quiet room-tone films).
- If the limiter holds the mix below target, inspect the named sound, group or insert at the
  reported film frame. The level is its contribution before limiting. Adjust the gain there,
  measure again, then check the decoded file with `corte listen` for peaks introduced by encoding.
- **A/V sync (ITU-R BT.1359-1)**: viewers detect audio arriving early much faster (~+45 ms / ~1.3 f
  at 30 fps) than late (~−125 ms / ~3.75 f). Place sharp impact transients on the contact frame (or
  1 f after), never early unless intended as an anticipatory cue.
- **Speech intelligibility**: when narration must be effortlessly understood, target **≥ 10 LU**
  above music and ~15 LU above ambience. For automatic ducking, wrap the timeline with
  `.pipe(Futz.underDialogue())` from `corte-video/kit`. Verify margins in `corte listen`. Start music gain around `0.3–0.5` under voice (`0.1–0.2` for
  dense synth loops) and `0.6–0.9` in instrumental stretches.

## Spotting & silence (choose what fits the brief)

Sound does not need to mirror every visible move, nor does every sound need an on-screen source
(off-screen ambience, room tone, and J/L cuts build space and anticipation):

- **Selective spotting**: accent key turns/interactions; leave routine slides silent.
- **Minimal / quiet / silent**: room tone or silence when the brief wants calm or restraint.
- **Kinetic foley / music-led**: dense tactile hits for playful promos, or let a strong track carry
  the edit with minimal foley.
- **Silence patterns**: trailer stopdown (`Effect.sleep("0.5 seconds").pipe(Mix.fade("music", { to: 0, over: "0.15 seconds" }))`
  before a reveal — effective when earned, clichéd if used everywhere), sustained quiet, abrupt cut
  to silence, or letting a final tail ring out.

## Built-in effects & custom `Sound.synth`

- Use `sync` instead of manual math: `Sound.play(Foley.riser({ length: "2 seconds" }), { sync: "end" })`,
  `Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" })`.
- Built-ins (`Foley.*`): `whoosh`, `impact`, `click`, `clack`, `snip`, `shing`, `zap`, `powerDown`,
  `chop`, `kaching`, `chime`, `sweep`, `riser`, `pop`.
- World-specific textures take a few lines of `Sound.synth(name, { length, render: (age, noise) => sample })`:
  filtered noise beds (`Sound.loop`), sine tones, rhythmic noise mechanisms, formant buzzes, or
  crackle/wear. For real-world sounds synthesis can't match, use CC0 recordings (`Assets.sound`) and
  credit them in `assets/CREDITS.md`.
- Route sounds in the same acoustic space through one `Mix.group("Hall", { role, filters: [Mix.reverb(…)] })`
  with `through: Hall`. At a hard cut use `yield* Mix.stop(Hall)` to end the sounds and their tails.
  A fade to zero lets them keep playing underneath. Check `corte timeline` for abrupt returns.

## Voices

| Model | Use for |
|---|---|
| `supertonic-3` | Non-English (Spanish, French, German, Portuguese, Japanese + 26 more; `F1`–`F5`, `M1`–`M5`) |
| `kokoro` | English narration (`af_heart`, `af_bella`, `am_michael`, `bm_george`, `bm_lewis`) |
| `kitten-nano` | Short English characters (`Bella`, `Luna`, `Rosie`, `Kiki`, `Jasper`, `Bruno`, `Hugo`, `Leo`) |
| `chatterbox` | Expressive acting (`acts: ["intensity"]`, `intensity` 0–2) or voice cloning in 19 languages (slower) |

- Keep `speed` in ~0.9–1.1 (local TTS degrades outside that range — cut words instead). Shape
  delivery with punctuation, `Effect.sleep` pauses, and phonetic spelling for numbers/acronyms
  (keep written form in captions). Use `Futz.radio()`, `telephone()`, `megaphone()`, `hall()`,
  `cave()`, `nextRoom()`, `robot()`, etc., for spatialized voices.
- Audition uncertain voice choices with `--output out/audition.wav` (audio-only render).
- User recordings: `Assets.sound("Take", file, { role: "dialogue" })` + word timestamps (`references/tools.md`).
  Cloud voices (ElevenLabs / custom `Narrator.toLayer`): wrap with `Speech.cached`. Disclose
  synthetic voices in `assets/CREDITS.md` (required by Supertonic's license).
- A voice says its lines with what its cast gave it; a program that renders the film provides
  nothing for it. To lay a film out in a test without the models, export the film before its
  voices are cast, as the template's `film`, and cast it there with a `{ speak }` of your own:
  `film.pipe(Film.provide(Narrator.toLayer(tones)))`.
- corte takes the silence around every take off, whatever said it: a line starts when it's said.
  A cast of takes that were recorded or made by hand keeps them whole with `trim: false` beside its
  `speak`: a breath, a held pause, a sound that swells in.

## Music on the grid & audio-reactive views

- Seconds/beat = `60 / BPM` (a whole number of frames at 30 fps: 60, 72, 75, 90, 100, 120, 150, 180). Wait
  in beats (`Tempo.beats`, `Tempo.next("beat")`) and align supplied tracks with `from`.
- Audio-reactive visuals (`Mix.listen` → `Mix.Listening` prop → `Cut.level`, `Cut.spectrum`,
  `Cut.waveform`, `Cut.onset`):
  - Listen to the narrowest source (voice for mouth, `{ hz: { from: 30, to: 150 } }` for kick).
  - Prefer `{ relative: true }` so dynamics survive mix changes; use `Cut.onset` (decay from
    `Video.since(now, on.from)`, in seconds) rather than raw thresholds for transient hits.

## Verifying audio without ears

- `corte timeline Film.ts`: sound/line ranges, overlaps, out-of-bounds sounds, `dialogueGaps`. An empty `sources` list can still have an echo. Measure the mix with `listen --range`.
- `corte listen Film.ts [--loudness -14]`: loudness, true peak, each playback against the rest (other voices included), Whisper ✓/✗.
  In `--json`, check `balance` on `lines` and `sounds`. Only `Measured` has a margin. `Shared` names an effect stage that prevents separation. `line.dialogue.margin` measures all voices together.
- `corte render Film.ts --output out/film.mp4 --loudness -14 --json` reports encoded levels in `audio`. Check `audio.target.warning` for a missed target and `audio.attenuationDb` for gain reduction after checking peaks.
- `corte rhythm Film.ts out/film.mp4`: `clip`/`true_peak` are technical defects; diagnose `silence`
  and `drop` against the brief.
- Metrics cannot judge timbre, groove, or synth harshness — invite the user to listen in
  `corte preview` when sound is central.
