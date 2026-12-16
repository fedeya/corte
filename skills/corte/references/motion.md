# Staging motion

## Pick the landing first

Draw the settled frame. Name the one thing the eye should reach, then work backward to the
pose that sets it up. At a cut, try keeping that point in the same region of the frame. A jump
to the opposite side can sell surprise, but costs the viewer time to find the subject again.

- **Contact.** If an object hits on a sound, its approach ends at the mark. A rebound starts
  there. Starting an entrance at the click makes the landing late. For a reveal triggered by
  the click, opening the window there is exactly right.
- **Weight.** A heavy part commits early and takes time to stop. A loose strap or sleeve can
  follow through after the body settles. Move the parent for the main action and delay only
  what has a reason to lag. Compare the frame before contact, contact itself and the next two.
- **Type.** Lay out the final line with all its words present. Reveal spans in place so earlier
  words stay put. Decide which word owns punctuation. Keep the final line still long enough
  to read at phone size. Attach an accent to its word with `Video.ref` so a font change moves
  both. Check descenders and line wraps. Split graphemes with `Intl.Segmenter`.
- **Music.** Pick the beats that change meaning. A long hold across several beats gives the
  next accent more force. For a deliberate sequence of equal hits, mark each in the timeline
  with `Tempo.next`. Don't round a beat to a fixed number of frames.

## Shape the approach

Try a quick entrance and a longer hold for a fact, a slow reveal for a landscape, a snap
followed by stillness for punctuation. Shorten travel before speeding up a move the eye loses.
For overlapping entrances, decide whether the viewer should perceive a group or read a sequence.
Increase the stagger until the order is clear, then check the last item still has time to settle.

Use a mark shared with the sound or line. A lead-in that starts before the shot needs more
room in the timeline. These are alternative ways to relate the picture to that mark.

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

- Keep constant speed for a conveyor, credits or a camera already moving across a cut.
  Ease into a hit and out of a reveal. Let a spring overshoot scale or position only if the
  material yields. Keep opacity and color within range. See `Easing.spring` and `Easing.cubicBezier`.
- For stop motion or drawings on twos hold a pose across frames with `Video.posterize`. For a
  fixed number of jumps across a varying duration use `Easing.steps`. Change the shot's frame rate
  as a test. Only frame-counted actions should change duration. Check the spacing with
  `corte motion --view Name --range ... --output out/onion.png`: it lists each drawing, how long
  it's held and how far it moves from the one before, and draws them one over another.
- Act a character with key poses. Give its view its controls as props (turn, lids, which mouth),
  then stack gestures over a rest pose: `pipe(rest, Animation.overlay(t, keys, { as: Face,
  fadeIn, fadeOut }), …)`. Key a blink or a glance in seconds from a mark; key a turn at the
  head's yaw as whole values of a smaller struct. A `Space.view` with the same props is the same
  character in 3D.
- Put a hat on a head, a glove on a wrist or a foot on a rim by the drawings' own points, never a
  table of numbers found by eye. Declare each picture's points once with
  `Assets.image(name, file, { points: { crown: { x, y, angle } } })`, read one with
  `Video.ref(id, image).point("crown")`, and pin the piece by its own point:
  `geometry({ at: head.point("crown"), anchor: hat.point("band"), inherit: { rotation: 1, scale: 1 } })`
  turns and sizes it with the head on every pose. `corte frame` lists each point and each joint's
  gap in pixels.
- For particles, use `Animation.emit` and seed variation by birth ID. For a crowd use
  `Video.H.instances` or `Space.H.instances`. Check a late frame in isolation.
- A slow pan needs a clear foreground or a destination. Follow a drawing with `Camera` and
  `Video.ref`. Before adding motion blur inspect the unblurred trajectory. Use `Video.shutter`
  on the moving part or the shutter on the mounted world for 3D.

## Cut and verify

Try a hard cut on matching action. Let sound lead a cut to introduce the next space, or trail it
to connect the two. For a deliberate overlap use `Transition.fade` or `Transition.make` so the
edit keeps its length. Inspect both sides for a repeated pose or an interrupted gesture.

Use `corte timeline` to locate the event, `corte strip` for consecutive frames and `corte motion`
for unexpected jumps. If a title drifts, inspect its parent and camera too. Change a pause or
the tempo and check the same event again. A move tied to the right mark will follow it.
