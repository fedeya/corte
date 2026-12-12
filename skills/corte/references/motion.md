# Motion

Corte motion patterns, timing regimes, and cut mechanics. A view computes with seconds and writes
a length of time in words (`"0.4 seconds"`), so a motion lasts as long at 24 fps as at 60.

## Technical invariant: mark-driven timing

Drive motion from timeline **marks** (`Film.now`, line `start`/`end`), never from a time of the
film written inside a view, so upstream edits propagate automatically. A view says when with a
**window**, and every reader takes the same four forms:

```ts
import { Animation, Easing, Video } from "corte-video"
import type { Moment } from "corte-video"

export const moves = (now: Video.Now, drop: Moment.Moment, land: Moment.Moment, line: Moment.Range) => ({
  // A length from a start; without a start, the shot's first while.
  slam: Animation.progress(now, { start: land, length: "0.4 seconds" }, { easing: Easing.backOut }),
  enter: Animation.progress(now, { length: "0.5 seconds" }, { easing: Easing.easeOut }),
  // Between two marks; a range (a line, a sound, a shot) passes whole.
  fall: Animation.progress(now, { start: drop, end: land }, { easing: Easing.easeIn }),
  read: Animation.progress(now, line),
  // A length up to an end: the lead-in to a line.
  lead: Animation.progress(now, { end: line.start, length: "0.3 seconds" }),
  // The last while of the shot.
  leave: 1 - Animation.progress(now, { last: "0.4 seconds" }),
  // Whether a window is open, for what is on or off.
  lit: Video.within(now, { start: land, length: "0.1 seconds" }),
})
```

`Video.during(h, window, (now) => …)` draws only while a window is open, and gives a `now` whose
`age` counts from where it opens. For plain arithmetic, `now.age` is seconds since the shot (or
window) began, `now.remaining` seconds until it ends, and `Video.since(now, mark)` seconds since a
mark: a turn of `Video.since(now, mark) * 90` degrees, a shake that dies away.

## Corte motion code patterns

- **Easing**: `Animation.progress(now, { start: mark, length: "0.4 seconds" }, { easing: Easing.easeOut })`.
  Use `Easing.cubicBezier({ x1, y1, x2, y2 })` for a custom curve or `Easing.piecewise` to join curves.
  - Linear is valid for dolly/slider camera moves, steady pans, mechanical loops, scrolling credits,
    and deadpan graphic wipes.
  - Never overshoot `opacity` or color (clamping at `[0, 1]` stutters): give them a curve that
    stays between 0 and 1, such as `Easing.easeOut`.
- **Overshoot** (a pop, a slam, a settle): what runs past its end and comes back is the easing,
  and the window's length says how long it takes. `Easing.backOut` runs about a tenth past and
  comes back once: `Animation.progress(now, { start: mark, length: "0.4 seconds" }, { easing: Easing.backOut })`.
  `Easing.spring({ overshoot: 0.2 })` runs a fifth past, swings back under and settles by the
  window's end; a larger `overshoot` goes further and rings for longer. Use it for what lands with
  weight, a title slammed down or a letter dropped:

```ts
import { Animation, Easing, Video } from "corte-video"
import type { Moment } from "corte-video"

const bounce = Easing.spring({ overshoot: 0.2 })

export const pop = (now: Video.Now, mark: Moment.Moment) =>
  Animation.progress(now, { start: mark, length: "0.7 seconds" }, { easing: bounce })
```

- **Stepped time** (on twos/threes): `Video.posterize(now, { frames: 2 })` gives a `now` held at
  each pose's start; read it as any `now` (`Animation.progress(held, …)`, `Video.since(held, mark)`)
  for a tactile/stop-motion/editorial feel. For a fixed number of jumps over a window, use
  `Easing.steps(count)` as the curve.
- **Staggered group helper**:

```ts
import { Duration } from "effect"
import { Animation, Easing, Moment, Video } from "corte-video"

/** Staggered progress for item `index`: each enters `step` seconds after the one before, from `enter`. */
export const shown = (now: Video.Now, enter: Moment.Moment, index: number, step = 0.1) =>
  Animation.progress(
    now,
    { start: Moment.add(enter, Duration.seconds(index * step)), length: "0.35 seconds" },
    { easing: Easing.easeOut },
  )
```

- **A frame's own**: `Video.frame(now)` is the frame's number, only for what changes on every
  frame, such as grain (`Animation.random(seed, Video.frame(now))`) or a frame counter. It is not
  a unit of time: a motion written with it changes speed with the frame rate.
- **Expressive techniques in corte code** (use only when they fit the material — skip for crisp
  minimal or formal graphics):

| Technique | In corte |
|---|---|
| Anticipation | `Animation.interpolate(Video.since(now, mark), [[0, 0], [0.1, -0.08, Easing.easeOut], [0.5, 1, Easing.easeOut]])`, its points in seconds |
| Follow-through / overlap | The same curve on child parts, each window starting 0.07–0.13 s later: `{ start: Moment.add(mark, "0.1 seconds"), length: "0.4 seconds" }` |
| Squash & stretch | `.style({ transform: { scaleX: 1 + s, scaleY: 1 / (1 + s), origin: { x: "center", y: "end" } } })` |
| Camera push / pan / drift / shake | Wrapper `h.group.style({ transform: { scale, translate, origin } })`; handheld drift/shake via `Animation.noise` |
| Motion blur | `Video.shutter(h, { open: 0.5, samples: 8 }, (now) => …)` for a moving part of a view, using `now` to animate it. `h.space(World(h, {})).shutter({ samples: 8 })` for a moving 3D world. |

For particles, `Animation.emit(now, { during: {}, perSecond: 200, lifetime: "2 seconds" })` gives the live births on any seek. Use each `id` for stable randomness and `life.age` for motion. In a Space view, map them to `Space.Instance` rows and use `h.instances.placements(rows).children(Spark(h, {}))`. For 2D, use the same call with `Scene.Placement` rows. To interleave different drawings, use `h.instances.variants({ dot, streak }).placements(rows)` with a `variant` name on each row.

## Choosing a timing regime (match material & genre)

Match each element's motion to its **material and role** (heavy objects, crisp UI, and cameras
should not be forced onto one curve). Do not extrapolate interactive UI speeds to every genre:

- **Snappy UI / product**: entrances ~0.25–0.6 s, exits ~60–80% faster, tight 0.07–0.1 s stagger.
- **Editorial / contemplative / cinema**: slow reveals 0.8–2+ s, unhurried camera drift, generous holds.
- **Punchy / kinetic / music**: instant snaps of 0–0.13 s, hard cuts, sharp burst-vs-freeze contrast.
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
