---
title: Drawing
summary: Shapes, fills, strokes, effects, images, video clips, and the scene IR under them.
order: 3
---

A frame is a tree of a few primitives. You build it with the Effect UI vocabulary on `h`, and corte compiles it to the scene IR that the renderers draw.

## The vocabulary

| Element | Draws |
|---|---|
| `h.group` | Children, moved with `.translateBy`, scaled and rotated with `.transform`, faded with `.opacity`, cut with `.clip`, and with `.blur`, `.shadow` and `.blend` |
| `h.stack` | Children laid out one after another, without measuring: see Text and layout |
| `h.mask` | Inside a group: shows the group's other children only where it draws |
| `h.rect` | A rectangle, with rounded corners, a fill and an optional stroke |
| `h.ellipse` | An ellipse or a circle |
| `h.path` | SVG path data, filled or stroked |
| `h.label` | Text, with `h.span` for styled stretches |
| `h.image` | A PNG, JPEG, WebP or GIF declared in the composition's assets |
| `h.video` | A frame of a video clip declared in the assets |

```ts
h.group.opacity(0.8).clip({ x: 0, y: 0, width: 640, height: 360, radius: 16 }).children(
  h.rect.paint({
    x: 0, y: 0, width: 640, height: 360,
    fill: { kind: "linear", from: { x: 0, y: 0 }, to: { x: 640, y: 0 }, stops: [
      { offset: 0, color: "#5B3DD5" }, { offset: 1, color: "#FF6443" },
    ] },
    stroke: { color: "#FFFAED", width: 2 },
  }),
  h.path.paint({ d: "M 40 300 C 200 200 440 400 600 300", stroke: { color: "#FFFAED", width: 4, cap: "round" } }),
)
```

What's optional has a default: a rect without `radius` is square, text without `opacity` is opaque. Values animation pushes past their range are clamped, not rejected: a scale of 0 or below it (which mirrors), an opacity of 1.04, a width of -0.0001.

## Fills and strokes

A fill is a color or a gradient. Gradients are in the painted node's own coordinates. A radial gradient with `radiusY` is elliptical, which makes a vignette on a wide frame:

```ts
fill: { kind: "radial", center: { x: 960, y: 540 }, radius: 1200, radiusY: 675, stops: [
  { offset: 0.45, color: "#0D0A14", opacity: 0 },
  { offset: 1, color: "#0D0A14", opacity: 0.4 },
] }
```

A stroke has a color, a width, and optionally its `cap`, `join` and a `dash` pattern. A single dash as long as the path, offset by what isn't drawn yet, draws a line on:

```ts
const length = 600
h.path.paint({ d, stroke: { color: "#DCFF47", width: 8, cap: "round", dash: [length, length], dashOffset: length * (1 - progress) } })
```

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
| `.grayscale(amount)`, `.saturate(s)` | Less or more color, as CSS filters do: `grayscale()` is black and white, `saturate(2)` twice as vivid |
| `.brightness(b)`, `.contrast(c)` | Darker or brighter, flatter or harsher: 1 leaves the group as it is |
| `.hueRotate(degrees)` | Turns every hue around the color wheel |

A mask is softer than a clip: a group shows its children only where its `h.mask` draws, through the mask's alpha. A gradient from opaque to transparent fades a picture out:

```ts
h.group.children(
  h.mask(h.rect.paint({ x: 0, y: 0, width: 600, height: 400, fill: { kind: "linear", from: { x: 0, y: 0 }, to: { x: 600, y: 0 },
    stops: [{ offset: 0, color: "#FFFFFF" }, { offset: 1, color: "#FFFFFF", opacity: 0 }] } })),
  h.image.paint({ asset: Scene.AssetId.make("orbit"), x: 0, y: 0, width: 600, height: 400, fit: "cover" }),
)
```

## Images and video

Images are declared in the assets by id, and drawn by it. `fit` says how a picture fills its box: whole and centered (`contain`, the default), cropped to cover it (`cover`), or stretched (`fill`).

```ts
assets: {
  fonts: { Inter: new URL("./Inter-SemiBold.otf", import.meta.url) },
  images: { orbit: new URL("./orbit.jpg", import.meta.url) },
  videos: { crowd: new URL("./crowd.mp4", import.meta.url) },
}
```

A video clip is drawn a frame at a time: `time` is seconds into the clip, so `frame / fps` plays it from the start, at any speed you like. Past its end, the last frame holds.

```ts
h.video.paint({ asset: Scene.AssetId.make("crowd"), x: 0, y: 0, width: 1920, height: 1080, time: frame / 30, fit: "cover" })
```

corte decodes each clip with FFmpeg the first time a frame of it is drawn. Its sound is an audio clip like any other: `{ source: { kind: "file", path: crowdUrl } }`.

## The scene IR

`corte inspect` prints a frame as the renderers see it: groups, shapes, text and images with absolute positions, all checked by a Schema. You can build frames from `Scene.group`, `Scene.rect`, `Scene.text` and friends without Effect UI; a composition checks them the same way.
