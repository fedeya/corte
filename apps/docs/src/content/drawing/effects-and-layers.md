---
title: Effects and layers
summary: Fade, blur, shadow, blend, clip and mask a drawing, and run pixel filters such as dither, grain and chalk over a layer.
order: 5
---

Effects change how a finished drawing lands in the frame. Layers draw a group to its own pixels, to lower its resolution or filter it: pixel art, film grain, chalk.

## Effects

Effects go in a node's style and apply to all of it, a group's children included, after it's drawn.

| Style | Does |
|---|---|
| `opacity` | Fades it as one layer |
| `blur` | A Gaussian blur, in pixels |
| `shadow: { x, y, blur, color, opacity }` | A drop shadow of everything it draws |
| `blend` | CSS's blend modes with what's under it: `multiply`, `screen`, `overlay`, `difference`, `saturation` and the rest |
| `clip` | Draws only inside its box (`"box"`, with its radius), a rectangle (`{ x, y, width, height, radius }`) or a path (`{ d }`) |
| `color: { saturate, brightness, contrast, hueRotate }` | CSS's color filters. 1, or 0 degrees, changes nothing |
| `zIndex` | Draws it over its siblings with a lower one |

## Masks

`h.mask(...)` is a soft clip: inside a group, it shows the group's other children through its alpha. A gradient to clear fades a picture out:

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

A mask that draws nothing leaves its group visible. [Paths](/docs/drawing/paths) cuts masks from brush strokes and regions.

## Layers

`h.layer` is a group drawn to its own pixels, then placed in the frame like an image, so it can take a lower `resolution` and `filters`.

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

For **pixel art**, `resolution` is a share of the frame's pixels across: at `1 / 8`, 1920 × 1080 holds 240 × 135 squares. `antialias: false` gives shapes and text stepped edges on that grid, and `sampling: "pixelated"` keeps the squares hard when scaled up. Nested layers and 3D worlds smooth their own edges unless told otherwise. Colors stay as you chose them. For a fixed palette, `Filters.Dither` with `pattern: "none"` snaps each square to the nearest shade by brightness.

The pixel grid belongs to the layer: it moves with it and holds still as things move inside. `resolution` can animate, from 1/40 to 1, to bring a picture into focus out of a mosaic.

A full-resolution layer that's only moved lands on the frame's pixels as drawn, so a dither or grain stays sharp. Turned, scaled or at a lower `resolution`, it's resampled, smoothly unless `sampling` is `"pixelated"`.

## Filters

| Filter | Does |
|---|---|
| `Filters.Dither.with({ palette, pattern, bias })` | Mixes palette shades in a `bayer2`, `bayer4` or `bayer8` grid, or picks the nearest with `none`. `bias` leans toward the darkest or lightest |
| `Filters.Grain.with({ amount, size, seed })` | Film grain from 0 to 1, `size` pixels across: 2 for 35 mm at 1080p (the default), 1 for static, 3 for 16 mm |
| `Filters.Posterize.with({ levels })` | `levels` steps of each of red, green and blue: poster bands |
| `Filters.GradientMap.with({ colors })` | Colors each pixel by its lightness along opaque `colors`, darkest first: duotone, sepia, thermal |
| `Filters.Displace.with({ amount, size, detail, seed, offset })` | Moves pixels up to `amount` by a noise `size` units across, with 1 to 6 layers of `detail`. Animate `offset` for heat haze, or change `seed` a few times a second to make a line boil |
| `Filters.Holes.with({ amount, softness, size, detail, seed, offset })` | Clears `amount` of the layer in noise-shaped holes, hard at `softness` 0, soft at 1. Animate `amount` to 1 to crumble it away |

Filters run in order, each on the last one's result. Your own `Pixels.filter` goes in the same list: see [Filters of your own](/docs/pixels/filters).

## Looks

`Look`, in `corte-video/kit`, holds [recipes](https://github.com/fedeya/corte/blob/main/packages/kit/src/look.ts) of these filters: `Look.grain(h.reads.time)`, `Look.chalk()`, `Look.boil(h.reads.time)`, `Look.sepia()`, `Look.thermal()`. Each is a list, so it goes in `filters` alone or beside others, `[Look.chalk(), Look.sepia()]`. Copy one out to vary it.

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

## Grain and file size

H.264 compresses by matching blocks across frames, and grain that changes every frame breaks the match:

| Grain at 1080p, 30 fps, `amount: 0.08` | Bitrate | Reads as |
|---|---|---|
| 1 px, new seed every frame | about 120 Mbps, ~100 MB for 7 s | Live static |
| 2–3 px, new seed every 2–3 frames | about 38–60 Mbps | Live film |
| 2 px, fixed seed, `amount: 0.06` | under 2 Mbps | Paper texture |

`Look.grain(h.reads.time)` is the middle row: `size: 2`, 12 seeds a second. `Filters.Grain.with({ amount: 0.06, size: 2 })` is the last, and needs no time.
