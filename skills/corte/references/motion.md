# Motion

Corte motion patterns, timing regimes, and cut mechanics. Frame counts assume 30 fps (scale by
`fps / 30` at other rates).

## Technical invariant: mark-driven timing

Drive motion from timeline **marks** (`Film.now`, line `start`/`end`) via `Video.since(now, mark)`
or `Moment.progress(now.at, { from, to })`, never hardcoded frame numbers inside views, so upstream
edits propagate automatically.

## Corte motion code patterns

- **Easing**: `Animation.progress(Video.since(now, mark), { from: 0, to: frames, easing: Easing.easeOut })`. Use
  `Easing.cubicBezier({ x1, y1, x2, y2 })` for a custom curve or `Easing.piecewise` to join curves.
  - Linear is valid for dolly/slider camera moves, steady pans, mechanical loops, scrolling credits,
    and deadpan graphic wipes.
  - Never overshoot `opacity` or color (clamping at `[0, 1]` stutters) — use monotonic `progress`
    or critically damped springs (`bounce = 0`).
- **Stepped time** (on twos/threes): `Math.floor(frame / 2) * 2` for tactile/stop-motion/editorial feel.
  For a fixed number of jumps over a duration, use `Easing.steps(count)` as the curve.
- **Springs** (parameterized by duration `d` in seconds and `bounce` in `0..0.4`):

```ts
import { Animation, Moment, Video } from "corte-video"

/** A damped spring from `mark`, parameterized by duration (seconds) and bounce (0..0.4). */
export const spring = (now: Video.Now, mark: Moment.Moment, duration = 0.5, bounce = 0) =>
  Animation.spring({
    frame: Video.since(now, mark),
    fps: now.fps,
    stiffness: ((2 * Math.PI) / duration) ** 2,
    damping: (4 * Math.PI * (1 - bounce)) / duration,
  })
```

- **Staggered group helper**:

```ts
import { Animation, Easing, Moment, Video } from "corte-video"

/** Staggered progress for item `index`, offset by `step` frames from `enter`. */
export const shown = (now: Video.Now, enter: Moment.Moment, index: number, step = 3) =>
  Animation.progress(Video.since(now, enter) - index * step, { from: 0, to: 10, easing: Easing.easeOut })
```

- **Expressive techniques in corte code** (use only when they fit the material — skip for crisp
  minimal or formal graphics):

| Technique | In corte |
|---|---|
| Anticipation | `Animation.interpolate(Video.since(now, mark), [[0, 0], [3, -0.08, Easing.easeOut], [15, 1, Easing.easeOut]])` |
| Follow-through / overlap | Same spring on child parts with `delay: 2..4` frames |
| Squash & stretch | `.style({ transform: { scaleX: 1 + s, scaleY: 1 / (1 + s), origin: { x: "center", y: "end" } } })` |
| Camera push / pan / drift / shake | Wrapper `h.group.style({ transform: { scale, translate, origin } })`; handheld drift/shake via `Animation.noise` |
| Motion blur | `Video.shutter(h, { open: 0.5, samples: 8 }, (now) => …)` for a moving part of a view, using `now` to animate it. `Space.shutter` for a world in 3D. |

## Choosing a timing regime (match material & genre)

Match each element's motion to its **material and role** (heavy objects, crisp UI, and cameras
should not be forced onto one curve). Do not extrapolate interactive UI speeds to every genre:

- **Snappy UI / product**: entrances ~8–18 f, exits ~60–80% faster, tight 2–3 f stagger.
- **Editorial / contemplative / cinema**: slow reveals 24–60+ f, unhurried camera drift, generous holds.
- **Punchy / kinetic / music**: instant 0–4 f snaps, hard cuts, sharp burst-vs-freeze contrast.
- **Physical / characterful**: anticipation + varied mass timing + follow-through settle.

## Stillness, reading time, and cuts

- **Accidental drift vs. living motion**: avoid unintended creep on settled titles; intentional
  stillness, hand-drawn boil (`Look.boil`), slow camera drift, or beat pulse (`Cut.beat`) are all valid.
- **Informational text hold**: allow ~0.5 s + ~0.3–0.4 s/word once legible (~15–20 CPS) when the
  viewer must read every word (rapid kinetic/lyric flashes are valid exceptions).
- **Cuts & transitions**: hard cuts keep momentum; transitions (`fade`, `slide`, `wipe`, `zoom`,
  `iris`, `slice`) work best as a deliberate visual language. Use `transition: Transition.fade(over)` (or `Transition.make`) so cut
  timing and total duration stay exact. Match-on-action and eye-trace hide cuts; breaking continuity
  creates deliberate shock or graphic punctuation.
- **J and L cuts**: sounds continue across shot cuts; trigger J-cuts with `{ offset: "-0.25 seconds" }`
  on the incoming shot or let outgoing audio ring naturally. Mix on-beat cuts with syncopation or
  multi-bar holds so beat edits don't feel mechanical.

## Execution defects to avoid

Clipped animations at shot ends, opacity overshoot, mid-shot coordinate pops (`corte motion`),
uncoordinated simultaneous clutter, and informational text exiting before it can be read.
