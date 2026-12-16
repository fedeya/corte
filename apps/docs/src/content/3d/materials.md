---
title: Materials
summary: Make a thing matte, shiny, metal, glass or glowing, paint it with a picture or a live drawing, and give it fine relief with a normal map.
order: 3
---

A material says how a thing's surface answers the light: chrome, car paint, velvet, a glass lens, a neon sign, a TV that shows your own drawing.

## What a thing is made of

```ts
import { Space } from "corte-video"

const h = Space.tags
export const samples = h.group(
  h.sphere.position([-3, 1, 0]).material({ color: "#E6E9EE", roughness: 0.15, metalness: 1 }),
  h.box.position([-1, 0.5, 0]).material({ color: "#E8574A", roughness: 0.45 }),
  h.sphere.position([1, 1, 0]).material({ color: "#BFE6FF", roughness: 0.05, transmission: 1, thickness: 0.4 }),
  h.box.position([3, 0.5, 0]).material({ color: "#4AF2FF", emission: 4 }),
  h.sphere.position([5, 1, 0]).material({ toon: 3 }),
  h.sphere.position([7, 1, 0]).material({ color: "#B0102A", roughness: 0.5, metalness: 0.8, coat: {} }),
)
```

Left to right: chrome, red plastic, glass, a glowing block, a cartoon ball and car paint under a clear coat.

Without a material, a thing is matte, like clay, unless it's a model whose file says otherwise (see [Models from files](/docs/3d/models)). Give it `roughness`, `metalness`, `ior`, `transmission`, `anisotropy` or `iridescence` and it shines, reflecting the sky and the lights. Each `.material(...)` call goes over the ones before, field by field. A field given `undefined` takes back what came before.

| Field | Says |
|---|---|
| `roughness` | 0 is a mirror, 1 chalk. 0.5 by default once it shines |
| `metalness` | 0 to 1. Metal reflects in its own color |
| `emission` | Glows in its own color. Above 1 it blooms when the world has `bloom` |
| `opacity` | Coverage, 0 to 1, reflections included. 1 by default |
| `transmission`, `ior`, `thickness`, `dispersion` | Glass (see [Glass](#glass)) |
| `coat`, `anisotropy`, `iridescence`, `sheen` | Layers over the surface (see [Layers over a surface](#layers-over-a-surface)) |
| `matte` | Matte as clay whatever else says it shines. Takes a model's part back to clay |
| `toon` | Light in this many hard bands. Pair it with the world's `outline` |
| `unlit` | Shows its color and texture exactly, ignoring every light: a screen, a sign, a sprite |
| `doubleSided` | Draws both sides, for a leaf or a flag seen from behind. Planes, open sweeps and OBJ files have both by default, a glTF part what its file says |
| `normalScale` | How strongly a normal map tilts the light (see [Normal maps](#normal-maps)) |

`corte docs Space.Material` prints starting points for chrome, frosted glass, brushed steel, velvet, a prism and more.

## Layers over a surface

Four layers change how a surface answers the light without changing what's underneath. Each is an object: giving it turns it on at full strength, and `strength: 0` turns it off.

```ts
import { Space } from "corte-video"

const h = Space.tags
export const samples = h.group(
  // A pot lid spun on a lathe: a quarter turn stretches the highlights across the grooves.
  h.cylinder.scale([1.2, 0.05, 1.2]).material({
    color: "#C9CDD2", metalness: 1, roughness: 0.25, anisotropy: { strength: 0.8, rotation: 90 },
  }),
  // A soap bubble: clear, its reflections colored by a film 380 nanometres thick.
  h.sphere.position([2, 0.5, 0]).material({
    color: "#FFFFFF", transmission: 1, roughness: 0, iridescence: { thickness: 380, ior: 1.33 },
  }),
  // Velvet: matte, with a rose sheen at its edges.
  h.box.position([4, 0.5, 0]).material({
    color: "#4A0A1E", matte: true, sheen: { color: "#FFB0C8", roughness: 0.6 },
  }),
  // Varnished wood: a rough base under a smooth coat.
  h.box.position([6, 0.5, 0]).material({ color: "#7A4A22", roughness: 0.9, coat: { roughness: 0.15 } }),
)
```

| Layer | Looks like | Fields and defaults |
|---|---|---|
| `coat` | Lacquer or varnish: a sharp glint over whatever is under it | `roughness` 0.03, `strength` 1 |
| `anisotropy` | Brushed metal: highlights drawn out along the surface | `strength` 1, `rotation` 0 degrees |
| `iridescence` | Soap or oil: reflections that change color with the angle | `thickness` 400 nanometres, `ior` 1.3, `strength` 1 |
| `sheen` | Velvet or felt: a soft glow at the edges | `color` white, `roughness` 0.5, `strength` 1 |

**Anisotropy** stretches highlights along the way the texture's `u` grows, turned by `rotation` counterclockwise. On Space's shapes, `u` runs round a sphere, a cylinder and a lathe, along x on a plane, and left to right on each face of a box. So a can brushed round its side takes `rotation: 90`. On a flat cylinder, `0` gives a watch's sunburst dial and `90` a record's rings. A mesh without texture coordinates keeps round highlights.

**Iridescence** is brightest between 200 and 600 nanometres and paler when thicker. The further its `ior` is from the surface's, the stronger the colors. It shows most on a dark base or a metal, faintly on white, and not at all on a matte surface.

**Sheen** grows toward the edges and toward light from behind, and spreads further the rougher it is. It stays on a matte surface, as on cloth.

A model's part can vary each layer pixel by pixel. A layer costs nothing where it isn't used.

## Glass

Use `transmission` for glass, not a low `opacity`: glass keeps its reflections while light passes through. Fade it with `opacity` when it leaves the shot.

```ts
import { Space } from "corte-video"

export const lens = (fade: number, frost: number) => Space.tags.sphere
  .material({ color: "#E1F9FF", transmission: 1, ior: 1.5, thickness: 0.4 })
  .material({ opacity: fade, roughness: frost })
```

| Field | Says |
|---|---|
| `transmission` | How much light passes through, 0 to 1. 0 by default |
| `ior` | Index of refraction, at least 1. It changes reflections on opaque things too. 1.5 by default, and 1 lets the view through straight |
| `thickness` | How far the light travels inside, in the mesh's own units. 0, a thin sheet that reflects and blurs without bending, by default |
| `dispersion` | Colored fringes, as a prism's: crown glass is about 0.33, diamond 0.36. Needs `thickness`. 0 by default |

The base color tints the view through it: use white for clear glass. `roughness` frosts it.

Glass bends the camera's own picture of the world, so it shows the sky and every surface behind it. To bend a title or footage, put it on an `unlit` plane inside the world: a video layer under `h.space` isn't in that picture. Glass bends the view once and casts no caustics. Where the bent view would land outside the frame or on a nearer solid, it shows what's straight behind.

Matte and unlit surfaces let no light through, and a fully metal one reflects instead. Glass casts a shadow only with `.shadow(true)`.

A glTF model's transmission, `ior` and thickness are read with their textures, so a window's panes let light through and its frame doesn't. Volume attenuation isn't drawn. A value you set overrides the model's; `.materials({ Visor: { transmission: undefined } })` gives it back.

## Pictures on a surface

Give a material a `texture`: pixels made in code, an image file named with `Assets.image`, or a drawing sized with `Video.texture`.

```ts
import { Assets, Space, Video } from "corte-video"

const tiles = Assets.image("Tiles", new URL("./tiles.png", import.meta.url))

export const Living = Video.view({
  name: "Living",
  reads: { time: Video.Time },
  view: (h) => {
    const program = Video.texture({ width: 960, height: 540 }, [
      h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#151020" }),
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 120, fill: "#DCFF47" })
        .children(`frame ${Video.frame(h.reads.time)}`),
    ])
    return h
      .space(
        Space.tags.world
          .camera({ position: [0, 1.6, 5], target: [0, 1, 0], projection: { kind: "perspective", fov: 40 } })
          .environment({ light: { direction: [0.4, 1, 0.6], ambient: 0.13 } })
          .children(
            Space.tags.plane.geometry({ width: 20, height: 20, repeat: [10, 10] }).rotation([-90, 0, 0])
              .material({ texture: { source: tiles, sampling: "pixelated" } }),
            Space.tags.plane.geometry({ width: 3.2, height: 1.8 }).position([0, 1.2, 0])
              .material({ texture: program, unlit: true }),
          ),
      )
      .geometry({ width: "fill", height: "fill" })
  },
})
```

- On a white surface the picture shows its own colors. A `color` tints it.
- Clear parts are holes, so a sprite on a card casts its own shape as a shadow.
- PNG, JPEG, WebP and GIF files paint a surface. Draw an SVG with `h.image` inside a drawing.
- `sampling: "pixelated"` keeps pixel art's pixels square.
- A drawing is drawn at its `Video.texture` size every frame. One drawing can paint several surfaces and is drawn once.

A helper that takes a picture can type it as `Space.Paint["texture"]`, but then a still image asks for the frame's clock and fonts. Write the helper generic, `<const P extends Space.Paint<unknown>["texture"]>(picture: P)`, to keep only what each picture reads.

## Screens a caller fills

A 3D component can leave what its screens show to whoever uses it, through a slot. Paint with the slot sized by `Video.texture`. To show it on a screen inside another component, paint the screen once and pass it down through a slot that component places.

```ts
import { Space, Video } from "corte-video"
import { Schema } from "effect"

const Monitor = Space.view({
  name: "Monitor",
  props: Schema.Struct({ x: Schema.Finite }),
  slots: ["screen"],
  view: (h) =>
    h.group
      .position([h.props.x, 1, 0])
      .children(h.box.geometry({ width: 1.8, height: 1.1, depth: 0.1 }).material({ color: "#222222" }), h.slots.screen),
})

const Control = Space.view({
  name: "Control",
  slots: ["program"],
  view: (h) => {
    const program = Video.texture({ width: 640, height: 360 }, h.slots.program)
    const screen = h.plane
      .geometry({ width: 1.6, height: 0.9 })
      .position([0, 0, 0.06])
      .material({ texture: program, unlit: true })
    return h.world
      .camera({ position: [0, 1, 6], target: [0, 1, 0], projection: { kind: "perspective", fov: 40 } })
      .children(
        Monitor(h, { key: "left", props: { x: -1 }, slots: { screen } }),
        Monitor(h, { key: "right", props: { x: 1 }, slots: { screen } }),
      )
  },
})

export const Night = Video.view({
  name: "Night",
  view: (h) =>
    h.space(Control(h, { slots: { program: h.label.style({ fontSize: 96, fill: "#DCFF47" }).children("ON AIR") } })),
})
```

TypeScript checks each slot by how it's used: `Control` paints with `program`, so it takes a 2D drawing; `Monitor` places `screen` among its parts, so it takes meshes, lights and groups. The drawing is drawn once a frame, however many screens show it.

A slot is placed once: make one drawing of it and paint every surface with that drawing. The types can't see a slot nested in another element, as in `Video.texture(size, Video.tags.group(h.slots.program))`; the wrong content there fails when the frame is drawn. A monitor that only shows an image file can take it as a prop described by `Assets.ImageFile` instead.

## Normal maps

A normal map gives a surface relief its triangles don't have: the weave of a fabric, the grain of leather, scratches, letters pressed into a plate. Light moves over it as the thing or the light turns.

```ts
import { Assets, Space } from "corte-video"

const leather = Assets.image("Leather", new URL("./leather.jpg", import.meta.url))
const grain = Assets.image("LeatherGrain", new URL("./leather-normal.png", import.meta.url))

export const bag = Space.tags.box.geometry({ width: 1.2, height: 0.8, depth: 0.4, radius: 0.05 }).material({
  texture: leather, normalMap: grain, roughness: 0.6, normalScale: 1.5,
})
```

The outline and the shadows stay those of the triangles, so keep real shapes, a lid or a handle, in the mesh. The map uses the same texture coordinates and repeat as the color. `normalScale` is 1 as the map was made, 0 flat, 2 twice as deep, and below 0 turns ridges into grooves. A clear coat lies smooth over the relief, as varnish over wood grain.

Each pixel is a direction, as glTF, three.js and Blender keep them: red tilts toward the right of the picture, green toward its top, blue faces out. Flat is `#8080FF`.

:::Callout{tone="warning"}
A DirectX normal map has green pointing down, and shows its relief upside down along one direction without any error. Take the OpenGL map (`_NormalGL`) from libraries such as Poly Haven and ambientCG, or flip the green with FFmpeg's `-vf lutrgb=g=negval`.
:::

A normal map can also be a `Space.Texture` made in code, or a drawing sized with `Video.texture` for relief that moves, such as ripples or a flag's folds. One drawing can be both a surface's color and its normal map.

## Checking it

`corte frame Film.ts --at 0 --json` reports each visible surface's:

- `layers`: the coat, anisotropy, iridescence and sheen it resolved to, with the maps they read. Anisotropy shows `along: "none"` on a mesh without texture coordinates.
- `optics`: opacity, transmission and the rest. `effectiveDispersion` is 0 without transmission and thickness. Transmission reads `"per pixel"` when a metalness map or a shader varies it.
- `drawings`: each drawing's size, whether it paints color (`"as": "texture"`) or relief (`"as": "normalMap"`), and the surfaces it's `on`.

Glass is sorted by each surface's center, so glass meshes that cross can draw in the wrong order. Each glass surface costs a copy of the camera's picture, and rough glass with dispersion three times the work.
