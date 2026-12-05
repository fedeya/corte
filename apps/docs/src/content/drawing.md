---
title: Drawing
summary: Shapes, fills, strokes, effects, images, videos, and the scene IR under them.
order: 3
---

A frame is a tree of a few primitives. You build it with the Effect UI vocabulary on `h`, and corte compiles it to the scene IR that the renderers draw.

## The vocabulary

| Element | Draws |
|---|---|
| `h.group` | Children, moved with `.translateBy`, scaled, stretched, slanted and rotated with `.transform`, faded with `.opacity`, cut with `.clip`, and with `.blur`, `.shadow` and `.blend` |
| `h.stack` | Children laid out one after another, without measuring: see Text and layout |
| `h.layer` | A group drawn to pixels of its own first: at a lower `.resolution`, scaled back up `.pixelated()` |
| `h.mask` | Inside a group: shows the group's other children only where it draws |
| `h.rect.geometry({ x, y, width, height })` | A rectangle, with corners rounded by `radius`, and `radiusY` for a different vertical radius |
| `h.ellipse.geometry({ cx, cy, rx, ry })` | An ellipse, or a circle when the radii are equal |
| `h.path.geometry({ d })` | A shape drawn by SVG path data |
| `h.label.geometry({ x, y })` | Text, its children, with `h.span` for stretches in a style of their own |
| `h.image.source(Logo).geometry(box)` | A PNG, JPEG, WebP, GIF or SVG made with `Assets.image` and declared in the composition's assets |
| `h.video.source(Demo).time(seconds).geometry(box)` | A frame of a video made with `Assets.video` and declared in the assets |

A group sets one property per method. What draws is split as SVG splits it: its geometry says where it is and what shape it has, and its style says how it looks. `.geometry(...)` is required, and so are an image's or a video's `.source(...)` and a video's `.time(...)`, which `.clip(...)` gives both of: an element missing one isn't content yet, so a view that forgets it doesn't compile. `.style(...)` is optional. Every method returns the element, so they go in any order, `.key(...)` included, and a helper can return an element for its caller to style:

```ts
h.group.opacity(0.8).clip({ x: 0, y: 0, width: 640, height: 360, radius: 16 }).children(
  h.rect.geometry({ x: 0, y: 0, width: 640, height: 360 }).style({
    fill: Scene.Gradient.Linear({ from: { x: 0, y: 0 }, to: { x: 640, y: 0 }, stops: [
      { offset: 0, color: "#5B3DD5" }, { offset: 1, color: "#FF6443" },
    ] }),
    stroke: { color: "#FFFAED", width: 2 },
  }),
  h.path.geometry({ d: "M 40 300 C 200 200 440 400 600 300" }).style({ stroke: { color: "#FFFAED", width: 4, cap: "round" } }),
)
```

Calling `.style(...)` again adds to what the first call set, and a key set to `undefined` unsets it, so a condition reads as it says: `.style({ stroke: selected ? ring : undefined })`. A group, a stack, a layer and a mask hold only what draws: a bare string in one doesn't compile, as text goes inside a label.

What's optional has a default: a rect without `radius` is square, text without `opacity` is opaque, and text without a style is 16 pixels and black, as CSS draws it. Geometry must be finite. Values animation pushes past their range are clamped, not rejected: a scale of 0 or below it (which mirrors), an opacity of 1.04, a width of -0.0001.

## Fills and strokes

A color is written as CSS writes opaque ones: `#FF00DC`, `#F0D`, `rgb(255 0 220)` or `hsl(308 100% 50%)`, with commas or without. Each becomes `#rrggbb` when the frame is checked, so a hue can turn with the frame and every renderer, 3D included, draws the same color. Transparency is an opacity's: `fillOpacity` for the inside, `stroke.opacity` for the outline, or `opacity` for the whole figure, each 1 by default.

```ts
h.rect.geometry({ x: 0, y: 0, width: 1920, height: 1080 }).style({ fill: `hsl(${frame * 4} 90% 60%)` })
```

A rect, an ellipse or a path without a `fill` leaves its inside clear, and without a `stroke` its outline: a stamp's frame is a rect with only a stroke. With neither, it draws nothing. A fill is a color or a gradient. A path fills `nonzero` by default; `fillRule: "evenodd"` makes a nested contour a hole whichever way it runs.

A gradient is `Scene.Gradient.Linear({ from, to, stops })` or `Scene.Gradient.Radial({ center, radius, radiusY, stops })`, or the same fields written with their tag, `{ _tag: "Linear", ... }`. It's in the coordinates the painted node's own `x` and `y` are in, not its box: a rect at y 600 that fades from its top starts `from` at y 600. A radial gradient with `radiusY` is elliptical, which makes a vignette on a wide frame:

```ts
fill: Scene.Gradient.Radial({ center: { x: 960, y: 540 }, radius: 1200, radiusY: 675, stops: [
  { offset: 0.45, color: "#0D0A14", opacity: 0 },
  { offset: 1, color: "#0D0A14", opacity: 0.4 },
] })
```

Stops are an array, so a loop can make them; a gradient needs one at least. A rainbow is seven:

```ts
stops: Array.from({ length: 7 }, (_, index) => ({ offset: index / 6, color: `hsl(${index * 60 + frame} 100% 55%)` }))
```

A stroke has a `color` and a `width`. Its `cap` is `butt` (the default), `round` or `square`, and its `join` is `miter` (the default), `round` or `bevel`; a miter longer than `miterLimit` times the width, 4 by default, is beveled. A `dash` alternates dash and gap lengths along the outline. A single dash as long as the path, offset by what isn't drawn yet, draws a line on:

```ts
const length = 600
h.path.geometry({ d }).style({
  stroke: { color: "#DCFF47", width: 8, cap: "round", dash: [length, length], dashOffset: length * (1 - progress) },
})
```

## Transforms

`.translateBy` moves a group's children, and `.transform` scales, stretches, slants and turns them around an `origin`, the group's own (0, 0) unless you give one. A point is scaled first, then slanted by `skewX` and then `skewY`, then turned by `rotation`, all in degrees, and the `translate` goes last:

```ts
// Squash and stretch, from the bottom of a ball 120 across.
h.group.transform({ scaleX: 1.2, scaleY: 0.8, origin: { x: 60, y: 120 } }).children(ball)
// Text leaning forward, as italic type does.
h.group.transform({ skewX: -12 }).children(title)
```

| Field | Does |
|---|---|
| `scale` | Both axes at once: 0 collapses the group, a negative factor mirrors it |
| `scaleX`, `scaleY` | Each axis on its own, times `scale` |
| `skewX` | Slants what's upright: a positive angle pushes what is lower to the right |
| `skewY` | Slants what's level: a positive angle pushes what is further right down |
| `rotation` | Turns the group, clockwise in degrees |
| `origin` | The point all of the above happen around |

Slants are clamped short of 90°, where they'd stretch the group out of sight. For another order, nest groups: an isometric floor is a grid turned 45° inside a group squashed to half its height.

```ts
h.group.translateBy({ x: 960, y: 540 }).transform({ scaleY: 0.5 }).children(
  h.group.transform({ rotation: 45 }).children(...squares),
)
```

A map worked out elsewhere, such as a projection, goes in as a matrix, as SVG writes one: `{ matrix: [a, b, c, d, e, f] }` takes the point (x, y) to (a x + c y + e, b x + d y + f). A transform is either the fields above or a matrix, not both. Stacks lay children out by the boxes their transforms give them, and a layer's pixels stretch and slant with the transforms on it.

## Effects

Effects apply to a whole group, after its children are drawn, in the group's own coordinates:

```ts
h.group.blur(6).children(glow)
h.group.shadow({ x: 0, y: 12, blur: 16, color: "#000000", opacity: 0.5 }).children(card)
h.group.blend("screen").children(light)
```

| Method | Does |
|---|---|
| `.blur(px)` | A Gaussian blur over the group |
| `.shadow({ x, y, blur, color, opacity })` | A drop shadow of everything the group draws |
| `.blend(mode)` | How the group mixes with what's under it: `multiply`, `screen`, `overlay`, `darken`, `lighten`, `color-dodge`, `color-burn`, `hard-light`, `soft-light`, `difference`, `exclusion`, and `hue`, `saturation`, `color`, `luminosity`, which take one quality from the group: a gray rect with `saturation` turns the picture under it black and white |
| `.clip({ x, y, width, height, radius })` | Draws only inside a rectangle |
| `.clip({ d })` | Draws only inside a path |
| `.saturate(s)` | Less or more color, as CSS's filter does: `saturate(0)` is black and white, `saturate(0.5)` half drained, `saturate(2)` twice as vivid |
| `.brightness(b)`, `.contrast(c)` | Darker or brighter, flatter or harsher: 1 leaves the group as it is |
| `.hueRotate(degrees)` | Turns every hue around the color wheel |

A blur and a shadow work on the frame's pixels, so they keep their size under a group's zoom and stay round under its turn; under a skew, or a turn of a group scaled more one way than the other, a blur stays round where SVG would stretch it. resvg moves a shadow by whole pixels.

A mask is softer than a clip: a group shows its children only where its `h.mask` draws, through the mask's alpha. A gradient from opaque to transparent fades a picture out:

```ts
h.group.children(
  h.mask(h.rect.geometry({ x: 0, y: 0, width: 600, height: 400 })
    .style({
      fill: Scene.Gradient.Linear({ from: { x: 0, y: 0 }, to: { x: 600, y: 0 },
      stops: [{ offset: 0, color: "#FFFFFF" }, { offset: 1, color: "#FFFFFF", opacity: 0 }] }),
    })),
  h.image.source(Orbit).geometry({ x: 0, y: 0, width: 600, height: 400 }).style({ fit: "cover" }),
)
```

## Layers

Everything else in a frame is drawn once, as shapes, at the frame's resolution. A layer is a group drawn to pixels of its own first, as a precomposition is, and then shown in the frame like an image. `.resolution` says how many: a third of the frame's pixels across draws the layer with a ninth of them, and `.pixelated()` scales them back up as hard-edged squares instead of blending them:

```ts
h.layer.resolution(1 / 3).pixelated().children(board, pieces)
h.label.geometry({ x: 720, y: 1000 }).style({ fontSize: 48, fill: ink, anchor: "middle" }).children("Okay. Pawn to e3.")
```

The board and the pieces come out as big square pixels, and the caption beside the layer stays sharp.

The squares are in the layer's own coordinates and start at its origin, so the transforms on the layer, or on a group around it, move, scale and turn them like an image. Scaled up twice, a layer at a quarter has squares 8 pixels across. The transforms inside the layer move what is drawn on the squares: a ball moved inside a pixelated layer rolls over a grid that stays put. That's why a preview at half size looks like the render, only smaller.

Everything else about the group applies to the layer's pixels, after they're drawn: `.opacity`, `.blend` and the color adjustments, and `.clip`, a mask, `.blur` and `.shadow`, which stay sharp, or soft, at the frame's resolution. A pixelated layer clipped to a rounded rectangle has squares inside and a smooth corner around them.

A resolution is a share of the frame's pixels, wherever the layer is: a layer at a quarter inside one at a half is drawn at a quarter, and a layer at a half inside one at a quarter has only the quarter's pixels to be drawn on. A layer is never drawn more finely than the frame shows it, and `resolution` can animate: from 1/40 to 1, the picture comes into focus out of a mosaic.

### Filters

`.filters` works on a layer's pixels once they're drawn, in order. A dither draws the layer with only the colors of its palette, a ramp from the color its darkest pixels take to the one its lightest take, and turns every shade in between into a pattern of the two colors around it:

```ts
const ink = "#2A1A17"
const paper = "#E9DEC8"
h.layer.resolution(1 / 3).pixelated().filters(Scene.Filter.Dither({ palette: [ink, paper] })).children(scene)
// A Game Boy: four greens, 160 pixels across a 1920-wide frame.
h.layer.resolution(1 / 12).pixelated().filters(Scene.Filter.Dither({ palette: ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"] }))
```

| Filter | Does |
|---|---|
| `Scene.Filter.Dither({ palette, pattern, bias })` | Only the palette's colors, two or more, as an array. `pattern` is an ordered grid of thresholds `bayer2`, `bayer4` (the default) or `bayer8` pixels across, which holds still from frame to frame, or `none` for the nearest color. `bias`, from -1 to 1, pushes every pixel toward the palette's first color or its last: animated, it fades the picture through the pattern. Half-transparent pixels become opaque or clear |
| `Scene.Filter.Grain({ amount, seed })` | Noise over the colors, from 0 to 1, the same for the same `seed`: pass the frame number for grain that moves |

The pattern is on the layer's own grid, so it moves with the layer and holds still under what moves inside it. A filter sees the layer's pixels as they're drawn, so a color adjustment inside the layer, such as `h.group.brightness(1.3).contrast(1.3)` around the scene, decides which shades the dither gets.

## Images and video

An image is a value, made once with its name and its file, declared in the assets and drawn by its value, so a misspelled name doesn't compile. A name is one file: another file under a declared name fails to load, and a file the assets don't declare fails at the frame that draws it, with `MissingAsset`. `fit` says how a picture fills its box: whole and centered (`contain`, the default), cropped to cover it (`cover`), or stretched (`fill`). `sampling: "pixelated"` scales a picture's pixels as hard-edged squares, for pixel art, where the default, `smooth`, blends them.

```ts
const Orbit = Assets.image("Orbit", new URL("./orbit.jpg", import.meta.url))
const Demo = Assets.video("Demo", new URL("./demo.mp4", import.meta.url))

assets: {
  images: [Orbit],
  videos: [Demo],
}
```

What loading read of a file, an image's size and a video's size as it's drawn and its length, a film's timeline reads with `Assets.info`, to lay out what draws it: `const { width, height } = yield* Assets.info(Orbit)`.

An SVG file (`.svg` or `.svgz`), a logo, an icon or an illustration, is an image like any other, `Assets.image("Logo", new URL("./logo.svg", import.meta.url))`, drawn as vectors, sharp at any size and zoom: resvg and Skia draw it alike, within a few levels of each other at a 20× zoom. Its size from `Assets.info` is its root's `width` and `height`, or its `viewBox`'s, in its own units, not pixels: a 24 by 24 icon is drawn as big as the box you give it, so size it by the box, or by `info`'s ratio. `fit` places it in the box as a picture; `sampling` doesn't apply, as it has no pixels. corte reads it with resvg's parser, which applies its CSS and turns its text into paths with the film's own fonts, never the machine's: a family its text names is the font of that name in `assets.fonts` (`GoogleFonts.Arimo({ name: "Arial" })` sets an SVG's Arial in Arimo, which has its metrics), or the one whose file's face it is, and otherwise the default font, which `corte check` warns of (`svg_font_missing`). It draws it static: its scripts and animations don't run. A picture it embeds as data is drawn. What a film can't draw fails the load with `UnsupportedSvgError`, whose `kind` says why and whose message says what to change: a picture it links to (`linked`), which a film doesn't fetch, a `<foreignObject>` (`unsupported`), or a picture resvg can't decode (`unreadable`).

A video is drawn a frame at a time: `time` is seconds into it, so `frame / fps` plays it from the start, at any speed you like. Past its end, the last frame holds.

```ts
h.video.source(Demo).time(frame / 30).geometry({ x: 0, y: 0, width: 1920, height: 1080 }).style({ fit: "cover" })
```

corte decodes a video with FFmpeg a window of two seconds at a time, around the frame drawn, and keeps a few windows: a frame near the end of an hour-long recording decodes only the seconds around it, and the same frame comes out whatever was drawn before it. Frames are at the composition's frame rate, each the one the video shows then, a variable frame rate included. Anything FFmpeg reads plays. A clip with an alpha channel keeps it, as PNG frames: ProRes 4444, PNG or QuickTime Animation in a `.mov`, and VP9 with alpha in a `.webm` (read with libvpx, which FFmpeg needs to have). Other clips' frames are high-quality JPEGs.

### Footage: a clip's picture and its sound together

In a film, a clip of a recording, its picture and its sound, is one placement in the timeline: `Footage.play(Demo, { from, to, rate, gain })` plays it from now and returns where it's placed, a `Footage.Clip`. The shot gives it to its view as a prop, and the view draws it with `h.video.clip(clip, h.reads.time)`, which picks the video and its time from the same value the sound follows. Neither writes the trim or the speed twice, so changing a trim, or putting a shot before it, moves both. After `.clip(...)`, a `.time(...)` or a `.source(...)` doesn't compile: a frame of a video the view times itself is `h.video.source(Demo).time(seconds)`, without its sound.

```ts
const Demo = Assets.video("Demo", new URL("./demo.mp4", import.meta.url))

const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip, title: Schema.String }),
  reads: { time: Video.Time },
  view: (h, { clip, title }) =>
    h.group(
      h.video.clip(clip, h.reads.time).geometry({ x: 0, y: 0, width: 1920, height: 1080 }),
      h.label.geometry({ x: 80, y: 980 }).style({ fontSize: 64 }).children(title),
    ),
})

const timeline = Effect.gen(function* () {
  yield* Film.shot(Screen, Effect.gen(function* () {
    const clip = yield* Footage.play(Demo, { from: "2 seconds", to: "5 seconds" })
    yield* Film.until(clip.end)                 // the shot lasts as long as the clip
    return { clip, title: "Sign in" }
  }))
  yield* Film.shot(Screen, Effect.gen(function* () {
    // Two seconds of the film, four of the video.
    const clip = yield* Footage.play(Demo, { from: "12 seconds", length: "2 seconds", rate: 2 })
    yield* Film.until(clip.end)
    return { clip, title: "Export" }
  }), { key: "export" })
})
```

- `from` and `to` are the recording's in and out points; `length` is how long the clip plays in the film, in place of `to`. Without them, the whole recording plays. Each is a `Footage.Span`, in words or a `Duration`, `"2.5 seconds"`: a bare number doesn't compile, since Effect reads it as milliseconds where a recording's time reads as seconds.
- `clip.at("15.2 seconds")` is the film's moment the recording's 15.2 s is placed at, shown or not. `yield* Film.until(clip.at("15.2 seconds"))` waits for it, to time a callout to what happens in the recording; a changed trim or rate keeps the callout on it.
- `rate`, from 0.1 to 10, plays it faster or slower. Its sound goes as fast and its pitch follows, an octave up at 2, as a tape played fast: that keeps every sound on the frame it's seen in. Mute it with `gain: 0` when that's not wanted.
- `gain`, `role` and `filters` are its sound's, as `Sound.play` takes them. A recording without sound plays silent; `Assets.info(Demo)` says whether it has any, `sound`.
- It plays until its end or until the Scope it started in closes: a shot that ends before the clip cuts its sound there too. `stop` cuts it sooner and ends `ended`; its `start` and `end` stay where it was placed, so hold the shot with `yield* clip.ended` when it may be stopped, and the picture ends with the sound. `corte check` warns of a picture played on after its sound was stopped, `footage_silent`, and of a clip heard that no frame draws, `footage_unseen`.
- A frame shows what happens in it: the frame the clip starts in shows its in point, and a whole frame of the recording is seen on the frame its sound is heard in, at any of the film's frame rates, 29.97 fps footage in a 30 fps film included. Before its start and past its end, its first and last frames hold, as over a transition.
- Its sound is decoded once the film is laid out, only for recordings a clip plays heard: drawn silent, a long recording's sound is never decoded. A range past the recording, a rate out of range or a recording the film doesn't declare fails the film with `Film.InvalidValueError`, saying what to change.

A recording's sound alone is a sound file like any other, for a film's timeline to play: `Assets.sound("Crowd", crowdUrl)`. A clip's sound goes by its recording's name, so a sound of the film named as a recording a clip plays fails the film with `Film.DuplicateNameError`.

## The scene IR

`corte inspect` prints a frame as the renderers see it: groups, shapes, text and images with absolute positions, all checked by a Schema. Each node is its tag and its fields side by side, geometry and style together: `{ _tag: "Rect", x, y, width, height, fill }`. You can build frames without Effect UI, with `Scene.Frame({ width, height, root })`, `Scene.Group({ children })`, `Scene.Rect`, `Scene.Text` (in lines) and `Scene.TextPath` (along a curve) and the rest, which fill in the tag and check nothing; a composition checks them the same way. Text built so needs its `fontSize` and its `fill`. Code that reads a frame tells nodes apart by their `_tag`, or with `Scene.Node.match`.

```ts
Scene.Frame({
  width: 1920,
  height: 1080,
  root: Scene.Group({
    children: [
      Scene.Rect({ x: 0, y: 0, width: 1920, height: 1080, fill: "#101018" }),
      Scene.Text({ x: 960, y: 560, fontSize: 96, fill: "#FFFFFF", anchor: "middle", text: "Hola" }),
    ],
  }),
})
```
