---
title: Shapes, fills and strokes
summary: Draw rectangles, ellipses and paths, paint them with colors, gradients and patterns, and move, scale and turn them.
order: 1
---

The elements on `h` and the paint they take: what you reach for to draw a card, a line or a background.

## Elements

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

| Element | Draws |
|---|---|
| `h.group` | Its children, over each other or in a row, a column or a grid, moved, faded, clipped or blurred together, its box painted behind them |
| `h.layer` | A group drawn to its own pixels first, at a lower resolution if you like |
| `h.mask` | Inside a group: shows the group's other children only where the mask draws |
| `h.rect` | A rectangle, with rounded corners if it has a `radius` |
| `h.ellipse` | An ellipse, or a circle when both radii are equal |
| `h.path` | A path from SVG path data or drawing commands |
| `h.label` | Text, with `h.span` for parts in their own style |
| `h.image` | A PNG, JPEG, WebP, GIF or SVG |
| `h.video` | A frame of a video file |
| `h.pixels` | Pixels drawn by code, a shader or a 3D world |

`.geometry(...)` places and sizes a node, `.style(...)` says how it looks, and `.source(...)` gives a path, an image or a video its content. Groups lay out as [Rows, columns and grids](/docs/text/layout) explains. A rectangle or ellipse without an `aspect` fills every axis you leave unsized. A group's `fill` paints the box layout gives it, so the root group's `fill` is the frame's ground. An empty group inside another can get no area at all.

Calling `.style()` twice merges the two, and a key set to `undefined` is removed: `.style({ stroke: selected ? ring : undefined })`.

`Video.tags` has the same builders as `h`, for a drawing made once outside any view. Styling it in one view leaves it unchanged in the others:

```ts
import { Video } from "corte-video"

const badge = Video.tags.rect.geometry({ width: 80, height: 24 }).style({ radius: 12 })

export const Live = Video.view({ name: "Live", view: () => badge.style({ fill: "#E74C3C" }) })
export const Standby = Video.view({ name: "Standby", view: () => badge.style({ fill: "#F1C40F" }) })
```

Use `h` when the drawing needs props, shared reads, slots or instance IDs.

Text without a style is 16 pixels and black, as in CSS. Geometry must be finite. A value an animation pushes slightly out of range, such as an opacity of 1.04, is clamped rather than rejected.

## Colors

Write colors as in CSS: `tomato`, `#F0D`, `rgb(255 0 220 / 50%)`, `hsl(308 100% 50%)`, `oklch(70% 0.15 200)` or `#FF000080`. A color outside sRGB is mapped into it as a browser does, keeping lightness and hue.

A color's alpha multiplies with `fillOpacity`, `stroke.opacity` and a stop's or shadow's opacity. To fade a fill and stroke without their overlap showing, animate the node's `opacity` instead. A shape without `fill` is clear inside, and without `stroke` has no outline.

## Gradients

A fill or a stroke takes a paint: a color, a [repeating drawing](#repeating-drawings) or a gradient.

- `Scene.Paint.Linear({ from, to, stops })`
- `Scene.Paint.Radial({ center, radius, radiusY, stops })`
- `Scene.Paint.Conic({ center, angle, stops })` sweeps clockwise from the right. `angle` turns the start, in degrees.

A gradient lives in the node's own box: (0, 0) is its top-left corner, and coordinates are pixels or shares (`"50%"`), so it fits the card at any size. A `radiusY` makes a radial gradient elliptical, a good vignette:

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

Between stops, a gradient mixes in OKLab with premultiplied alpha, as CSS does: red to blue passes an even violet, and a fade to `transparent` adds no dark. `interpolation` mixes another way, in CSS's words. `"oklch"` keeps colors vivid, and `"oklch longer hue"` turns through the rainbow. `"srgb"` mixes as design tools and browsers mix hex colors, to match a gradient made elsewhere. `"srgb-linear"` mixes as light adds up.

`Filters.GradientMap` takes the same `interpolation`. `Scene.colorInterpolator` gives the same mix as a function, so a color worked out from the time matches the gradient:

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

## Strokes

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

A stroke takes a `paint` and a `width`.

- `width` is a number, or a track of `[share of the length, pixels]` that swells and thins the pen, eased as an animation track is. Past its ends the pen holds its first and last widths.
- `paintSpace: "stroke"` lays the paint along the pen: x follows the path and y crosses it, left to right in the direction of travel. A horizontal gradient then follows every bend. The default, `"box"`, shares the fill's coordinates.
- `range` shows part of the stroke, as shares of the total length. Animate `to` to draw the line on. Width, paint and dashes hold still as it changes, so the ink doesn't slide.
- `cap` is `butt`, `round` or `square`, `join` is `miter`, `round` or `bevel`, and `dash` alternates pen and gap lengths, shifted by `dashOffset`.

To cut or mask with the ink itself, `Path.outline` gives the area a stroke covers: see [Cut and offset filled shapes](/docs/drawing/paths#cut-and-offset-filled-shapes).

## Repeating drawings

`h.pattern` is a paint that repeats a drawing. Give it a tile size in whole pixels. Its children draw in the tile as anywhere else, and read its size through `Video.Size`.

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

`repeat` scales each copy in the paint's coordinates, here across the whole pen. `transform` moves or turns the repeating plane.

## Transforms

`translate: { x, y }` moves a node from where layout put it. `transform` scales, slants and turns it around its `origin`. Neither moves its siblings, as in CSS.

| `transform` field | Does |
|---|---|
| `scale` | Both axes at once. A negative factor mirrors |
| `scaleX`, `scaleY` | One axis, multiplied by `scale` |
| `skewX`, `skewY` | Slants, as italic type leans |
| `rotation` | Turns clockwise, in degrees |
| `origin` | `"center"` (the default), `{ x: "center", y: "end" }` for a bar that grows from its foot, or pixels or shares |
| `matrix` | An SVG matrix `[a, b, c, d, e, f]`, in place of the fields above |

For another order of operations, nest groups. An isometric floor is a grid turned 45° in a group squashed to half its height:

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

## Limits

A negative stroke width draws as zero, and a reversed or empty `range` draws nothing. In `"stroke"` paint space, y spans the widest pen and scales with the local width. Where a path crosses itself, the later pass gives the color.
