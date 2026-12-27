# Directing sound

## Spot the cut

Watch a strip in silence. Mark where the viewer should feel contact, enter a new place or
anticipate a change. Give each cue a job. Try the cut with just the most important cue before
adding a bed. On a quiet scene, a little room tone can make a pause feel inhabited. On a
music-led cut, drop an effect if the track already supplies its attack.

Choose the sound by material. A ceramic cup touching wood has a short hard attack, a pitched
ring and a dull knock. Try the knock alone, then add just enough ring to identify the cup.
Shorten the ring before turning down the whole event if it masks the next word. A sequence of
deliberately identical ticks can imply a machine. For hand work vary pitch, length or force
slightly, keeping the timing on the same marks.

## Put the attack on contact

- Record `Film.now` at the impact and return it to the picture. `Sound.play` starts a sound
  and lets the timeline continue. A whoosh can start earlier and peak there with
  `Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" })`. Leave room for the
  lead-in. Check `Sound.play.options.sync` for which point to align.
- For a pulse, provide a tempo with `Film.provide` and `Tempo.layer`. Place the first hit where
  the brief asks, then wait with `Tempo.next`. Check the last hit as well as the first.
- Start a bed before the shot to carry it across the cut. For a hard stop, stop the shared
  group with `Mix.stop`. For a breath before a reveal, try a brief `Mix.fade` and listen to
  how the room returns. Check the final tail against the end of the picture.

## Build depth and leave space

- Choose a source by ear. Search `corte docs Foley` for simple accents, `Sound.synth` for a
  repeatable texture, `Assets.sound` for a recording. Credit recordings in `assets/CREDITS.md`.
- Route sounds in one room through a shared `Mix.group`. Compare a dry close sound with a
  softer, darker version carrying more of the room. A distant source should still have a
  recognizable attack. Keep a centered voice clear on a small speaker.
- Balance speech first, then music, then effects. Check the busiest line and the quietest.
  If a word is lost, try moving an accent, thinning the arrangement or ducking music with
  `Futz.underDialogue`. Raising the master also raises the masker.

## Voices

Cast a role once with `Speech.Voice` and `Film.provide`. Use a line's returned range for its
picture and let captions follow the spoken words. Try two readings of a short line with a
difficult name and a pause before committing to a full take. See `references/tools.md` for setup.

| Model | Use for |
|---|---|
| `supertonic-3` | Non-English (Spanish, French, German, Portuguese, Japanese + 26 more; `F1`–`F5`, `M1`–`M5`) |
| `kokoro` | English narration (`af_heart`, `af_bella`, `am_michael`, `bm_george`, `bm_lewis`) |
| `kitten-nano` | Short English characters (`Bella`, `Luna`, `Rosie`, `Kiki`, `Jasper`, `Bruno`, `Hugo`, `Leo`) |
| `chatterbox` | Expressive acting (`acts: ["intensity"]`, `intensity` 0–2) or voice cloning in 19 languages (slower) |
| `qwen3-tts` | Characters: a voice designed from a description, `voice: Speech.designed("an old pirate, gravelly, slightly drunk")`, each line directed in words (`acts: ["direction"]`, `direction: "whispering, terrified"`), 10 languages (slower) |

- A preset voice reads every character alike. For a character, describe the voice (age, timbre,
  accent, manner, in English) with `Speech.designed` and direct the lines that need it. Try
  `{ audition: 2 }` and more for another voice of the same description. A voice that must not
  drift across a long film, or a scream, is steadier with `chatterbox` copying the same designed
  voice (it acts only `intensity`). Listen to every designed voice with `corte listen` before
  committing to it.

- Declare `acts: ["speed"]` for per-line synthesis speed on a compatible voice, such as Kokoro.
  For Chatterbox, Qwen3-TTS and ElevenLabs v4, leave synthesis speed out and use `take.speed`. Use `say(text, { end: mark })` to land the last sound
  on a beat at natural speed. To choose the earliest bar with room, prepare
  `const take = yield* MC.take(text)`, then
  `const hit = yield* Tempo.atOrAfter("bar", Moment.add(yield* Film.now, take.spokenLength))`
  and `yield* take.say({ end: hit.at })`. Use `take.length` for playback including trailing quiet.
  For a fixed deadline, `const fitted = yield* take.fit(Moment.distance(yield* Film.now, mark))`
  sets a maximum, keeps shorter takes intact, drops excess quiet then speeds up only if needed. Play it with `yield* fitted.say()`.
  For a deliberate 10% speedup, use `const faster = yield* take.speed(1.1)`. Both keep pitch,
  between 0.8× and 1.25× the original speed. Check `corte timeline` after placement. Shape
  delivery with punctuation and `Effect.sleep` pauses. A word a voice says wrong (a brand, an
  acronym, an English word in a Spanish line) goes in the film's `Speech.lexicon({ es: { shadow:
  { alias: "chádou" } } })` once, never respelled line by line: captions keep the written word,
  `corte timeline` shows what was said, and `corte listen` names the pronounced words Whisper
  didn't hear. Kokoro and Kitten take `{ ipa }`; a respelling only one engine needs goes in that
  cast's `lexicon`, one occurrence in `Speech.word`. Regional dictionaries inherit missing words from the base tag, such as `pt-BR` from `pt`.
  Check the IPA or alias chosen in `corte timeline`. Keep `caption` for translations. Use `Futz.radio()`, `telephone()`, `megaphone()`, `hall()`,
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

- Audio-reactive visuals (`Mix.listen` → `Mix.Listening` prop → `Cut.level`, `Cut.spectrum`,
  `Cut.waveform`, `Cut.onset`):
  - Listen to the narrowest source (voice for mouth, `{ hz: { from: 30, to: 150 } }` for kick).
  - Prefer `{ relative: true }` so dynamics survive mix changes; use `Cut.onset` (decay from
    `Video.since(now, on.from)`, in seconds) rather than raw thresholds for transient hits.

## Verifying audio without ears

Use the delivery spec. A common web target is −14 LUFS, EBU R 128 broadcast −23 LUFS.
Use the same loudness setting for measurement and render. Leave intentional quiet alone.
If sparse clicks hit the limiter before reaching target, compare the peak and the body of
each sound. A softer transient or longer body changes that balance. Recheck encoded peaks.

- `corte timeline Film.ts`: sound/line ranges, overlaps, out-of-bounds sounds, `dialogueGaps`. An empty `sources` list can still have an echo. Measure the mix with `listen --range`.
- `corte listen Film.ts [--loudness -14]`: loudness, true peak, each playback against the rest (other voices included), Whisper ✓/✗.
  In `--json`, check `balance` on `lines` and `sounds`. Only `Measured` has a margin. `Shared` names an effect stage that prevents separation. `line.dialogue.margin` measures all voices together.
- `corte render Film.ts --output out/film.mp4 --loudness -14 --json` reports encoded levels in `audio`. Check `audio.target.warning` for a missed target and `audio.attenuationDb` for gain reduction after checking peaks.
- `corte rhythm Film.ts out/film.mp4`: `clip`/`true_peak` are technical defects; diagnose `silence`
  and `drop` against the brief.
- Metrics cannot judge timbre, groove, or synth harshness — invite the user to listen in
  `corte preview` when sound is central.
