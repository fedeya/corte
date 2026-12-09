# The score

Writing music for a corte film in TypeScript: spotting to picture, choosing a musical form that
fits the brief, tempo maps, synthesis DSP recipes, and mixing without ears. Where a numeric formula
is derived rather than quoted from a source, it says so. `templates/film/score.ts` shows one
working scaffold (motif, `Sound.make` instruments, arrangement table on `Tempo.lines`, and a `Mix.group`
bus).

## Contents

- Start from the brief and sonic world
- Spotting: where music enters, shifts, or stays absent
- A tempo map
- Musical forms and arrangement
- Instruments as math
- Effects
- Mixing without ears
- Harmony and melody shortcuts

## Start from the brief and sonic world

Not every film needs a full multi-section synthesized score — first decide whether the piece wants:
a user/licensed track (`references/tools.md`), a sparse ambient bed or drone, a minimal rhythmic
pulse, a motif-driven original score, or no music at all.

When composing an original score:

1. **Choose the sonic palette from the subject's world**: acoustic/mechanical character (felt piano,
   music box, upright bass), vintage electronics (theremin, 303/909, NES chip), or sparse ambient
   textures.
2. **Choose a structural idea** (one approach, not the only one):
   - *Motif-driven*: a 4–8 note rhythmic/melodic cell that transforms across sections (register,
     instrument, harmony, tempo).
   - *Texture / pulse-driven*: a steady ostinato, harmonic drone, or evolving timbre that carries
     atmosphere without competing with narration or minimalist visuals.
3. **Sketch the intended dynamic shape**: where energy rises, stays flat/hypnotic, strips back, or
   stops — then verify the render against *your intended shape* in `corte rhythm`.

## Spotting: where music enters, shifts, or stays absent

- Plan cues in bars/beats or timeline marks (`Film.now`), never hand-counted frames.
- **Let scenes breathe without music**: a scene that works silent often hits harder when music
  enters late or drops away (*No Country for Old Men* uses almost no score; documentary and quiet
  minimalist pieces frequently rely on room tone alone).
- **Mickey-Mousing** (score accenting every physical movement) fits cartoons, slapstick, and
  surreal play; in sincere, technical, or understated work it usually feels heavy-handed. Pick a
  few structural sync points and underscore or stay out of the way for the rest.
- Place rhythmic fills in the gaps between spoken lines, and pull back crowded midrange parts when
  a voice or major sound effect needs clarity.

## A tempo map

When music and picture share a pulse, define a tempo map in `timeline.ts` so both shots and score
read the same `Tempo` clock:

- To align one steady tempo to predetermined visual hits: `beats = (tHit - tStart) * bpm / 60`;
  pick the BPM in the genre's natural range whose bar/beat lines minimize error (derived), or shift
  tempo at a section boundary.
- Tempo shifts across sections can escalate energy or settle into calm (e.g., 120 → 150 → 90 BPM).
- Key changes can lift a finale (up a semitone/tone) or darken/resolve a turn (dropping down or
  shifting mode) — use purposefully, not automatically.

**Common genre tempo ranges (craft conventions, not ceilings):**

| Genre | Typical BPM |
|---|---|
| Ambient / downtempo / dub / hip-hop | 60–100 |
| House | 115–130 |
| Techno / trance | 120–150 |
| Dubstep / trap | 135–145 (often felt half-time) |
| Drum and bass | 160–180 (often ~174) |
| Gabber / hardcore | 140–190 |

At 30 fps, whole-frame beat tempos are 60, 72, 75, 90, 100, 120, 150, and 180 BPM.

## Musical forms and arrangement

Pick a form that fits the piece's duration and genre (don't force an 8-bar EDM breakdown into a
12-second title card or a quiet explainer):

- **Minimal / ambient / drone**: slowly evolving filter cutoff, sparse harmonic swells, or subtle
  textural shifts; steady loudness is a feature here, not a defect.
- **Ostinato / explainer pulse**: a clean 2- or 4-bar rhythmic/harmonic loop that adds or drops
  one layer (e.g., light percussion or high counter-line) at section changes while keeping midrange
  clear for narration.
- **Trailer / three-act arc**: sparse tone-setting opening → rhythmic tension build → peak energy
  → optional stopdown (cutting music briefly before the final title/button) → ring-out.
- **Electronic / dance form**: 8- and 16-bar phrases (intro, breakdown, drop, cool-down, outro).
  Contrast comes as much from *removing* elements (muting kick/bass, high-passing lows before a
  drop) as from adding them.
- **Sentence melody (8 bars)**: 2-bar idea → 2-bar repeat/variation → 4-bar continuation that
  fragments and cadences.
- **Tape stop** (playback rate ramped to 0 with closing lowpass): comic or abrupt section break.

## Instruments as math

Every instrument is `Sound.make(name, { args }, (args) => ({ length, render }))`, evaluated
statelessly per age in seconds at 48 kHz (derive phase from `(f * age) % 1`). Time-varying filters
belong on `Sound.play`'s `filters` (`Mix.lowpass([["start", 1600], ["80 millis", 180]])`), and
stateful delay lines (like plucked strings) compute once into a buffer via `Sound.fromSamples`.

**Oscillators**

- Clean anti-aliased saw (PolyBLEP), phase `t` in `[0, 1)`, `dt = f / fs`:
  `blep(t, dt) = t < dt ? (u = t/dt, 2u - u² - 1) : t > 1 - dt ? (u = (t-1)/dt, u² + 2u + 1) : 0`,
  `saw = 2t - 1 - blep(t, dt)`. Naive saws alias harshly on high notes.
- Supersaw: seven saws at random phases, detuned around the note
  (`k ∈ {-0.110, -0.063, -0.020, 0, 0.020, 0.062, 0.107}` × detune), center loudest.
- Strings and pads: two saws detuned a few cents, half-closed lowpass, slow attack, and chorus or
  slow modulation; pulse-width modulation sounds chorused on its own.

**Filters**

Prefer corte's mix filters (`Mix.lowpass`, `Mix.highpass`, `Mix.eq`, `Mix.lowShelf`,
`Mix.highShelf`) when possible. For precomputed sample buffers:

- State-variable filter (Andrew Simper, stable under fast cutoff modulation):
  `g = tan(π fc / fs); k = 1/Q; a1 = 1 / (1 + g(g + k)); a2 = g·a1; a3 = g·a2;`
  per sample `v3 = x - ic2; v1 = a1·ic1 + a2·v3; v2 = ic2 + a2·ic1 + a3·v3; ic1 = 2v1 - ic1; ic2 = 2v2 - ic2;`
  lowpass `v2`, bandpass `v1`, highpass `x - k·v1 - v2`.
- Moog-style ladder for acid basses (musicdsp #24): `f = 2fc/fs; k = 3.6f - 1.6f² - 1;
  p = (k + 1)/2; r = res·exp((1 - p)·1.386249)`, four one-pole stages with feedback `x = in - r·y4`.

**Drums**

- Kick: pitch-swept sine `f(t) = fEnd + (fStart - fEnd)·e^(-t/τp)`, `fStart` 150–250 Hz, `fEnd`
  45–60 Hz, `τp` 10–30 ms; amplitude `e^(-t/τa)`, `τa` 80–300 ms (808 sub tail lasts seconds near
  49.5 Hz); 2–5 ms noise click on top (derived from Sound On Sound synth models).
- Snare: two decaying sines (~180 and 330 Hz) plus narrow band-passed noise.
- Clap: noise band-passed near 1 kHz, retriggered three times ~10 ms apart, followed by a tail.
- Hats (808): six square waves at 205.3, 304.4, 369.6, 522.7, 540, and 800 Hz, band-passed and
  high-passed; closed 30–60 ms, open 300–600 ms (closed chokes open).
- Cowbell: squares at 540 and 800 Hz through a bandpass around 850 Hz.

**Bass**

- Acid (TB-303): saw or square into a resonant ladder filter (high resonance, low cutoff, envelope
  sweep); accents raise level and cutoff; slides glide ~22 ms/step; distort after.

**Plucks, bells, keys**

- Plucked string (Karplus-Strong): noise-filled delay line of `fs/f - 0.5` samples, averaging
  adjacent samples × `ρ` just under 1.
- FM: `y = A(t)·sin(2π c t + I(t)·sin(2π m t))`. Brass: ratio 1:1, index up to 5. Bell
  (Chowning): ratio 1:1.4 (e.g., c 200 Hz, m 280 Hz), index from 10, exponential decay.
- Approximate piano: stretched partials `n·f0·√(1 + B n²)`, slightly detuned unison strings,
  faster decay on upper partials, short hammer transient.

**Chiptune (NES-inspired)**

- Pulse waves (12.5%, 25%, 50% duty); 4-bit 32-step triangle (fixed amplitude); 15-bit LFSR noise
  `fb = bit0 ^ (mode ? bit6 : bit1)`.
- Fast 60 Hz arpeggios cycling 2–4 chord tones; 1-frame octave blip for triangle bass attack.

## Effects

Apply via `filters` on `Sound.play` or on a shared bus (`Mix.group("Score", { role: "music", filters })`
with `through: Score`):

- **Reverb**: `Mix.reverb({ tail, wet })` (small room ~0.8 s, hall 2–3 s).
- **Delay**: `Mix.echo({ delay, decay, spread })` — pass `yield* Tempo.beats(0.75)` for a
  tempo-locked dotted eighth.
- **Color & width**: `Mix.drive`, `Mix.crush`, `Mix.chorus`, `Mix.phaser`, `Mix.tremolo`,
  `Mix.width`, `Mix.compress`, `Mix.limit`.
- **Sidechain pump** (synthesized): shape part gain per beat via `1 - depth·(1 - φ)^k` (derived),
  `φ` = beat phase.
- **Tape stop** (precomputed): resample buffer at falling rate `(1 - t/T)^c` (derived).

## Mixing without ears

- Target parts around −18 dBFS RMS with peaks near −6 dBFS so the sum stays 1–2 dB under full scale
  before corte's limiter.
- Frequency separation heuristics: kick punch 60–80 Hz / click 1–5 kHz; bass 40–250 Hz (watch mud
  300–500 Hz); snare body 150–250 Hz / crack 2–3.5 kHz; hats 3–7 kHz; voice presence 1–5 kHz
  (leave midrange sparse under narration).
- Keep low frequencies (<120 Hz: kick, bass) centered/mono; pan hats slightly and keep pads wider.
- Under clear narration, keep music ≥ 10 LU below speech (`corte listen` reports per-line margins).
- Verify dynamic shape against your plan: render score-only (`--output out/score.wav` or voice gain
  0) and inspect `corte rhythm`'s loudness curve — check that breakdowns/drops appear *if you
  planned them*, or that steady ambient beds stay steady without unexpected spikes.

## Harmony and melody shortcuts

Emotional associations in Western harmony are culturally learned craft shortcuts, not deterministic
laws — treat them as quick palettes to audition:

- Common pop loops (e.g., I–V–vi–IV) feel immediately familiar; avoid them if you want something
  less predictable.
- Common film-score shifts: I→iv (bittersweet), i→IV (Dorian lift), I→II (wonder), i→V(maj7)
  (unsettling), I→♭VI (bold/ominous), i–♭VII–♭VI–V (Andalusian descent).
- Modes: Lydian (bright/suspended), Dorian (minor with warmth), Phrygian (tense/dark).
- Smooth voice leading (derived): pick each chord's inversion in a register window minimizing total
  semitone movement while holding common tones.
- Motif development: sequence, invert, retrograde, rhythmic augmentation/diminution, truncation,
  interval expansion.
- Swing delays every second sixteenth (54–66%); shape velocity musically (stronger downbeats) rather
  than uniform velocity or pure random jitter.
