# The score

How to write music for a corte film in TypeScript: spotting it to the picture, a motif that
transforms, form and arrangement, synthesis recipes that sound good, and mixing without ears.
Where a value is derived rather than quoted from the source, it says so. The template's
`score.ts` is a scaffold with this structure: a motif, instruments as kinds of sound
(`Sound.make`), an arrangement table, each shot's section played on the film's beat lines
(`Tempo.lines`) while the shot runs, and a bus, a `Mix.group` every part goes through.

## Contents

- Start from the motif and the world
- Spotting: where music starts, stops and hits
- A tempo map
- Form and arrangement
- Instruments as math
- Effects
- Mixing without ears
- Harmony and melody shortcuts

## Start from the motif and the world

1. **A motif first**: four to eight notes with a rhythm, before any beat or pad. Everything
   else is its setting. A theme keeps its intervals and rhythm and changes everything around
   them: Howard Shore's Fellowship theme splinters when the group breaks and reassembles as it
   advances; the hobbits' tin whistle turns into a flute when they come home changed. A film
   told in eras or stages can be one motif played by each era's instruments (Cuadro), or one
   motif pushed through each stage of a trip.
2. **Instruments from the subject's world**: what this world sounds like: a silent-film piano,
   a theremin, a sound chip, a 303 and a 909, a music box, a church organ. List them in the sound
   plan with the section each belongs to.
3. **A shape**: where the music builds, drops out, turns, ends. Write it as an energy curve, one
   number per section, and check the render against it with `corte rhythm`.

## Spotting: where music starts, stops and hits

- List every cue with where it starts, stops and must hit, numbered, before writing: in bars and
  beats, or at a mark a shot's script returns, never in frames or seconds you counted.
- Start or stop music, or change one thing about it (instrument, register, mode, tempo), when
  the meaning of the picture changes, not at random.
- A scene should work with no music at all. Don't start music at the emotional peak to help it;
  *No Country for Old Men* has music in sixteen of its 120 minutes.
- Mickey-Mousing (music hitting every action) suits animation, slapstick and the surreal; in
  anything sincere it reads as manipulative. Choose a few sync points and underscore the rest.
- Put drum hits in the gaps of the voice. Drop the music under a big sound effect and bring it
  back after.
- Trailer form: act one sets the tone, sparse; act two adds rhythm and tension; act three is full
  energy. "If everything sounds big the entire time, pretty soon nothing will." The **stopdown**
  (music and effects cut for a beat) resets the ear before the title or the punchline; the
  transition into the climax has almost no bass; after the final hit, add nothing and let it ring.

## A tempo map

Composers build a tempo map first and nudge it so musical hits land on visual ones. In corte the
picture and the score share one: the template's `timeline.ts` gives each shot its bars and the
tempo in effect, and both the score and the shots read the same beat.

- Test one tempo first: for each hit, `beats = (tHit - tStart) * bpm / 60`; search the BPM range
  of the genre for the tempo whose bar lines miss the hits by the fewest frames (derived). If none
  fits, change tempo at a section boundary.
- Escalation can live in tempo: Turbina's trip runs 120, then 150, then 180 BPM, section by
  section.
- A late key change up a semitone or a tone lifts a final section; use it once, never back down.

| Genre | BPM |
|---|---|
| Dub, hip-hop | 60 to 100 |
| House | 115 to 130 |
| Techno, trance | 120 to 140 (trance up to 150) |
| Dubstep, trap | 135 to 145, felt at half time |
| Drum and bass | 160 to 180, around 174 |
| Gabber | 140 to 190 |

At 30 fps, tempos with whole frames a beat are 60, 72, 75, 90, 100, 120, 150 and 180.

## Form and arrangement

- Music moves in 8 and 16 bar phrases. Start with one element and add one every 8 or 16 bars.
  Dance form: intro, breakdown, drop, breakdown, drop, cool-down, outro.
- Change one major element at each section boundary. Make contrast by removing as much as by
  adding: mute the bass or shorten the hook before a riser. A returning element can hit harder
  than a new effect. Save the biggest transition for the biggest change.
- **A breakdown**: take out kick, clap, bass and hats but keep some rhythm; repeat one chord
  through its last 8 bars; speed up repeating parts (quarters to eighths) and grow a snare roll;
  open the pad and high-pass the lows; cut everything two beats before the drop.
- A tape stop (the playback rate ramped to zero over a second or two, the lowpass closing) ends a
  section with a joke or a crash.
- **An 8-bar melody** (sentence form): a 2-bar idea, its repeat, then a 4-bar continuation that
  fragments it, speeds up the chord changes and ends on a cadence.

## Instruments as math

Every instrument is a kind of sound, `Sound.make(name, { args }, (args) => ({ length, render }))`,
whose `render` gives its value at each age in seconds, at 48 kHz. corte calls `render` again each
time it reads the sound, so it carries nothing from one call to the next: a phase is worked out
from the age, `(f * age) % 1`. What needs memory goes elsewhere: a filter that moves over the note
is the mix's, given where it's played (`filters: [Mix.lowpass([["start", 1600], ["80 millis", 180]])]`),
and a delay line, a plucked string's, is computed once into samples, `Sound.fromSamples`.

**Oscillators**

- A clean saw (PolyBLEP), phase `t` in [0, 1), `dt = f / fs`:
  `blep(t, dt) = t < dt ? (u = t/dt, 2u - u² - 1) : t > 1 - dt ? (u = (t-1)/dt, u² + 2u + 1) : 0`,
  `saw = 2t - 1 - blep(t, dt)`. A naive saw aliases into a harsh buzz on high notes.
- A supersaw: seven saws at random phases, detuned around the note
  (`k ∈ {-0.110, -0.063, -0.020, 0, 0.020, 0.062, 0.107}` times the detune), the center louder.
- Strings and pads: two saws a few cents apart, a lowpass half closed, a slow attack, and chorus
  or slow, unrelated modulations; pulse-width modulation sounds chorused on its own.

**Filters**

The mix has them, each moving over time if you give it points: `Mix.lowpass`, `Mix.highpass`,
`Mix.eq`, `Mix.lowShelf`, `Mix.highShelf`. The recipes below are for a sound computed whole.

- A state-variable filter, stable when its cutoff moves fast (Andrew Simper):
  `g = tan(π fc / fs); k = 1/Q; a1 = 1 / (1 + g(g + k)); a2 = g·a1; a3 = g·a2;`
  per sample `v3 = x - ic2; v1 = a1·ic1 + a2·v3; v2 = ic2 + a2·ic1 + a3·v3; ic1 = 2v1 - ic1; ic2 = 2v2 - ic2;`
  lowpass `v2`, bandpass `v1`, highpass `x - k·v1 - v2`.
- A Moog-style ladder for acid basses (musicdsp #24): `f = 2fc/fs; k = 3.6f - 1.6f² - 1;
  p = (k + 1)/2; r = res·exp((1 - p)·1.386249)`, four one-pole stages with feedback `x = in - r·y4`;
  near `res` 1 it whistles.

**Drums**

- A kick: a sine whose pitch falls `f(t) = fEnd + (fStart - fEnd)·e^(-t/τp)`, fStart 150 to 250
  Hz, fEnd 45 to 60, τp 10 to 30 ms; amplitude `e^(-t/τa)`, τa 80 to 300 ms (an 808's tail runs
  seconds, around 49.5 Hz); a 2 to 5 ms click of noise on top (derived from Sound On Sound's
  models). Overdriven far past recognition, then the fundamental boosted back, it's a gabber kick.
- A snare: two sines for the drum's modes (around 180 and 330 Hz), each with its own decay, plus
  noise band-passed to a narrow band.
- A clap: noise band-passed near 1 kHz, retriggered three times 10 ms apart, then a longer tail.
- Hats (808): six square waves at 205.3, 304.4, 369.6, 522.7, 540 and 800 Hz, band-passed and
  high-passed; closed 30 to 60 ms, open 300 to 600 ms, and a closed hit chokes an open one.
- A cowbell: squares at 540 and 800 Hz through a bandpass around 850 Hz.

**Bass**

- Acid (TB-303): one saw or square into a resonant ladder, resonance two thirds up or more,
  cutoff low, the sound shaped by the envelope's amount and decay; an accent raises volume and
  cutoff, and repeated accents ramp; a slide is a pitch glide of about 22 ms a step; distort
  after. Sixteen-step patterns, or twelve over a 4/4 kick for a phase that drifts.

**Plucks, bells, keys**

- A plucked string (Karplus-Strong): a delay line of `fs/f - 0.5` samples filled with noise,
  each pass averaged with its neighbor and scaled by ρ just under 1.
- FM: `y = A(t)·sin(2π c t + I(t)·sin(2π m t))`. Brass: ratio 1:1, index up to 5 on its own
  envelope. A bell (Chowning): c 200 Hz, m 280 Hz (1:1.4), index from 10, amplitude and index on
  one exponential decay over seconds.
- A piano, roughly: partials at `n·f0·√(1 + B n²)` (slightly stretched), three detuned strings a
  note so they beat, higher partials dying first, a short hammer click.

**Chiptune** (the NES's own rules)

- Pulse waves with duty 12.5, 25 and 50 percent; a triangle of 32 four-bit steps with no volume
  control; noise from a 15-bit shift register, `fb = bit0 ^ (mode ? bit6 : bit1)` (the short
  mode is a metallic tone).
- Arpeggios cycle two to four pitches at the 60 Hz frame clock; a one-frame octave blip gives
  the triangle bass an attack.

## Effects

The mix's filters, on a part where it's played (`filters` on `Sound.play`) or on a bus every part
goes through, `Mix.group("Score", { role: "music", filters })` and `through: Score` on each part:

- **Reverb**: `Mix.reverb({ tail, wet })`, a small room at `tail: "0.8 seconds"`, a hall at 2 to 3.
- **Delay**: `Mix.echo({ delay, decay, spread })`, its `delay` in beats at the tempo it's played
  in, `yield* Tempo.beats(0.75)` for a dotted eighth, so it follows a change of tempo.
- **Saturation**: `Mix.drive`. **Bitcrush**: `Mix.crush`. **Chorus**, **phaser**, **tremolo**,
  **width**: `Mix.chorus`, `Mix.phaser`, `Mix.tremolo`, `Mix.width`.
- **Compression and limiting**: `Mix.compress`, `Mix.limit`.
- **Sidechain pump**: no filter does it. Write it into the parts it ducks, their gain over each
  beat `1 - depth·(1 - φ)^k` (derived), φ the phase in the beat, with the release about a quarter
  note for the classic pump, 20 to 75 ms for a subtle one.
- **Tape stop**: no filter does it either (`Mix.pitch` keeps a sound's length). Compute it into the
  sound, `rate = (1 - t/T)^c`, reading the buffer at the falling rate (derived).

## Mixing without ears

- Each part around −18 dBFS RMS with peaks near −6, the sum a decibel or two under full scale;
  corte's mix ends in a limiter anyway.
- Where each part lives: kick punch 60 to 80 Hz and click 1 to 5 kHz; bass 40 to 250 Hz, mud
  300 to 500; snare body 150 to 250 Hz and crack 2 to 3.5 kHz; hats 3 to 7 kHz; a voice is
  nasal at 0.5 to 1.2 kHz and harsh at 5 to 8. Under a voice, choose sparse music with less
  midrange.
- The lower the pitch, the closer to the center: kick, bass, snare and lead centered, hats a
  little off, pads and strings wide. Keep everything under 120 Hz mono.
- Music at least 10 LU under the voice (practitioners go 18 to 24 dB), ambience 15 under.
- Check the levels: `corte listen` says how far each line stands over the music under it, and,
  with `Mix.listen("music")` (or one listen per part) in the film, each one's quiet and loud.
- Check the shape: render the film with the voices at gain 0 and read `corte rhythm`'s loudness
  row, second by second: breakdowns must measure clearly below drops, and the sections must
  follow the energy curve you planned.

## Harmony and melody shortcuts

- I–V–vi–IV is pop's most common progression, which is a reason to think twice before using it.
- Film colors: I→iv bittersweet longing, i→IV hope, I→II wonder, i→V(maj7) sweet but sinister,
  I→♭VI heroism with menace. Sad: i–VI–III–VII gentle, i–VI–VII–v devastating. The Andalusian
  cadence, i–♭VII–♭VI–V, loops over a falling bass.
- Modes: Lydian dreamy and bright, Dorian minor with hope, Phrygian dark.
- Voice leading (derived algorithm): for each chord, try its inversions within a register window,
  keep the one that moves the voices the fewest semitones from the last chord, and hold common
  tones.
- Developing a motif: sequence it, invert it, play it backward, stretch or compress its rhythm,
  truncate it, widen its intervals, embellish it. Chord tones on strong beats, scale steps between,
  phrases ending on the first or fifth degree.
- Swing delays every second sixteenth (54 to 66 percent; 66 is nearly a triplet). Humanize with
  shaped velocity, not randomness: the downbeat strongest, then beat 3, then 2 and 4.
