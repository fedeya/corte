# Motion

How movement, timing, holds, and cuts communicate weight, energy, and meaning in corte. Frame counts
assume 30 fps (1 frame ≈ 33 ms); scale by `fps / 30` at other frame rates.

## Contents

- Technical invariant: mark-driven timing
- Motion coherence by role and material
- Curves, springs, and timing regimes
- Animation craft principles (Lasseter 1987)
- Stillness, holds, and secondary motion
- Cuts, continuity, and transitions
- Common motion pitfalls

## Technical invariant: mark-driven timing

Start motions from timeline **marks**, not hardcoded frame numbers inside views: the timeline
returns the moment an event occurs (`Film.now`, a line's `start`/`end`), and views compute
`Video.since(now, mark)` or `Moment.progress(now.at, { from, to })`. When a line, pause, or shot
changes upstream, every downstream motion moves with it automatically.

## Motion coherence by role and material

Coherence does **not** mean forcing one easing curve and one hit style across the entire film. It
means motion behaves according to a clear internal logic — matching each element's material, mass,
and dramatic role:

- A heavy steel block dropping, a paper slip settling, a crisp UI cursor, and a slow dolly camera
  *should* move differently, because they are different things.
- What looks amateur is **arbitrary** inconsistency (two identical text labels in the same shot
  using unrelated easings by accident) — not deliberate contrast between heavy vs. light, fast vs.
  still, or camera vs. object.
- Put shared role-based helpers in `look.ts` named by *intent* (`reveal`, `settle`, `punch`), not
  by one mechanical recipe (`slideUpFade`).

## Curves, springs, and timing regimes

### Easing and linear motion

| Behavior | What it communicates | In corte |
|---|---|---|
| Ease-out (fast start, gentle stop) | Arrival, settling into attention | `Animation.progress(Video.since(now, mark), 0, 12, "easeOut")` |
| Ease-in (gentle start, fast exit) | Departure, acceleration away | `Animation.progress(Video.since(now, mark), 0, 8, "easeIn")` |
| Ease-in-out | Smooth repositioning between two states on screen | `"easeInOut"` |
| Overshoot / spring | Physical mass, energy, playfulness, or snap | `Animation.spring(...)` or `"backOut"` |
| Linear (constant speed) | Mechanical precision, dolly/slider camera moves, steady pans, scrolling credits, deadpan graphic wipes, continuous loops | `"linear"` |

**Technical nuance**: do not overshoot `opacity` or color channels — values clamp at `[0, 1]`,
creating a visible flat spot/stutter. Animate opacity with monotonic `progress` (or critically
damped springs, bounce = 0).

**Stepped time** (animating on twos `Math.floor(frame / 2) * 2` or threes) creates a tactile
hand-drawn, stop-motion, or undercranked feel. Use it deliberately for a character, layer, or
section.

### Springs

`Animation.spring({ frame, fps, delay, stiffness, damping, mass })` models a damped spring.
Parameterizing by approximate duration `d` (seconds) and bounce `b` (0 = critically damped,
0.15 = brisk, 0.3 = bouncy) makes tuning intuitive:

```ts
import { Animation, Moment, Video } from "corte-video"

/** A spring from `mark`, parameterized by duration (seconds) and bounce (0..0.4). */
export const spring = (now: Video.Now, mark: Moment.Moment, duration = 0.5, bounce = 0) =>
  Animation.spring({
    frame: Video.since(now, mark),
    fps: now.fps,
    stiffness: ((2 * Math.PI) / duration) ** 2,
    damping: (4 * Math.PI * (1 - bounce)) / duration,
  })
```

### Contrasting timing regimes (do not extrapolate UI speeds to every genre)

Interactive UI guidelines (such as Material Design 3 or Apple's UI spring presets) are calibrated
to eliminate input latency in apps — they are a good **starting point for crisp UI/product graphics**,
not universal rules for cinema or motion design. Pick the timing regime that matches the brief:

| Regime | Typical feel & durations (at 30 fps) | When it works | When it fails |
|---|---|---|---|
| **Snappy UI / product graphic** | Small moves 8–12 f, large 12–18 f, exits ~60–80% of entrance, tight stagger 2–3 f | SaaS demos, dashboards, crisp explainers, brisk social ads | Contemplative cinema, luxury/editorial, heavy physical drama |
| **Editorial / contemplative / cinema** | Slow reveals 24–60+ f, unhurried camera drift, simple cuts or long dissolves, generous holds | Documentaries, quiet/minimal films, architecture, poetic titles | Fast-paced social hooks, high-energy trailers |
| **Punchy / rhythmic / kinetic** | Instant 0–4 f snaps, hard cuts, sharp contrast between rapid bursts and sudden freezes | Music videos, kinetic type, trailers, comedy punchlines | Calm technical walkthroughs, dense charts |
| **Physical / characterful** | Varied by mass: anticipation 2–5 f, travel 8–24 f, follow-through & settle 8–20 f | Character animation, tactile objects, playful brand films | Strict Swiss/minimal typography where bounce feels cartoonish |

**Staggers**: staggering related items (e.g., 2–4 frames apart) guides reading order and avoids a
flat simultaneous pop, while keeping a long list from feeling sluggish. Equally valid alternatives:
instant simultaneous reveal for dramatic impact, beat-locked reveals synced to music, or deliberate
sequential reveals synced to spoken words.

```ts
import { Animation, Moment, Video } from "corte-video"

/** Staggered progress for item `index` of a group, offset by `step` frames from `enter`. */
export const shown = (now: Video.Now, enter: Moment.Moment, index: number, step = 3) =>
  Animation.progress(Video.since(now, enter) - index * step, 0, 10, "easeOut")
```

## Animation craft principles (Lasseter 1987)

Derived from Disney's traditional character animation craft (Thomas & Johnston 1981; formalized for
computer animation by John Lasseter, SIGGRAPH 1987). These are **expressive craft tools**, not
mandatory checkboxes — apply the ones that serve the piece's personality, and omit them when crisp
restraint is stronger:

| Principle | What it communicates | In corte | When to skip it |
|---|---|---|---|
| **Anticipation** | Preparation, physical intent, telegraphing a big move | `Animation.interpolate(Video.since(now, mark), [[0, 0], [3, -0.08, "easeOut"], [15, 1, "easeOut"]])` | Surprise cuts, deadpan humor, crisp UI snaps |
| **Follow-through & overlap** | Connected parts with mass; stops motion feeling stiff | Same spring on child parts with `delay` 2–4 f later | Rigid geometric grids or minimalist titles |
| **Squash & stretch** | Elasticity, speed, impact (`scaleX × scaleY ≈ 1`) | `.style({ transform: { scaleX: 1 + s, scaleY: 1 / (1 + s), origin: { x: "center", y: "end" } } })` | Rigid objects, formal typography, architectural subjects |
| **Slow in, slow out** | Natural acceleration and weight | `"easeInOut"`, `"easeOut"`, springs | Mechanical loops, dolly cameras, deadpan linear motion |
| **Arcs** | Organic, pivoted, or thrown paths (straight lines read mechanical/precise; diagonals are valid in both graphic and organic motion) | `x` linear + `y` parabolic, or rotation around an `origin` | Intentional horizontal/vertical/diagonal graphic grids |
| **Staging** | Clear viewer focus on what matters right now | Contrast, scale, depth/blur, dimming secondary layers, or negative space | Deliberately dense collages or split-screen comparisons |
| **Secondary action** | Supporting detail that enriches the primary move | Subtle shadow shift, glint, recoil, or ambient motion | Ultra-minimal pieces where every pixel must stay stark |
| **Timing & spacing** | More frames / tighter spacing reads heavier or calmer; fewer frames reads lighter or sharper | Frame counts and curve steepness | — (always active) |
| **Exaggeration** | Amplified silhouette/motion so it reads clearly (especially small) | Stronger poses, bolder speed contrast | Naturalistic or understated documentary styles |

**Camera vs. object motion**: animate a wrapper group (`h.group.style({ transform: { scale, translate, origin } })`)
for camera pushes, pans, handheld `Animation.noise` drift, or decaying impact shake — keeping the
world moving together rather than sliding individual elements independently. For 3D motion blur use
`Space.shutter`; in 2D, short smears (2–3 fading offset copies) help on very fast swings, while
crisp frames often read cleanly without blur at 30 fps.

## Stillness, holds, and secondary motion

Distinguish **unmotivated drift** (accidental) from **purposeful living motion** (intentional):

- **Accidental drift hurts legibility**: if a title or diagram is meant to land and be read cleanly,
  a slow unintended creep makes it look unfinished.
- **Purposeful stillness and living motion are both valid**:
  - Complete stillness creates tension, dignity, gallery calm, or punchline space.
  - Purposeful secondary motion — subtle hand-drawn line boil (`Look.boil`), gentle camera push,
    ambient parallax, water/light shimmer, or beat-synced pulse (`Cut.beat`) — keeps atmospheric,
    illustrative, or music-driven shots alive.
- **Perceptual reading-time floor (for informational text meant to be read fully)**: viewers read
  captions/on-screen copy at roughly 15–20 characters/second (~2.5–3.5 words/second; Netflix/BBC
  captioning guidelines). As a starting check, allow ~0.5 s recognition + ~0.3–0.4 s per word once
  text is readable (longer if the viewer must also interpret a chart or scene).
  - *Exceptions*: rapid kinetic words synced to fast lyrics/beats, repeated words, or atmospheric
    background type that isn't meant to be read word-for-word.
- **Dramatic beats**: holding before a reveal or after a punchline (e.g., 0.3–1.0+ s) gives the
  audience time to register a turn — tune the duration to the tone rather than a fixed frame count.

## Cuts, continuity, and transitions

Editing principles draw from both **practitioner craft** (Walter Murch, *In the Blink of an Eye*)
and **perceptual research** (Tim J. Smith, 2012, *The Attentional Theory of Cinematic Continuity*):

- **Murch's Rule of Six (craft priority)**: 1. Emotion, 2. Story, 3. Rhythm, 4. Eye trace,
  5. 2D screen plane, 6. 3D space. A cut that lands the right feeling or idea beats a cut that
  merely lines up geometrically.
- **Why invisible cuts work (Smith 2012, perceptual)**: continuity cuts feel seamless when visual
  attention is guided right before the cut — via motion (**cut on action**), gaze, sudden sound,
  or **eye trace** (placing the next shot's focal point near where the viewer was already looking).
  Match cuts (aligning shape or trajectory across the cut) work best when alignment is verified
  frame-by-frame with `corte strip`.
- **Breaking continuity on purpose**: jumping the viewer's eye across the frame, cutting on
  stillness, or using an abrupt jump cut creates deliberate shock, comedy, graphic punctuation, or
  montage energy. Know whether you want a cut to disappear or to be *felt*.
- **Hard cuts vs. transitions**:
  - Hard cuts are clean, direct, and keep momentum high — a strong default when no transition has
    a specific job.
  - Transitions carry expressive meaning when chosen deliberately: `fade` (dissolve: passage of
    time, softness, dreamlike blend), `slide` (spatial adjacency, sequence/next), `wipe` (graphic
    reveal, parallel time), `zoom` (dive in/out), `iris` (archival/focus framing), `slice` (bold
    graphic break). Use transitions as part of a piece's visual language rather than random variety.
- **J and L cuts**: letting the next shot's audio enter slightly early (J-cut, ~0.15–0.4 s) or the
  previous shot's audio trail over the new picture (L-cut) bridges cuts smoothly. Because corte does
  not clip sounds at shot boundaries, trigger J-cuts with `{ offset: "-0.25 seconds" }` on the
  incoming shot or let outgoing sounds ring naturally.
- **Cutting with music**: cutting on downbeats creates lockstep drive, but cutting on *every*
  downbeat quickly becomes predictable. Mix downbeat cuts with syncopation (off-beats, snare hits,
  vocal breaths), held shots that span multiple bars, or counter-rhythmic cuts for tension.

## Common motion pitfalls

These are genuine execution defects (not stylistic choices) to watch for on `corte strip` and
`corte motion`:

- **Clipped animations**: a move still mid-flight when its shot cuts off unintentionally.
- **Opacity overshoot**: using an overshooting spring/easing directly on opacity.
- **Accidental jumps or pops**: a coordinate discontinuity mid-shot (`corte motion` flags these).
- **Competing uncoordinated motion**: multiple unrelated elements moving simultaneously with equal
  visual weight so the eye doesn't know where to look.
- **Unreadable duration on essential copy**: informational text exiting before a viewer can finish
  reading it.
