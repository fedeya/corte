---
title: Drawing
summary: Shapes, fills, strokes, transforms, effects, layers, images, video and the scene IR under them.
order: 3
---

A frame is a tree of a few primitives. You build it with the elements on `h`, and corte compiles it to the scene IR that the renderers draw.

## Elements

| Element | Draws |
|---|---|
| `h.group` | Its children, over each other or in a row, a column or a grid (see [Text and layout](/docs/text-and-layout)), moved, faded, clipped or blurred together, its box painted behind them |
| `h.layer` | A group drawn to its own pixels first, at a lower resolution if you like |
| `h.mask` | Inside a group: shows the group's other children only where the mask draws |
| `h.rect` | A rectangle, with rounded corners if it has a `radius` |
| `h.ellipse` | An ellipse, or a circle when both radii are equal |
| `h.path` | A path from SVG path data or drawing commands |
| `h.label` | Text, with `h.span` for parts in their own style |
| `h.image` | A PNG, JPEG, WebP, GIF or SVG |
| `h.video` | A frame of a video file or a Lottie animation |
| `h.pixels` | Pixels drawn by code, a shader or a 3D world (see [Pixels and 3D](/docs/pixels-and-3d)) |

Every node has a **geometry**, where it goes in its group and how big it is, and a **style**, how it looks. Give a path in its own box, an image, or a video its content with `.source(...)`. A rectangle or ellipse without an `aspect` fills the available space along each axis you leave unspecified. A group's `fill` paints the box its layout gives it. An empty group inside another group can have no area to paint. A helper can return a shape for its caller to place and style.

```ts
import { Scene, Video } from "corte-video"

export const Card = Video.view({
  name: "Card",
  view: (h) =>
    h.group
      .geometry({ width: 640, height: 360 })
      .style({ opacity: 0.9, radius: 16, clip: "box" })
      .children(
        h.rect.geometry({ width: "fill", height: "fill" }).style({
          fill: Scene.Paint.Linear({
            from: { x: 0, y: 0 },
            to: { x: "100%", y: 0 },
            stops: [
              { offset: 0, color: "#5B3DD5" },
              { offset: 1, color: "#FF6443" },
            ],
          }),
        }),
        h.path.source("M 40 300 C 200 200 440 400 600 300").style({ stroke: { paint: "#FFFAED", width: 4, cap: "round" } }),
      ),
})
```

Calling `.style()` twice merges the two. Setting a key to `undefined` removes it, so a condition reads naturally: `.style({ stroke: selected ? ring : undefined })`.

Use `Video.tags` to build a drawing once outside a view. It has the same drawing builders as `h`. Styling the shape in one view leaves it unchanged in the others. Use `h` inside the view for props, shared reads, slots and instance IDs.

```ts
import { Video } from "corte-video"

const badge = Video.tags.rect.geometry({ width: 80, height: 24 }).style({ radius: 12 })

export const Live = Video.view({ name: "Live", view: () => badge.style({ fill: "#E74C3C" }) })
export const Standby = Video.view({ name: "Standby", view: () => badge.style({ fill: "#F1C40F" }) })
```

Text without a style is 16 pixels and black, as in CSS. The frame's ground is its root group's box: `h.group.style({ fill })` paints the whole frame behind what the group holds. Geometry must be finite numbers. Values that animation pushes slightly out of range, such as an opacity of 1.04 or a width of -0.0001, are clamped instead of rejected.

## Fills and strokes

Write colors as in CSS. Try `tomato`, `#F0D`, `rgb(255 0 220)`, `hsl(308 100% 50%)` or `oklch(70% 0.15 200)`. A color past sRGB is brought into it as a browser does, keeping its lightness and hue.

For translucent paint use `rgba(255, 0, 0, 0.5)`, `rgb(255 0 0 / 50%)`, `#F008` or `#FF000080`. The last hex digits give the alpha. A gradient can fade from a color to `transparent` without going dark along the way.

The color's alpha multiplies with `fillOpacity`, `stroke.opacity` and the opacity of a gradient stop or shadow. For example, `{ fill: "rgb(255 0 0 / 50%)", fillOpacity: 0.5 }` paints red at 25% opacity. Animate the node's `opacity` to fade its fill and stroke together after they overlap.

A shape without `fill` has a clear inside, and without `stroke` no outline. A fill and a stroke both take a paint. Use a color, a repeating drawing or one of these gradients.

- `Scene.Paint.Linear({ from, to, stops })`
- `Scene.Paint.Radial({ center, radius, radiusY, stops })`
- `Scene.Paint.Conic({ center, angle, stops })` sweeps clockwise from the right. The optional angle rotates the start in degrees.

A gradient is in the painted node's own box: (0, 0) is its top-left corner, and each coordinate is pixels or a share of the box (`"50%"`), as CSS places one, so a card fades from its top to its bottom at any size. A radial gradient with a `radiusY` is elliptical, which makes a good vignette:

```ts
import { Scene, Video } from "corte-video"

export const Vignette = Video.view({
  name: "Vignette",
  view: (h) =>
    h.rect.geometry({ width: "fill", height: "fill" }).style({
      fill: Scene.Paint.Radial({
        center: { x: "50%", y: "50%" },
        radius: 1200,
        radiusY: 675,
        stops: [
          { offset: 0.45, color: "transparent" },
          { offset: 1, color: "rgb(13 10 20 / 40%)" },
        ],
      }),
    }),
})
```

Between two stops a gradient mixes its colors in OKLab, with alpha premultiplied, as CSS does by default: red to blue passes an even violet, `#8C53A2`, and a stop fading to `transparent` adds no dark of its own. `interpolation` mixes another way, in the words of CSS's `in …`. `"oklch"` keeps the colors vivid, and `"oklch longer hue"` turns the long way round, through the rainbow. `"srgb"` mixes as most design tools do, and as a browser mixes a CSS gradient of hex colors: red to blue passes `#800080`. Use it to match a gradient made elsewhere. `"srgb-linear"` mixes as light adds up. `Filters.GradientMap` takes the same `interpolation`.

`Scene.colorInterpolator(interpolation)` gives the color a gradient with that `interpolation` shows a share of the way between two colors. A palette's steps or a color a view works out from the time then match a gradient between the same colors:

```ts
import { Scene, Video } from "corte-video"

const dusk = ["#1D2B53", "#FF77A8"] as const
const mix = Scene.colorInterpolator("oklch")

export const Dusk = Video.view({
  name: "Dusk",
  reads: { time: Video.Time },
  view: (h) =>
    h.group.children(
      h.rect.geometry({ width: "fill", height: 40 }).style({
        fill: Scene.Paint.Linear({
          from: { x: 0, y: 0 },
          to: { x: "100%", y: 0 },
          interpolation: "oklch",
          stops: dusk.map((color, i) => ({ offset: i, color })),
        }),
      }),
      h.ellipse
        .geometry({ width: 40, height: 40 })
        .style({ fill: mix(dusk[0], dusk[1], Math.min(h.reads.time.age / 4, 1)) }),
    ),
})
```

A stroke takes a `paint` and a `width`. Use a number for a fixed pen or a track of widths in pixels at fractions of the total path length. Easing works as in an animation track. The pen holds its first and last widths outside the track and clamps negative widths to zero.

With `paintSpace: "box"` (the default), a stroke and fill share the drawing's coordinates. In `"stroke"` space, x follows the path and y crosses the pen from left to right in the direction of travel. A horizontal gradient follows a bend. A vertical gradient colors the two edges differently. The y axis spans the widest pen and scales with the local width. At a crossing the later pass supplies the color.

Animate `range` to reveal part of the stroke. Its ends are fractions of total length across all contours. A reversed or empty range draws nothing. The width track, paint and dashes keep their original positions as the range changes.

```ts
import { Animation, Easing, Scene, Video } from "corte-video"

export const Signature = Video.view({
  name: "Signature",
  reads: { time: Video.Time },
  view: (h) => {
    const drawn = Animation.progress(h.reads.time, { length: "1.5 seconds" }, { easing: Easing.easeInOut })
    const ink = Scene.Paint.Linear({
      from: { x: 0, y: 0 }, to: { x: "100%", y: 0 },
      stops: [{ offset: 0, color: "#DCFF47" }, { offset: 1, color: "#BCB1FF" }],
    })
    return h.path.source("M 100 300 C 250 100 400 500 700 300").style({
      stroke: {
        paint: ink, paintSpace: "stroke", cap: "round",
        width: [[0, 0], [0.35, 28], [1, 3]], range: { from: 0, to: drawn },
      },
    })
  },
})
```

Set `cap` to `butt`, `round` or `square`, `join` to `miter`, `round` or `bevel`, and `dash` to alternating pen and gap lengths in pixels. `dashOffset` shifts the pattern. To cut, combine or mask with the ink, pass the measured path and the same geometry to `Path.outline`. It returns a region in the path's local units as a `Result`, before layout stretches the drawing.

### Repeating drawings

Give `h.pattern` a tile size in whole pixels. Its children draw once in that space, including their own layout, images, pixel sources and effects. They read the tile's size through `Video.Size`. By default the tile repeats at its own size. Set `repeat` to scale each copy in the paint's coordinates, and `transform` to move or turn the repeating plane.

```ts
import { Video } from "corte-video"

export const Ribbon = Video.view({
  name: "Ribbon",
  view: (h) => {
    const dots = h.pattern
      .geometry({ width: 32, height: 32 })
      .style({ repeat: { width: 32, height: "100%" } })
      .children(
        h.rect.style({ fill: "#DCFF47" }),
        h.ellipse.geometry({ width: 18, height: 18, align: "center" }).style({ fill: "#18132F" }),
      )
    return h.path.source("M50 100 Q200 300 350 100").style({
      stroke: { paint: dots, paintSpace: "stroke", width: [[0, 8], [0.5, 48], [1, 8]] },
    })
  },
})
```

## Transforms

Every node's style takes `translate: { x, y }`, which moves it from where layout put it, and `transform`, which scales, slants and turns it around its `origin`, the center of its box unless you give another. Neither moves its siblings, as CSS's `translate` and `transform` don't. Angles are in degrees.

| Field | Does |
|---|---|
| `scale` | Both axes at once. A negative factor mirrors |
| `scaleX`, `scaleY` | One axis, multiplied by `scale` |
| `skewX`, `skewY` | Slants, as italic type leans |
| `rotation` | Turns clockwise |
| `origin` | The point of its box the above happen around: `"center"` (the default), `{ x: "center", y: "end" }` for a bar that grows from its foot, or pixels or shares |
| `matrix` | An SVG matrix `[a, b, c, d, e, f]`, in place of the fields above |

For a different order of operations, nest groups. An isometric floor is a grid rotated 45° inside a group squashed to half its height:

```ts
import { Video } from "corte-video"

export const Floor = Video.view({
  name: "Floor",
  view: (h) => {
    const tiles = Array.from({ length: 16 }, (_, index) =>
      h.rect
        .key(String(index))
        .geometry({ width: 96, height: 96 })
        .style({ fill: index % 2 === Math.floor(index / 4) % 2 ? "#CBBFA9" : "#6E5F4B" }),
    )
    return h.group
      .geometry({ align: "center" })
      .style({ transform: { scaleY: 0.5 } })
      .children(h.group.grid({ columns: ["auto", "auto", "auto", "auto"], gap: 4 }).style({ transform: { rotation: 45 } }).children(...tiles))
  },
})
```

## Draw from another node's geometry

Use `Video.ref(h.id("name"))` to identify a drawing and refer to its laid-out box. Give the drawing `.id(ref.id)`. `h.id` is scoped to the view instance. In a list drawn by one view, use `h.id("card", item.id)` with keys that stay distinct when converted to strings. IDs must be nonempty.

```ts
import { Video } from "corte-video"

export const Diagram = Video.view({
  name: "Diagram",
  view: (h) => {
    const input = Video.ref(h.id("input"))
    const output = Video.ref(h.id("output"))
    const outputTop = output.point({ x: "center", y: "start" })
    const [topLeft, topRight, bottomRight, bottomLeft] = output.box({ padding: 8 }).corners

    return h.group.overlap({ padding: 80 }).children(
      h.group.row({ gap: 120, align: "center" }).children(
        h.label.id(input.id).style({ fontSize: 42 }).children("Input"),
        h.label.id(output.id).style({ fontSize: 42 }).children("Output"),
      ),
      h.path.moveTo(input.point({ x: "end", y: "center" }))
        .lineTo(output.point({ x: "start", y: "center" }))
        .style({ stroke: { paint: "#BCB1FF", width: 3 } }),
      h.path.moveTo(topLeft).lineTo(topRight).lineTo(bottomRight).lineTo(bottomLeft).closePath()
        .style({ stroke: { paint: "#BCB1FF", width: 2 } }),
      h.label.geometry({ at: outputTop, anchor: { x: "center", y: "end" } })
        .style({ fontSize: 24 }).children("Final result"),
    )
  },
})
```

By axis, use `start`, `center`, `end` or a percentage of the target's box. `padding` in `ref.box` is measured in the target's pixels. Corte takes the point before turning and scaling it with its node and groups. `geometry({ at, anchor })` puts the drawing's own anchor there, and its own `transform` turns and scales it about that anchor, so the anchor stays on the point. An `origin` in the transform turns it about another point instead, and an anchor that names one axis turns it about the middle of the other. Its `translate` moves it on from there.

`Video.offset` moves a point by pixels, in one of two spaces. With `space: "drawing"` it moves in the target's own pixels, so the point turns and scales with the drawing: `Video.offset(mug.point({ x: "end", y: "center" }), { space: "drawing", x: 4 })` stays on the handle as the mug tilts. With `space: "picture"` it moves in pixels of the picture, after every camera, transform and deformation: `Video.offset(point, { space: "picture", y: -12 })` stays 12 pixels above the point on screen through a camera zoom. A texture or nested film counts its own pixels before its picture is fitted into another, and the player's zoom has no effect. Move in the drawing first, then in the picture.

Use a point directly in `geometry({ at })` or a path. When a calculation needs the numbers, read them with `Video.measure`. It gets each point by name, in the axes of the group it's drawn in, after cameras and deformations, and takes none of the group's room. A literal point starts in that group's inside.

```ts
import { Kinematics, Video } from "corte-video"

export const Sleeve = Video.view({
  name: "Sleeve",
  view: (h) => {
    const shoulder = { x: 80, y: 120 }
    const grip = Video.offset({ x: 180, y: 140 }, { space: "picture", y: -45 })
    return h.group.children(
      Video.measure(h, { points: { grip } }, (points) => {
        const arm = Kinematics.reach({ root: shoulder, target: points.grip, lengths: [70, 60], bend: "right" })
        return h.group(
          h.path.moveTo(shoulder).lineTo(arm.joint).lineTo(arm.end).style({ stroke: { paint: "blue", width: 12 } }),
          h.rect.geometry({ at: points.grip, anchor: "center", width: 8, height: 8 }).style({ fill: "gold" }),
        )
      }),
    )
  },
})
```

The frame is laid out first with nothing drawn in the measure, then drawn again with its points, so what the points refer to must be drawn outside it. A missing target, a cycle, or a fold that gives the requested pixel two local positions fails with a `FrameLayoutError` that names the point. `corte frame` lists each point read, in its group's axes and in the picture's pixels (`points` in `--json`), and `Movie.inspect` has them as `node.points`.

### Points a drawing declares, and drawings hung on them

An anchor is any point of the drawing: a word, pixels or a share of its own box by axis, `anchor: { x: 12, y: 40 }` for the moth's foot, or a `Video.ref` point of the drawing itself or of a part inside it, so a puppet built from groups is pinned by its hand. A picture keeps the points other drawings meet, measured once in its own pixels, with `Assets.image(name, file, { points })`. Each says where it is and which way it faces, `angle` in degrees clockwise from the picture's right, so up is -90. Give `Video.ref` the image it reads, `Video.ref(id, Clac)`, and `point("crown")` follows that point through the picture's fit, every transform and camera: a name the image doesn't declare doesn't compile. When the drawn image swaps, as a pose does, the reference takes any image that declares the names, an `Assets.ImageFile<"crown">`.

`inherit: { rotation, scale }`, each from 0 to 1, hangs a drawing on the point it's pinned at. With `rotation: 1` it turns so its anchor faces the way that point faces, and turns on as the point turns. With `scale: 1` its size is in the pixels of the point's space: the picture's own for a point it declares, so a beret 700 pixels wide is as wide as 700 of the head drawing's pixels in a close-up or a long shot. A mirrored drawing mirrors what hangs from it. Its own `transform` adds to the turn. An animated weight takes a piece on and lets it go: at 0.5 it takes half the turn and half the change of size.

```ts
import { Assets, Video } from "corte-video"

const Idle = Assets.image("ClacIdle", new URL("./clac-idle.svg", import.meta.url), {
  points: { crown: { x: 1090, y: 40, angle: -90 } },
})
const Wave = Assets.image("ClacWave", new URL("./clac-wave.svg", import.meta.url), {
  points: { crown: { x: 1180, y: 160, angle: -104 } },
})
const Beret = Assets.image("Beret", new URL("./beret.svg", import.meta.url), {
  points: { band: { x: 1350, y: 1700, angle: -90 } },
})

export const Crowned = Video.view({
  name: "Crowned",
  reads: { time: Video.Time },
  view: (h) => {
    const pose = h.reads.time.age < 1 ? Idle : Wave
    const head = Video.ref(h.id("head"), pose)
    const beret = Video.ref(h.id("beret"), Beret)
    return h.group.children(
      h.image.source(pose).id(head.id).geometry({ align: "center", height: 900 }),
      h.image
        .source(Beret)
        .id(beret.id)
        .geometry({ at: head.point("crown"), anchor: beret.point("band"), inherit: { rotation: 1, scale: 1 }, width: 700 }),
    )
  },
})
```

A point read by name that the drawn image doesn't declare fails with a `FrameLayoutError` (`MissingPoint`) that lists the points it has, and an anchor on another drawing with one that says so (`AnchorOutside`). `corte frame` lists each declared point where it lands, in the picture's pixels, and the way it faces (`namedPoints` in `--json`), and each drawing pinned at a point of another: the point, where its anchor landed, how far apart they are, and how much it turned and scaled (`joints`). `Movie.inspect` has them as `node.named` and `node.joint`.

Start a path with `h.path.moveTo(point)`. Each point can be a local `{ x, y }`, a reference, or either moved by `Video.offset`. Use `.cubicTo({ control1, control2, to })` for a cubic bend, another `.moveTo(point)` to start a new contour and `.closePath()` to return to its start. The points resolve in the group's coordinates after layout. These paths and attached drawings take no space in layout.

Use `h.path.source(svgPathData)` for a path with its own layout box. Pass the value of the SVG `d` attribute, such as `"M 0 0 L 100 50"`. Existing calls to `.d()` use the same setter, and the last call to either method sets the outline. Use `.geometry()` and `.id()` before or after giving the path its source, and `.viewBox()` after it. Both path forms take `.key()` and `.style()` before or after their data.

Use the same steps to draw a route and move a marker along it. Start with `Path.moveTo` and pass the list to `h.path.commands`. With numeric coordinates, `Path.fromCommands` can measure it before layout.

```ts
import { Result } from "effect"
import { Path, Video } from "corte-video"

const stops = [{ x: 100, y: 20 }, { x: 200, y: 80 }]
const steps: Path.Commands = [Path.moveTo({ x: 20, y: 80 }), ...stops.map(Path.lineTo)]
const route = Result.getOrThrow(Path.fromCommands(steps))

const Route = (h: Video.H, progress: number) =>
  h.group.geometry({ width: 220, height: 100 }).children(
    h.path.commands(steps).style({ stroke: { paint: "#BCB1FF", width: 3 } }),
    h.ellipse.geometry({ at: Path.sample(route, progress).position, anchor: "center", width: 12, height: 12 })
      .style({ fill: "#FFFAED" }),
  )
```

To extend an existing path, use `.append(stops.map(Path.lineTo))`. The same constructors accept references from `Video.ref`, even for a curve's control points. Those paths need layout before their coordinates are known. Use `Path.LinkedCommands` to decode a complete list with references or `Schema.Array(Path.LinkedCommand)` to decode a fragment. Arc radii must be nonnegative. A zero radius draws a line.

## Frame a drawing or a piece of footage

`h.camera.frame(target).children(...)` fits the target in the camera, centered and without stretching. It clips its children at the viewport, which fills its room by default. Give it `.geometry(...)` for a smaller viewport or two cameras side by side. Draw a title or outline outside the camera to keep its size as the camera moves.

Here the camera arrives before typing starts, holds on the space the finished command will occupy and pulls back over the last second. The same region locates a two-pixel outline.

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

- `ref.box()` follows a drawing's layout box, even as it moves or changes size. `box({ padding: 8 })` expands it by eight local pixels **before** transforms. `Camera.fit(target, { padding: 48 })` reserves at least 48 viewport pixels on each side **after** zoom. To center above captions, use `{ padding: { bottom: 160 } }`.
- `ref.region(rect)` follows pixels of an image, video or nested film. Measure the original once with `corte find`. Use `ref.point({ x: "center", y: "end" }, { region: rect })` for a label below it. `region()` takes the visible picture without letterboxing. A rectangle that `cover` crops, even partly, fails: switch to `contain` or pick a visible rectangle.
- `Camera.fixed({ left, top, right, bottom })` holds a rectangle in the camera's own layout coordinates. A drawing can move through it without moving the frame.

Moves use `Video.Window` and ease in and out by default. Moves may touch; overlapping or out-of-order moves fail. During a move both targets must be inside the camera. Between moves only the held target must be there.

Use `h.camera.frame(plan, now)` to sample the plan and report a failed move on the view. To handle a `Camera.MoveOrderError` yourself, call `plan.sample(now)` and pass the successful framing to `h.camera.frame(framing)`. A custom plan only needs a pure `sample(now)` method returning an Effect `Result` with a `Scene.Framing` on success and a `message` on failure.

### Direct the movement

Pass `{ easing: Easing.linear }` as the third argument of `.to` to move between stationary layout centers at a constant speed and change zoom by a constant ratio per second. To start panning before zooming, give each its own curve. Here the zoom waits for the first quarter of the push.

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

By default, pan moves between the targets' layout centers. Zooming also moves an off-center subject on screen. Use `anchor` when the **subject's on-screen movement** should follow the pan curve instead. The command is the destination on the way in (`"to"`) and the starting point on the way out (`"from"`). On each frame the camera finds the command's center in both framings, including their margins, and moves it between those screen positions. This can reveal an edge of the recording, especially if the zoom waits.

Across a cut, build the plan with each shot's local references and use the same film marks for a move that spans the cut. To match scale on two same-size recordings drawn the same way, keep the source rectangle's dimensions and change only its position. Fitting two independently measured text boxes instead can change the zoom. Check `layout[].camera` in `corte inspect --json` for the center, zoom and viewport.

## Measure and trim a path

Decode `Path.Path` when preparing a shot. It reads SVG path data and requires positive finite length. Pass the resulting path directly to `h.path.source(...)`. Passing a string directly to `source` checks the SVG syntax when the view builds its scene. The `.d()` alias takes the string form.

`Path.sample(path, progress)` gives the point and tangent at a fraction of the distance. To sample at a distance in the path's own units, use `distance / Path.length(path)`. `Path.trim(path, { from, to })` gives geometry for the interval. Animate only `to` to draw a line, or move both ends to send a highlight along it.

```ts
import { Option, Schema } from "effect"
import { Path, Video } from "corte-video"

const route = Schema.decodeSync(Path.Path)("M 20 150 C 90 0 210 0 280 150")

const DrawRoute = (h: Video.H, progress: number) => {
  const visible = Path.trim(route, { from: 0, to: progress })
  const { position } = Path.sample(route, progress)
  return h.group.geometry({ width: 300, height: 180 }).children(
    Option.isSome(visible) && h.path.source(visible.value)
      .geometry({ at: { x: 0, y: 0 }, anchor: "start", width: 300, height: 180 })
      .style({ stroke: { paint: "#FF9F1C", width: 6, cap: "round" } }),
    h.ellipse.geometry({ at: position, anchor: "center", width: 14, height: 14 })
      .style({ fill: "#FFFAED" }),
  )
}
```

The visible stroke and the marker use the same origin and a fixed box. Transform their group to move or scale them together. A `viewBox` set on the stroke alone maps only that stroke, while `Path.sample` continues to report positions and directions in the original coordinates.

To reveal a picture with a brush, put the trimmed stroke inside `h.mask`. When `Path.trim` gives `None`, omit the whole masked picture from a fixed root group. A mask with no drawings leaves its group visible.

```ts
import { Option, Schema } from "effect"
import { Assets, Path, Video } from "corte-video"

const photo = Assets.image("Valley", new URL("./valley.jpg", import.meta.url))
const brush = Schema.decodeSync(Path.Path)("M 0 60 C 140 0 260 120 400 60")
const box = { width: 400, height: 120 }

const Reveal = (h: Video.H, progress: number) => {
  const visible = Path.trim(brush, { from: 0, to: progress })
  return h.group.geometry(box).children(
    Option.isSome(visible) && h.group.geometry(box).children(
      h.mask(h.path.source(visible.value).style({ stroke: { paint: "#FFFFFF", width: 64, cap: "round" } })),
      h.image.source(photo).geometry(box).style({ fit: "cover" }),
    ),
  )
}
```

A `Film.overlay` started inside a shot looks for IDs in its own drawing first, then in the shot's picture. Pass the target's ID to both views through props when they are built separately. In a transition, each shot's overlays keep following its own picture. Other overlays, nests and textures resolve their contents independently. Draw the dependent element while its targets exist. `corte inspect --json` shows a named drawing's four resolved `geometry.corners` and its enclosing `geometry.bounds`. Resolved `path.d` comes with a `path.transform` to map it to frame or texture pixels. Missing targets, duplicate IDs and cycles produce layout errors naming the referring drawing and frame.

## Place points and deform an outline

Use `Path.bounds(path)` to position artwork around the actual curve and `Path.resample(path, { maxSpacing })` to place lights or marks at regular distances on each contour. The spacing is in the drawing's own units. Open contours include both ends. Closed contours include the seam once, and lengthening a curve can change the number of points.

```ts
import { Result, Schema } from "effect"
import { Path, Video } from "corte-video"

const cable = Schema.decodeSync(Path.Path)("M20 60 Q110 140 220 60")

const Lights = (h: Video.H, phase: number) => {
  const curve = Result.getOrThrow(Path.warp(cable, ({ x, y }) => ({ x, y: y + 10 * Math.sin(x / 36 - phase) })))
  const { x, y, width } = Path.bounds(curve)
  const lights = Path.resample(curve, { maxSpacing: 14 }).flatMap(({ points }) => points)
  return h.group.geometry({ width: 240, height: 160 }).children(
    h.path.source(curve).style({ stroke: { paint: "#64748B", width: 2 } }),
    h.label.geometry({ at: { x: x + width, y: y - 24 }, anchor: "end" }).style({ fontSize: 16, fill: "#BCCCDC" })
      .children(`${lights.length} lights`),
    lights.map((at) => h.ellipse.geometry({ at, anchor: "center", width: 6, height: 6 }).style({ fill: "#FFD48F" })),
  )
}
```

`Path.warp` joins the mapped points with straight segments. Decrease `maxSegmentLength` for a denser approximation. Bounds describe the outline before stroke or layout. A move with no segment after it leaves the bounds and the gradient unchanged. A horizontal or vertical path can have a zero dimension, so pad that box before giving it to `.viewBox(...)`.

## Edit a path's commands

Use `Path.commands(path)` to read the outline as absolute commands in its own coordinates. You can change a control point, insert a segment, or build a path from points calculated in your film. `Path.fromCommands` validates and measures those commands so the result works with `h.path.source`, `Path.sample` and `Path.trim`.

```ts
import { Result, Schema } from "effect"
import { Path, Video } from "corte-video"

const original = Schema.decodeSync(Path.Path)("M20 160 C90 25 190 25 260 160")
const steps = Path.commands(original)

const Bend = (h: Video.H, drop: number) => {
  const updated = steps.map((command): Path.Command => {
    if (command[0] !== "C") return command
    const [, firstHandle, secondHandle, to] = command
    return Path.cubicTo({ control1: firstHandle, control2: { ...secondHandle, y: secondHandle.y + drop }, to })
  })
  const edited = Result.getOrThrow(Path.fromCommands(updated))
  return h.path.source(edited).geometry({ width: 280, height: 200 })
    .style({ stroke: { paint: "#C5F7D1", width: 4 } })
}
```

The list begins with a move. Each step has a letter and its arguments, such as `["L", { x: 120, y: 50 }]`. A `Z` closes the current contour and a new `M` starts another. The returned list and its points are immutable. Imported shorthand expands into explicit control points. These coordinates belong to the path's artwork. Pass the steps directly to `h.path.commands` to draw in the parent group's coordinates, or pass the measured path to `h.path.source` for a separate layout box.

## Cut and offset filled shapes

Use `Path.Region` for the area filled by an outline. Decode SVG path data with `Schema.decodeEffect(Path.Region)`, or apply `Path.region(path, { fillRule: "evenodd" })` to an existing path if nested contours should make holes by parity. The default is `nonzero`. Open contours close for filling.

```ts
import { Effect, Result, Schema } from "effect"
import { Assets, Path, Video } from "corte-video"

const photo = Assets.image("Valley", new URL("./valley.jpg", import.meta.url))
const decode = Schema.decodeEffect(Path.Region)
const prepare = Effect.gen(function* () {
  const left = yield* decode("M20 20 H150 V120 H20 Z")
  const right = yield* decode("M120 40 H240 V140 H120 Z")
  return yield* Effect.fromResult(Path.union(left, right))
})

const Wipe = (h: Video.H, windows: Path.Region, progress: number) => {
  const front = Schema.decodeSync(Path.Region)(`M0 0 H${250 * progress} V160 H0 Z`)
  const opening = Result.getOrThrow(Path.intersect(windows, front))
  const box = { width: 260, height: 160 }
  return h.group.geometry(box).children(
    h.mask(h.path.source(opening).geometry(box).style({ fill: "#FFFFFF" })),
    h.image.source(photo).geometry(box).style({ fit: "cover" }),
  )
}
```

The mask stays mounted even when `Path.intersect` returns an empty region. That frame hides the image. An `h.mask` with zero drawings leaves its group visible. Use a common origin and fixed box for the mask and picture.

`Path.subtract(plate, opening)` cuts a hole in a filled plate. `Path.offset(shape, { distance: 8, join: "round" })` grows a border in local units. Negative distances shrink the original shape and can erase it. These operations return `Result` so a view can use them synchronously, and `Effect.fromResult` carries their errors into shot preparation. `Path.boundary(region)` gives an `Option` of a path you can measure or trim again. Use `Path.toSvg(region)` for `clip: { d }`.

## Articulated parts

Use `Kinematics.reach` to aim two fixed-length links at a point. A leg can keep its foot on a floor as the hip moves, and a sleeve can follow a hand as it reaches for a key. Give the root and target in the same drawing space. `bend` chooses the joint's side looking from root toward target. Optional `jointAngle` limits how far it can fold, with `0` straight and `180` folded back, in degrees.

```ts
import { Animation, Easing, Kinematics, Video } from "corte-video"

export const PlantedFoot = Video.view({
  name: "PlantedFoot",
  reads: { time: Video.Time },
  view: (h) => {
    const drop = Animation.progress(h.reads.time, { length: "0.8 seconds" }, { easing: Easing.easeInOut })
    const hip = { x: 80, y: 40 + 40 * drop }
    const floor = { x: 135, y: 169 }
    const pose = Kinematics.reach({
      root: hip,
      lengths: [65, 65],
      target: { x: floor.x, y: floor.y - 12 },
      bend: "left",
      jointAngle: { min: 5, max: 135 },
    })
    return h.group(
      h.path.source(`M ${hip.x} ${hip.y} L ${pose.joint.x} ${pose.joint.y} L ${pose.end.x} ${pose.end.y}`).style({
        stroke: { paint: "#BA654A", width: 16, cap: "round", join: "round" },
      }),
      h.rect
        .geometry({ at: pose.end, anchor: "center", width: 34, height: 24 })
        .style({ fill: "#193342", radius: 5 }),
    )
  },
})
```

Here `pose.end` places the ankle and the shoe stays level. If you draw the links as separate pieces, aim the unrotated art along +x, give each piece a pivot at the start of its link, and apply its entry in `pose.rotations` in the shared parent space. If a target falls short of or beyond the allowed range, the pose stops at the nearest limit, `pose.reached` is `false` and `pose.miss` says how far `pose.end` is from the target. When the target and root coincide the solver uses +x to choose a reproducible pose. See both the planted foot and a hand pressing a key in the [Reach example](https://github.com/fedeya/corte/blob/main/examples/features/Reach.ts). In 3D, `Kinematics.reach3D` poses any number of links and holds the tip on a point of a moving part: see [Holding a tip on a moving part](/docs/pixels-and-3d#holding-a-tip-on-a-moving-part).

## Reusable 2D rigs

Use `Rig2D` when several parts share a joint hierarchy or when an outline has to bend along with a limb. Make the rig once with named joints and the SVG paths in their rest positions. Pose it inside the view with that frame's root placement and targets. The same definition can serve separate shots and characters.

```ts
import { Animation, Easing, Rig2D, Video } from "corte-video"

const puppet = Rig2D.make({
  joints: {
    body: { rest: { x: 0, y: 0 } },
    shoulder: { parent: "body", rest: { x: 20, y: 0 } },
    elbow: { parent: "shoulder", rest: { x: 60, y: 0 } },
    wrist: { parent: "elbow", rest: { x: 100, y: 0 } },
  },
  chains: {
    arm: { joints: ["shoulder", "elbow", "wrist"], bend: "left", jointAngle: { min: 8, max: 120 } },
  },
  paths: {
    sleeve: { d: "M 14 -10 H 99 V 10 H 14 Z", chain: "arm", blendWidth: 28 },
  },
})

export const ReachingPuppet = Video.view({
  name: "ReachingPuppet",
  reads: { time: Video.Time },
  view: (h) => {
    const t = Animation.progress(h.reads.time, { length: "1 second" }, { easing: Easing.easeInOut })
    const posed = Rig2D.pose(puppet, {
      root: { at: { x: 90, y: 100 } },
      targets: { arm: { x: 160 + 35 * t, y: 80 } },
    })
    return h.group(
      h.path.source(posed.paths.sleeve).style({ fill: "#BA654A" }),
      h.ellipse
        .geometry({ at: posed.joints.wrist.at, anchor: "center", width: 20, height: 16 })
        .style({ fill: "#193342" }),
    )
  },
})
```

The sleeve follows both links. Use the same `chain` and `blendWidth` for a stripe painted onto it. When a cuff meets a rigid piece such as a hand, choose a `blendWidth` that ends before the cuff in the rest drawing so it follows the forearm alone. The hand follows the actual wrist even if `posed.reached.arm` is `false`. Use `rotations` to pose joints by hand, with local clockwise angles from rest. A named target controls the two rotations of its chain. The [Rig2D example](https://github.com/fedeya/corte/blob/main/examples/features/Rig2D.ts) reuses the same drawing in two shots with planted feet and different hand targets.

## Effects

Effects go in a node's style, and apply to all of it, a group's children and all, after it's drawn.

| Style | Does |
|---|---|
| `opacity` | Fades it as one layer |
| `blur` | A Gaussian blur, in pixels |
| `shadow: { x, y, blur, color, opacity }` | A drop shadow of everything it draws |
| `blend` | How it mixes with what's under it: `multiply`, `screen`, `overlay`, `difference`, `saturation` and the rest of CSS's blend modes |
| `clip` | Draws only inside its own box (`"box"`, with its radius), a rectangle in it (`{ x, y, width, height, radius }`, in pixels or shares) or a path (`{ d }`) |
| `color: { saturate, brightness, contrast, hueRotate }` | Color adjustments, as CSS filters do them. 1 (or 0 degrees) leaves it unchanged |
| `zIndex` | Draws it over its siblings with a lower one |

A mask is softer than a clip: the group shows its other children through the mask's alpha. A gradient from opaque to clear fades a picture out:

```ts
import { Assets, Scene, Video } from "corte-video"

export const Orbit = Assets.image("Orbit", new URL("./orbit.jpg", import.meta.url))

export const Faded = Video.view({
  name: "Faded",
  view: (h) =>
    h.group
      .geometry({ align: "center", width: 600, height: 400 })
      .children(
        h.mask(
          h.rect.geometry({ width: "fill", height: "fill" }).style({
            fill: Scene.Paint.Linear({
              from: { x: 0, y: 0 },
              to: { x: "100%", y: 0 },
              stops: [
                { offset: 0, color: "#FFFFFF" },
                { offset: 1, color: "#FFFFFF", opacity: 0 },
              ],
            }),
          }),
        ),
        h.image.source(Orbit).geometry({ width: "fill", height: "fill" }).style({ fit: "cover" }),
      ),
})
```

## Layers

Most of a frame is drawn once, as shapes, at the frame's full resolution. A layer is drawn to its own pixels first, then placed in the frame like an image. That lets you:

- draw it at a lower `resolution`, a share of the frame's pixels across, and scale it back up as hard squares with `sampling: "pixelated"`;
- run `filters` over its pixels.

A layer at its full resolution, moved but not turned or scaled, has the frame's pixels: they land on the frame's as drawn, at any fraction of a pixel it moves by, so a dither or a grain stays as sharp on every frame. A layer that's turned or scaled, or drawn at a lower `resolution`, is resampled into the frame, smoothly unless `sampling: "pixelated"`.

For **pixel art**, draw at the resolution of the artwork. At `1 / 8`, a 1920 × 1080 frame holds 240 × 135 squares. Set `antialias: false` to draw 2D shapes, strokes and text with stepped edges on that grid. Use `sampling: "pixelated"` to keep the squares sharp when enlarged. Each nested layer and 3D world smooths its own edges by default.

These settings preserve the colors you chose, including partial opacity. For a fixed palette, use `Filters.Dither.with({ palette, pattern: "none" })` to snap each square to the nearest shade by brightness. Omit `pattern` to mix neighboring shades in a grid.

```ts
import { Filters, Video } from "corte-video"

export const Retro = Video.view({
  name: "Retro",
  reads: { time: Video.Time },
  view: (h) =>
    h.group(
      h.layer
        .geometry({ width: "fill", height: "fill" })
        .style({
          fill: "#5B3DD5",
          resolution: 1 / 8,
          antialias: false,
          sampling: "pixelated",
          filters: [Filters.Dither.with({ palette: ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"], pattern: "none" })],
        })
        .children(
          // The sun rolls across, 240 pixels a second.
          h.ellipse
            .geometry({ at: { x: 400 + h.reads.time.age * 240, y: "50%" }, anchor: "center", width: 400, height: 400 })
            .style({ fill: "#FFD048" }),
        ),
      // Outside the layer, the caption stays sharp, at the bottom middle of the frame.
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ padding: 56, align: { x: "center", y: "end" } })
        .children(h.label.style({ fontSize: 48, fill: "#FFFFFF" }).children("Okay. Pawn to e3.")),
    ),
})
```

| Filter | Does |
|---|---|
| `Filters.Dither.with({ palette, pattern, bias })` | Keeps palette colors solid and mixes the shades around each intermediate brightness (`bayer2`, `bayer4`, `bayer8`). `none` picks the nearest shade. `bias` shifts brightness toward the darkest or lightest color |
| `Filters.Grain.with({ amount, size, seed })` | Film grain from 0 to 1, `size` pixels across (2 by default, classic 35 mm at 1080p; `1` for fine static, `3` for 16 mm). Keep `seed` fixed for paper texture, or step it every 2–3 frames (or use `Look.grain`) for live grain without bloating MP4 files |
| `Filters.Posterize.with({ levels })` | Keeps `levels` even steps of each of red, green and blue: banded poster colors |
| `Filters.GradientMap.with({ colors })` | Colors each pixel by how light it is, along the opaque `colors`, darkest first: a duotone, sepia, a thermal camera |
| `Filters.Displace.with({ amount, size, detail, seed, offset })` | Moves each pixel by a smooth noise, up to `amount` of the layer's units, so edges waver. The noise's waves are `size` units across, with `detail` finer layers from 1 to 6. An animated `offset` makes the waves flow, as heat rises; a new `seed` a few times a second makes a line boil |
| `Filters.Holes.with({ amount, softness, size, detail, seed, offset })` | Clears `amount` of the layer, from 0 to 1, in holes where a smooth noise falls low, their edges hard at `softness` 0 and soft at 1. Animated from 0 to 1, the layer crumbles away |

Filters run in order, each on what the one before drew. A filter of your own is a `Pixels.filter`, in the same list: see [Pixels and 3D](/docs/pixels-and-3d).

`Look` in the **Kit** section of the API reference groups [recipes for picture filters](https://github.com/fedeya/corte/blob/main/packages/kit/src/look.ts). Try `Look.grain(h.reads.time)`, `Look.chalk()`, `Look.boil(h.reads.time)`, `Look.sepia()` and `Look.thermal()`. Each is a list of the filters above, so it goes in `filters` as it is, or beside other looks and filters, `filters: [Look.chalk(), Look.sepia()]`, and any can be copied out and changed:

```ts
import { Video } from "corte-video"
import { Look } from "corte-video/kit"

export const Board = Video.view({
  name: "Board",
  view: (h) =>
    h.group
      .geometry({ width: "fill", height: "fill" })
      .style({ fill: "#262927" })
      .children(
        // Chalk on a board: specks where it didn't take, its edges ragged.
        h.layer
          .geometry({ align: "center" })
          .style({ filters: Look.chalk() })
          .children(h.label.style({ fontSize: 140, fill: "#F1EFE8" }).children("first try")),
      ),
})
```

The pixel grid belongs to the layer, so it moves with the layer and holds still while things move inside it. `resolution` can animate: from 1/40 to 1, the picture comes into focus out of a mosaic.

> **Grain and MP4 file size.** H.264 compresses by matching blocks across frames, which fine noise breaks: at 1080p 30 fps (`amount: 0.08`), 1 px grain changing every frame runs around 120 Mbps (~100 MB for 7 s). Raising `size` to 2–3 px and changing the seed every 2–3 frames (`Look.grain(h.reads.time)` defaults to `size: 2, perSecond: 12`) drops that to ~38–60 Mbps (half to a third the file size) while still reading as live film; a fixed `seed` (`Filters.Grain.with({ amount: 0.06, size: 2 })`, no `Video.Time` needed) drops under 2 Mbps and reads as paper texture.

## Images

Make an image once with `Assets.image` and draw it with `h.image.source(...)`. The film loads it the first time a view or the timeline uses it. Give each file its own name.

```ts
import { Effect } from "effect"
import { Assets, Film, Video } from "corte-video"

const Logo = Assets.image("Logo", new URL("./logo.svg", import.meta.url))

const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.image
      .source(Logo)
      .geometry({ align: "center", width: 400, height: 400 })
      .style({ fit: "contain" }),
})

export default Film.entry(
  Film.make({
    video: { width: 1920, height: 1080, fps: 30 },
    timeline: () => Film.shot(Title, Effect.void, { length: "2 seconds" }),
  }),
)
```

- `fit` places the picture in its box: `contain` (whole and centered, the default), `cover` (cropped to fill) or `fill` (stretched).
- `sampling: "pixelated"` scales pixel art as hard squares.
- `Assets.info(Logo)`, from the timeline, gives the image's `width` and `height`.

For a reusable view, pass the file in its props. The timeline can choose a different image for each shot. `Assets.VideoFile` works the same way for a video.

```ts
import { Assets, Video } from "corte-video"
import { Schema } from "effect"

export const Portrait = Video.view({
  name: "Portrait",
  props: Schema.Struct({ photo: Assets.ImageFile }),
  view: (h) => h.image.source(h.props.photo).geometry({ width: 240 }),
})
```

SVG files are drawn as vectors, sharp at any size. An SVG inherits the film’s default and fallback faces. Give a logo its own fonts with `Assets.image("Logo", url, { fonts: [GoogleFonts.Arimo({ name: "Arial" })] })`. The first sets its default, and the SVG can name any of them by family or alias. This list replaces the inherited faces for that image alone. `corte check` warns when one is missing. Scripts and animations inside an SVG don't run.

## Video

Make a video file with `Assets.video`. The film opens it on first use, including when the timeline calls `Assets.info` or `Footage.play`. `h.video.source(Demo).time(seconds)` draws the frame at that time. Past the end, the last frame holds.

```ts
import { Assets, Video } from "corte-video"

export const Crowd = Assets.video("Crowd", new URL("./crowd.mp4", import.meta.url))

export const Background = Video.view({
  name: "Background",
  reads: { time: Video.Time },
  view: (h) => {
    return h.video
      .source(Crowd)
      .time(h.reads.time.age)
      .geometry({ width: "fill", height: "fill" })
      .style({ fit: "cover" })
  },
})
```

corte decodes only the seconds around each frame it draws, so a frame an hour into a recording is as quick as the first one. Videos with an alpha channel keep it: ProRes 4444, PNG or QuickTime Animation in a `.mov`, and VP9 in a `.webm`.

### Footage: picture and sound together

`h.video.source` draws a picture without sound. To play a recording's picture **and** its sound, place it on the timeline with `Footage.play`. It returns a `Footage.Clip`, a piece of the recording placed in the film; pass that to the view as a prop and draw it with `h.video.clip`. The trim and the speed are written once, so the picture and the sound can't drift apart. After `.clip(...)`, a `.time(...)` or a `.source(...)` doesn't compile.

```ts
import { Effect, Schema } from "effect"
import { Assets, Film, Footage, Video } from "corte-video"

const Demo = Assets.video("Demo", new URL("./demo.mp4", import.meta.url))

const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip, title: Schema.String }),
  reads: { time: Video.Time },
  view: (h) => {
    const { clip, title } = h.props
    return h.group(
      h.video.clip(clip, h.reads.time).geometry({ width: "fill", height: "fill" }),
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ padding: 80, align: { x: "start", y: "end" } })
        .children(h.label.style({ fontSize: 64, fill: "#FFFFFF" }).children(title)),
    )
  },
})

export const timeline = Effect.gen(function* () {
  yield* Film.shot(
    Screen,
    Effect.gen(function* () {
      const clip = yield* Footage.play(Demo, { from: "2 seconds", to: "5 seconds" })
      yield* Film.until(clip.end)
      return { clip, title: "Sign in" }
    }),
  )
  yield* Film.shot(
    Screen,
    Effect.gen(function* () {
      // Two seconds of the film, four of the recording.
      const clip = yield* Footage.play(Demo, { from: "12 seconds", length: "2 seconds", rate: 2 })
      yield* Film.until(clip.end)
      return { clip, title: "Export" }
    }),
    { key: "export" },
  )
})
```

- `from` and `to` trim the recording. `length` says how long it plays in the film, instead of `to`.
- `rate` speeds it up or slows it down, from 0.1 to 10. The sound's pitch follows, as on tape; pass `gain: 0` to mute it.
- `Footage.loop(Demo, { from, to, rate })` goes round instead: from `from` to `to` and back, its sound with it, until its shot ends. A shot that waits for a line loops it as long as the line lasts, however long a new take is. It returns a `Footage.Clip` without an end, drawn the same way. To play an intro once and then go round an idle part, `play` the first and `loop` the second when it ends.
- `clip.at("15.2 seconds")` is the film moment where the recording's 15.2 s plays. `yield* Film.until(clip.at("15.2 seconds"))` times a callout to something that happens in the recording, and stays right if you change the trim.
- `gain`, `role` and `filters` work as they do in `Sound.play`.
- `clip.stop` cuts the sound; the picture is drawn from where the clip was placed, so end the shot there with `yield* clip.ended`.
- `corte check` warns of a clip with sound scheduled that no frame references (`footage_unseen`), and of a picture that plays on after its sound was stopped (`footage_silent`). Each `Footage.play` has its own placement, even when two clips play the same frames together. This checks the scene and the sound schedule before master effects.

### Slow motion and held pictures

Raster footage holds each original picture from its presentation time until the next one starts. A clip held past its end shows the picture just before `to`. In a 30 fps film, `yield* Footage.play(Demo, { rate: 0.25 })` shows all 120 pictures of a second recorded at 120 fps. Change the rate to 1 and it samples pictures 0, 4, 8 and so on. A brief flash can fall between samples even when its sound is heard. A loop starts again at `from` when it reaches `to`. A nest samples its own timeline and holds its last frame before the cut.

Copy a time from `corte find`. The text gives source times in a form you can paste into a clip, with up to nine decimal places. At 60 fps, `from: "2.183333333 seconds"` starts on picture 131. Rounding to `"2.183 seconds"` starts one picture earlier. In JSON the same times are numbers in seconds. Convert them with `Duration.seconds` before passing them to the film.

A text occurrence and a run of changes both include the first and last indices in `frames`. Copy `start` and `end` into `from` and `to` to include both pictures. The exclusive `end` is the next picture's presentation time or the end of the picture track. If neither is known, the result omits `end`. Check for it before trimming. Leaving out `to` plays to the end of the file, which can include more sound.

For `--changes`, `start` is when the first changed picture begins and `lastStart` is when the last one begins. For a single change at 1.04 seconds lasting until 1.08, both starts are 1.04 and `end` is 1.08. **Migration** — use `lastStart` wherever you previously read the start of the last changed picture from `end`. With `--footage`, read these fields on `change.video`. The outer `frame` belongs to the film.

```ts
import { Assets, Footage } from "corte-video"
import { Duration, Effect } from "effect"

export const playChange = (file: Assets.VideoFile, change: { readonly start: number; readonly end?: number }) =>
  Effect.gen(function* () {
    if (change.end === undefined) return yield* Effect.fail(new Error("Choose an out point for this change"))
    return yield* Footage.play(file, { from: Duration.seconds(change.start), to: Duration.seconds(change.end) })
  })
```

For example, in the 120 fps dial from `benchmarks/footage`, the corner lights up on picture 62 and goes dark again on 63. Run `corte find benchmarks/footage/regular.mp4 --changes --region 30x30+0+0` after generating the recording. The two changes are consecutive. The full run ends at 0.533333333 seconds and includes the first dark picture. Use its `lastStart` of 0.525 seconds as the exclusive cut to isolate the flash for one frame at 30 fps.

```ts
import { Assets, Footage } from "corte-video"

export const flash = (dial: Assets.VideoFile) =>
  Footage.play(dial, { from: "0.516666667 seconds", to: "0.525 seconds", rate: 0.25 })
```

### Reading the start of a picture in code

Use the original presentation time to start an edit on a particular picture. It is measured from the file start, so a delayed picture stream keeps its offset from sound. A request before the first picture returns that picture early. Its `start` still tells you when it first appears in the file. Read the picture before preparing the film. Reading a picture with `frameAt` can require file I/O, which the timeline cannot wait for in film time. The example uses the same file for both steps and releases the decoder once it has the time.

```ts
import { Assets, Film, Footage, Scene, Video } from "corte-video"
import { Effect, Schema } from "effect"

const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => h.video.clip(h.props.clip, h.reads.time),
})

export const replay = (file: Assets.VideoFile) =>
  Effect.gen(function* () {
    const format = { width: 1280, height: 720, fps: 30 }
    const { videos } = yield* Assets.load({ videos: [file] }, format)
    const video = videos.get(Scene.AssetId.make(file.name))
    if (video?.kind !== "raster") return yield* Effect.fail(new Error("Replay needs raster footage"))
    const { start } = yield* video.frameAt("2 seconds")
    return Film.make({
      video: format,
      timeline: () =>
        Film.shot(
          Screen,
          Effect.gen(function* () {
            const clip = yield* Footage.play(file, { from: start, rate: 0.25 })
            yield* Film.until(clip.end)
            return { clip }
          }),
        ),
    })
  }).pipe(Effect.scoped)
```

WebM and Matroska often record presentation times in milliseconds. A 30 fps file can start at 0, 33, 67 and 100 ms. At 2/30 s or one nanosecond before 67 ms the second picture still shows. The third starts at 67 ms. Playing at the nominal rate can therefore repeat or skip pictures.

When migrating from film-rate decoding, replace `index / fps` with `picture.start` for the picture's onset. The returned `VideoFrame.index` is an `Assets.PictureIndex` in file presentation order, starting at zero. Use a separate `Film.FrameIndex` for `prepared.sceneAt`. Rebuild saved indices for each file. Dividing an index by the film rate no longer gives its time. At variable rates even the file's average rate cannot tell you that. Use `video.seconds` for duration and `video.frames` for the number of pictures. Opening raster footage reads its timestamps, so a long recording can take longer to open.

### Migrating saved clips

The clip returned by `Footage.play` now includes `to`, a required Effect `Duration` in source time. The same applies to nests. For `{ from: "2 seconds", length: "1 second", rate: 2 }` the source interval is [2 s, 4 s). Without a trim the out point is the source end. Calls to `Footage.play` and `h.video.clip` stay the same.

Regenerate stored `Footage.Clip` JSON and shot props from the original edits. When constructing a clip directly, supply the original exclusive `to` as a `Duration`. Film time rounds independently, so rebuilding it from `end` can select a different picture. Replace `"to" in clip` with `"loop" in clip` to detect a loop. Both kinds now have an out point.

A saved placement with an `end` that contradicts its trim or speed fails at `end`. For example, changing `rate` from 5 to 1 on a five-second source interval also changes its film duration from one second to five. Place it again with `Footage.play` and save the returned clip. A loop has no placed end. Stopping playback leaves the original placement intact.

When both source times round-trip through the film clock exactly, corte takes their difference on that clock before scaling by speed. Otherwise it keeps the difference at nanosecond precision. This keeps a single picture at 120 fps on one 30 fps film frame at quarter speed, while retaining distinct source times even when they map to one film clock tick. A length counted in frames still ends at the counted film boundary.

### Lottie animations

A Lottie animation is a video too, drawn as vectors: `Assets.video` takes a Lottie JSON file or a dotLottie archive (`.lottie`) as it takes an MP4, telling them apart by what's in the file. Place it with `Footage.play` and draw it with `h.video.clip`, or draw it at a time of the view's own with `h.video.source(Confetti).time(seconds)`. It's sharp at any size, `fit` places it in its box, and between two of the animation's own frames corte works out its keyframes for the film's frame, so a 30 fps Lottie moves smoothly in a 60 fps film. It has no sound. A held clip of a Lottie stops on the last film-frame boundary before its out point, or on its in point if that comes later.

```ts
import { Effect, Schema } from "effect"
import { Assets, Film, Footage, Video } from "corte-video"

const Spinner = Assets.video("Spinner", new URL("./spinner.lottie", import.meta.url))

const Loading = Video.view({
  name: "Loading",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => h.video.clip(h.props.clip, h.reads.time).geometry({ align: "center", width: 240, height: 240 }),
})

export const timeline = Film.shot(
  Loading,
  Effect.gen(function* () {
    // Round and round for the three seconds of the shot, at one and a half times its speed.
    const clip = yield* Footage.loop(Spinner, { rate: 1.5 })
    yield* Effect.sleep("3 seconds")
    return { clip }
  }),
)
```

`corte frame` names the layers each Lottie shows on that frame. [velato](https://github.com/linebender/velato) reads the file, so it should come from Bodymovin 5 or later, or from a LottieFiles export. Its image layers draw the pictures the file holds, and for a JSON the pictures beside it; one on the web is refused. What corte doesn't draw yet fails to load with `Assets.UnsupportedLottieError`, which lists each feature with the layers that use it: text layers, expressions, 3D layers, layer effects other than blur, drop shadow, fill and tint, luma mattes, and the rest of `Assets.LottieFeature`. A file velato can't read, a picture on the web, or a dotLottie archive with several animations fails with `Assets.UnreadableLottieError`, which says what to do: for an archive, export the one the film plays.

## The scene IR

`corte inspect` prints a frame as the renderers see it: a tree of plain, tagged nodes with absolute positions, such as `{ _tag: "Rect", x, y, width, height, fill }`. You can build frames directly with `Scene.Frame`, `Scene.Group`, `Scene.Rect`, `Scene.Text` and the rest. `Scene.decode` checks one as corte checks a film's, and a program of yours draws it and writes the movie (see [Films](/docs/films), "Frames outside a film").

```ts
import { Scene } from "corte-video"

export const frame = Scene.Frame({
  width: 1920,
  height: 1080,
  root: Scene.Group({
    fill: "#101018",
    children: [Scene.Text({ align: "center", fontSize: 96, fill: "#FFFFFF", text: "Hola" })],
  }),
})
```
