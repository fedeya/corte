# Motion

How things move in a film that looks made by hand: easing, springs, durations, staggers, the
principles of animation in corte code, and cuts. Frames are at 30 fps (one frame is 33 ms);
multiply by `fps / 30` for other rates.

A motion starts at a mark, never at a frame number written in a view: the timeline returns the
moment it starts (`Film.now`, a line's `start`), and the view counts frames from it,
`Video.since(now, mark)`, or reads how far it has gone between two, `Moment.progress(now.at, {
from, to })`. A line said later, or a shot made longer before it, then moves the motion with it.

## Contents

- A motion vocabulary per film
- Easing
- Springs
- Durations
- Staggers
- The principles, in corte
- Holding still
- Cuts and transitions
- What looks amateur

## A motion vocabulary per film

Before animating, write in `look.ts` how this film moves, as named functions that every shot
uses: how things **enter**, **leave**, **move**, **hit** and **settle**, with their durations and
curves. One easing family, one direction convention (forward means yes, reversed means no), one
kind of hit. A film whose shots each invent their motion looks like a reel of templates. Name
motions by role, never by look: `enter(now, mark)`, not `slideUpFade`.

The subject decides the vocabulary: a film about old film stock weaves and flickers; one about a
terminal types and snaps; one about a toy bounces. One orchestrated moment per shot, the hero
move, lands better than many scattered effects.

## Easing

| Motion | Curve | In corte |
|---|---|---|
| Entering | Decelerates: fast in, gentle stop | `Animation.progress(Video.since(now, enter), 0, 12, "easeOut")` |
| Leaving | Accelerates: gentle start, fast out | `Animation.progress(Video.since(now, leave), 0, 8, "easeIn")` |
| Moving while on screen | Both | `"easeInOut"` |
| Arriving with weight | Overshoots, then settles | `Animation.spring(...)` with some bounce, or `"backOut"` |
| Mechanical or looping (gears, a spinner, a conveyor, scrolling credits) | Constant speed | `"linear"` |

Nothing else is linear: "nothing in real life" moves at constant speed. Only position and scale
overshoot; opacity and color never do (an opacity of 1.04 is clamped, but the curve that produced
it still reads as a stutter). Fade with `progress`, move with springs.

Material's emphasized curves are cubic Béziers, decelerate `(0.05, 0.7, 0.1, 1)` and accelerate
`(0.3, 0, 0.8, 0.15)`. corte has no Bézier helper, but any `(t) => number` is an easing: a
power curve (`1 - (1 - t) ** 4` for a strong ease-out) gets close.

**Stepped time** is a look of its own: animate on twos (`Math.floor(frame / 2) * 2`) or threes
for hand-drawn, stop-motion or undercranked film, and hold poses. Cuadro's gallop steps through
twelve photographs this way. Use it as a choice for a whole section, not by accident.

## Springs

`Animation.spring({ frame, fps, delay, stiffness, damping, mass })` is a damped spring in physical
units. Think of it as Apple does, in a duration `d` (seconds) and a bounce `b` (0 none, 0.15
brisk, 0.3 visibly bouncy, above 0.4 too much), and convert at mass 1:

```ts
import { Animation, Moment, Video } from "corte-video"

/** A spring from `mark`, by its duration in seconds and its bounce. */
export const spring = (now: Video.Now, mark: Moment.Moment, duration = 0.5, bounce = 0) =>
  Animation.spring({
    frame: Video.since(now, mark),
    fps: now.fps,
    stiffness: ((2 * Math.PI) / duration) ** 2,
    damping: (4 * Math.PI * (1 - bounce)) / duration,
  })
```

| Feel | Duration, bounce | Stiffness, damping |
|---|---|---|
| Quick, no bounce (UI-like) | 0.4 s, 0 | 247, 31 |
| Default (corte's own default is close) | 0.5 s, 0 | 158, 25 |
| Brisk | 0.5 s, 0.15 | 158, 21 |
| Bouncy, a toy, a pop | 0.5 s, 0.3 | 158, 18 |
| Heavy, slow to settle | 0.8 s, 0.15 | 62, 13 |

Material uses a damping ratio of 0.9 for position and 1.0 for opacity and color; its expressive
set goes down to 0.6.

## Durations

Interface motion guidelines are floors for video, which has no input lag to hide but has to read
on a phone:

| Motion | Frames |
|---|---|
| A small element enters (an icon, a word, a badge) | 9 to 12 |
| A large element enters (a card, a title, a chart) | 12 to 18 |
| A move across the frame, a camera move | 18 to 30 |
| Leaving | About 70 percent of the entrance: 6 to 12 |
| A hit (impact, punch, flash) | 2 to 4 to land, 8 to 15 to settle |
| A full-frame transition | 10 to 20 |

Duration grows with distance and size. Over half a second for a small element feels slow.

## Staggers

Never everything at once: it leaves no focus. Never a metronome row either: "fully sequential
looks robotic, all at once looks cheap". Offset items 2 or 3 frames apart, in reading order, and
keep a whole cascade under about 20 frames. Give the hero element its own beat: it leads, or it
lands last, on purpose.

```ts
import { Animation, Moment, Video } from "corte-video"

/** How far item `index` of a row has entered: 3 frames after the one before, from the row's mark. */
export const shown = (now: Video.Now, enter: Moment.Moment, index: number) =>
  Animation.progress(Video.since(now, enter) - index * 3, 0, 10, "easeOut")
```

## The principles, in corte

| Principle | In motion graphics | In corte |
|---|---|---|
| Anticipation | A 2 to 4 frame counter-move before a big move | `Animation.interpolate(Video.since(now, mark), [[0, 0], [3, -0.08, "easeOut"], [15, 1, "easeOut"]])` |
| Follow-through and overlap | Parts settle 2 to 4 frames after the body | The same spring for the parts, with `delay` 2 to 4 frames later |
| Squash and stretch | Keep the area: `scaleX × scaleY ≈ 1` | `.style({ transform: { scaleX: 1 + s, scaleY: 1 / (1 + s), origin: { x: "center", y: "end" } } })` |
| Slow in, slow out | Easing, above | `progress(..., "easeInOut")` |
| Arcs | Organic things travel on curves; interface-like graphics move straight, never diagonally | `x` linear in progress and `y` on a parabola, or a group turned around an `origin` |
| Staging | One focal point at a time | Dim, blur or shrink what isn't the focus while the hero moves |
| Secondary action | A shadow, a glint, a wobble that serves the main move | A second, smaller spring on a child group |
| Timing | More frames reads heavier | Durations, above |
| Exaggeration | Push it so it reads on a phone | Bigger moves, longer holds, bolder hits |
| Appeal | Shapes and motion with a clear personality | The film's motion vocabulary, kept |

Camera moves are a group transform around the whole shot: `h.group.style({ transform: { scale, origin } })`
for a push in, `translate` for a pan, `Animation.noise` for a handheld drift and a decaying noise
for a shake. Motion blur in 3D is `Space.shutter`; in 2D, draw two or three fading copies along
the path for the fastest frames (a smear), or nothing: at 30 fps short moves read without it.

## Holding still

- Something that has landed holds **dead still**. A title that keeps drifting after it lands
  reads as unfinished. A slow push on the whole frame is a camera move; text creeping on its own
  is not.
- Text holds from when it stops moving: at least 15 frames plus 9 a word to be read once; about
  18 frames a word to be read twice, which is what text carrying the story needs.
- Hold the frame 10 to 20 frames before a reveal (a third to two thirds of a second, an
  `Effect.sleep` in the script), with the music pulled out, then land it.
- After a punchline or a reveal, hold the reaction 15 to 30 frames (half a second to a second)
  before the next beat.

## Cuts and transitions

- **Hard cuts by default.** A transition is a statement: a dissolve (`fade`) says time has passed;
  an `iris` says "the end" or "look here"; a `slide` (a push) says "next"; a `wipe` says "meanwhile";
  a `zoom` (the next shot fading in as it settles from a little larger) says "closer"; a `slice`
  (the frame cut on its diagonal, its halves parting) is a graphic break between sections.
  "Avoid using too many video transitions."
- Walter Murch's priorities for a cut, in order: emotion, story, rhythm, eye trace, the plane of
  the screen, space. A cut that serves the feeling beats a cut that matches.
- **Cut on action**: start a move at the end of one shot and finish it in the next, so the motion
  carries the eye across the cut.
- Match cuts (a shape or motion that continues across the cut) need nearly perfect alignment:
  check the frames on both sides with `corte strip`.
- Keep where the eye is: if the last frame's focus is on the right, the next shot's focus starts
  near there.
- **J and L cuts**: let the next scene's sound start 4 to 12 frames (0.15 to 0.4 seconds) before
  its picture (a J-cut), or the last scene's sound trail into the next picture (an L-cut). In corte
  a sound isn't cut at its shot's end, so play it where it starts: near the end of the last shot's
  script for a J-cut (`Sound.play(door, { offset: "-0.25 seconds" })` at the start of the next
  shot's script does the same),
  and in the last shot's script, ringing on, for an L-cut.
- On a beat grid, cut on downbeats; inside a shot, land hits on beats.

## What looks amateur

- Linear keyframes; one easing for everything; mixed easings with no logic.
- Everything moving at once, or everything in a metronome row.
- Opacity that overshoots; fades that are the only motion there is.
- Text that leaves before it can be read; titles that drift after landing.
- An animation cut off by the end of its shot.
- A transition on every cut.
- Motion that doesn't mean anything: every element wobbling, breathing or floating "for life".
  In a trip, a dream or a music-driven section, breathing and pulsing are the meaning: there they
  should move with the beat (the template's `pulse(h.reads.cut, now)`, or
  `Cut.beat(h.reads.cut, now.at)`), not on their own.
