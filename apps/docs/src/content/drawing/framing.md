---
title: Framing and camera moves
summary: Point a 2D camera at a drawing or a region of footage, and plan pushes, holds and pull-backs that ease the way you want.
order: 3
---

A 2D camera frames part of a drawing and moves between framings: a push in on one line of a screen recording, a pull back to reveal the scene.

## Frame a drawing or a piece of footage

The camera arrives on the command's line as typing starts, holds, and pulls back over the last second. The same region places a gold outline.

```ts
import { Assets, Camera, Video } from "corte-video"

const terminal = Assets.video("terminal", new URL("./terminal.mp4", import.meta.url))

export const Command = Video.view({
  name: "Command",
  reads: { time: Video.Time },
  view: (h) => {
    const screen = Video.ref(h.id("screen"))
    const wide = screen.region()
    const command = screen.region({ left: 54, top: 561, right: 1314, bottom: 593 })
    const [a, b, c, d] = command.corners
    const typing = "1.2 seconds"
    const plan = Camera.start(wide)
      .to(Camera.fit(command, { padding: 48 }), { end: typing, length: "0.6 seconds" })
      .to(wide, { last: "1 second" })

    return h.group.children(
      h.camera.frame(plan, h.reads.time).children(
        h.video.id(screen.id).source(terminal).time(h.reads.time.age)
          .geometry({ width: "fill", height: "fill" }),
      ),
      h.path.moveTo(a).lineTo(b).lineTo(c).lineTo(d).closePath()
        .style({ stroke: { paint: "gold", width: 2 } }),
    )
  },
})
```

`h.camera.frame(target)` fits the target in its viewport, centered, without stretching, and clips its children there. The viewport fills its room unless you give it `.geometry(...)`, say for two cameras side by side. What you draw outside the camera, like this outline or a title, keeps its size as the camera moves.

A target is one of these:

- `ref.box()` follows a drawing's layout box as it moves or resizes. `box({ padding: 8 })` grows it by eight of the drawing's pixels, before transforms.
- `ref.region(rect)` follows a rectangle of pixels in an image, video or nested film, measured once on the original with `corte find`. `region()` alone is the visible picture, without letterboxing. A region that `fit: "cover"` crops, even in part, fails: use `contain` or a visible rectangle. `ref.point({ x: "center", y: "end" }, { region: rect })` places a label below it.
- `Camera.fixed({ left, top, right, bottom })` holds a rectangle in the camera's own layout. A drawing can move through it without moving the frame.

`Camera.fit(target, { padding: 48 })` keeps 48 viewport pixels free on each side, after zoom. `{ padding: { bottom: 160 } }` centers the subject above captions.

`Camera.start(target)` begins a plan, and each `.to(target, window)` adds a move, timed with `Video.Window` words. Moves ease in and out. They may touch but not overlap or run out of order. Both targets must be inside the camera during a move, and the held one between moves.

## Direct the movement

A third argument to `.to` shapes the move. `{ easing: Easing.linear }` pans at a constant speed and zooms by a constant ratio per second. To pan before zooming, give each its own curve. Here the zoom waits through the first quarter:

```ts
import { Camera, Easing, Scene } from "corte-video"

const delayed = Easing.piecewise([
  [0, 0],
  [0.25, 0],
  [1, 1, Easing.easeInOut],
])

export const follow = (wide: Scene.FrameTarget, command: Scene.FrameTarget) =>
  Camera.start(wide)
    .to(command, { length: "1 second" }, {
      anchor: "to",
      easing: { pan: Easing.easeInOut, zoom: delayed },
    })
    .to(wide, { last: "1 second" }, { anchor: "from" })
```

The camera pans between the targets' centers, so a zoom also slides an off-center subject across the screen. `anchor` keeps the subject on the pan curve instead. Name the end of the move that frames it: `"to"` on the push in, `"from"` on the pull-back. Its center then moves on screen along the pan curve. This can show an edge of the recording, most when the zoom waits.

Across a cut, build each shot's plan from its own refs and time a move that spans the cut with the same film marks. To match scale between two same-size recordings, keep the source rectangle's size and move only its position.

## Handling a failed move

`h.camera.frame(plan, now)` reports a failed move on the view. To handle a `Camera.MoveOrderError` yourself, call `plan.sample(now)` and pass the framing to `h.camera.frame(framing)`. A plan of your own is any pure `sample(now)` returning a `Result`: a `Scene.Framing`, or an error with a `message`.

## Checking it

`corte inspect --json` lists each camera's center, zoom and viewport under `layout[].camera`.
