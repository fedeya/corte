---
title: Light and sky
summary: Light a world with the sun, lamps, softboxes and a panorama of a real place, shape its shadows, show beams in fog and choose how bright light turns into color.
order: 5
---

Light gives a 3D shot most of its look. This guide covers the sky and the sun, lamps, panels that light like a softbox, shadows, beams in fog, light from a photographed place, and how light becomes the colors in the picture.

## Lamps and the sky

```ts
import { Space } from "corte-video"

const h = Space.tags
export const dusk = h.world
  .camera({ position: [0, 1, 6], projection: { kind: "perspective", fov: 40 } })
  .environment({
    sky: { kind: "gradient", zenith: "#3E6FD6", horizon: "#F7C99B", ground: "#5A4E58", sun: { size: 2.5, glow: 1.5 } },
    fog: { color: "#F2CDA8", near: 6, far: 40, height: { base: 0.2, falloff: 1.2 } },
    bloom: { strength: 0.9, threshold: 1, radius: 30 },
    rays: { strength: 0.5 },
  })
  .children(
    h.box,
    h.pointLight.position([2.6, 0.8, 1.2]).style({ color: "#FF4FA8", intensity: 2.5, range: 4, shadow: true }),
    h.spotLight.position([-3, 4, 2]).target({ world: [-1.6, 0, 0] })
      .style({ color: "#9FE8FF", intensity: 3, range: 9, angle: 35, shadow: true }),
  )
```

The world's `light` is the sun, and it shows in the sky where that light comes from. A point light shines every way, as a bulb. A spot shines in a cone `angle` degrees wide toward its target.

Lamps cast shadows only with `shadow: true`. A point light draws the things that cast shadows six times, a spot once, so shadowed bulbs cost more. `lamp.style({ shadow: true })` makes a new lamp with a shadow and leaves the original as it was, so you can set a lamp's color and range once and reuse it.

## Rectangle lights

A softbox, an LED panel, a window: `h.rectAreaLight` lights from a rectangle `width` by `height` in world units, its middle at `position`, its face toward its target.

```ts
import { Animation, Space, Video } from "corte-video"

export const Bottle = Space.view({
  name: "Bottle",
  reads: { time: Video.Time },
  view: (h) =>
    h.world
      .camera({ position: [0, 1.2, 4.5], target: [0, 0.8, 0], projection: { kind: "perspective", fov: 32 } })
      .environment({ light: { direction: [0, 1, 0], color: "#000000", ambient: 0.02 }, tone: "neutral" })
      .children(
        h.cylinder.position([0, 0.8, 0]).scale([0.8, 1.6, 0.8]).material({ color: "#121316", roughness: 0.2 }),
        // The key slides from left to right: its highlight travels across the bottle.
        h.rectAreaLight
          .position([-2 + 4 * Animation.progress(h.reads.time, {}), 1.7, 2.2])
          .target({ world: [0, 0.9, 0] })
          .style({ width: 2, height: 1.4, color: "#FFF3E6" }),
        // A strip behind, standing up: a line down the bottle's edge.
        h.rectAreaLight
          .position([1.5, 1.4, -1.4])
          .target({ world: [0, 0.9, 0] })
          .style({ width: 0.18, height: 2, color: "#E6EEFF" }),
      ),
})
```

Its size sets how soft the light is, not how bright. A big or near panel wraps a soft gradient round a thing; a small or far one gives a harder one. A shiny thing shows the panel as a highlight of its shape, crisp on a smooth surface and spread on a rough one.

| Field | Says |
|---|---|
| `width`, `height` | Its size. `height` runs as near to its `up` as it can |
| `intensity` | 1 by default: a white matte card at the target, facing it, looks as bright as `color`, whatever the size and distance. Nearer is brighter, farther darker |
| `.target(...)` | What its face points at: `{ local }`, a point in its group, or `{ world }` |
| `.up(direction)` | Turns it round its aim, `[0, 1, 0]` by default. A top light aimed straight down needs one, such as `.up([1, 0, 0])` |
| `scatter` | Its share of the light in a scattering fog, 1 by default |

It shines from its front only, and scales and turns with its group. It doesn't do three things:

- **It casts no shadow**, and a film that gives it one is told so. For a shadow, add a spot or point light with `shadow: true` at the panel, or the world's `occlusion`.
- **It isn't drawn.** To show the panel, put an `unlit` plane there in its color, outside any group that reflects its `surroundings`, or the reflection doubles it.
- **In fog it shines unshadowed**, as if all its light came from its middle.

## Shadows

The sun, point lights and spots take the same `Space.Shadow`. Start with `true` and give a preset when you need a particular edge.

```ts
import { Space } from "corte-video"

const h = Space.tags
const edge: Space.Shadow = { resolution: 1024, softness: 0.12, intensity: 0.8 }

export const studio = h.group(
  h.pointLight.position([0, 3, 1]).style({ color: "#FFF1DE", range: 8, shadow: edge }),
  h.box.position([0, 1, 0]).shadow({ cast: true, receive: false }),
  h.plane.rotation([-90, 0, 0]).shadow({ cast: false, receive: true }),
)
```

| Field | Says | Default |
|---|---|---|
| `resolution` | Texels per side, 1 to 4096 | 682 per face for a point light, 2048 for a spot, twice the picture's longer side for the sun |
| `softness` | How wide the edge blurs, in world units. 0 is sharp | 0.05 for the sun, small and automatic for lamps |
| `intensity` | How much of the blocked light it removes. 0 skips the shadow | 1 |
| `bias` | Added to the compared depth, −1 to 1. A small negative value clears speckles | 0 |
| `normalBias` | How far the surface is pushed along its normal before the lookup, in world units | automatic |

Touch `bias` and `normalBias` only if you see speckles on a lit surface or a gap where a thing meets the ground. A spot's own `softness` still fades the edge of its cone.

Each `.style({ shadow })` replaces the whole preset. On a mesh, `.shadow({ cast, receive })` changes only the fields given, and a boolean sets casting. Lit solids receive by default. Surfaces cast at opacity 0.5 or more; glass and blended shaders cast only when told to.

## Light in the fog

A lighthouse's beam in fog has a body. Give the fog a `scatter` and every lamp, panel and the sun lights the air it crosses: headlights in rain, a projector's cone, sunbeams between trees. Nothing is drawn for the beam, and the lamp can be out of the frame.

```ts
import { Space, Video } from "corte-video"

export const Crossing = Space.view({
  name: "Crossing",
  reads: { time: Video.Time },
  view: (h) =>
    h.world
      .camera({ position: [h.reads.time.age * 2 - 3, 1.6, 9], target: [0, 1.3, 0], projection: { kind: "perspective", fov: 45 } })
      .environment({
        light: false,
        background: "#070A11",
        fog: { color: "#070A11", near: 1, far: 38, height: { base: 1.5, falloff: 0.35 }, scatter: { forward: 0.35 } },
      })
      .children(
        h.plane.geometry({ width: 80, height: 80 }).rotation([-90, 0, 0]).material({ color: "#3B3F45" }),
        // A barrier the beam crosses: the air behind it, from the lamp, stays dark.
        h.box.position([-4, 1.1, -0.6]).scale([0.2, 2.2, 2.4]).material({ color: "#C8CCD2" }),
        h.spotLight.position([-14, 1.2, 1]).target({ world: [10, 1.4, -3] })
          .style({ color: "#FFE9C2", intensity: 7, range: 45, angle: 20, softness: 0.5, shadow: true }),
      ),
})
```

The air is as thick as the fog fades things: none before `near`, whole by `far`, thinner above its `height`'s base. Keep `near` short of the beams, or the air near the camera shows no light. The fog's `color` is its light from all round, and lamps add to it.

| Field | Says |
|---|---|
| `scatter.strength` | How bright the lit air shows, 1 by default. A narrow beam holds little fog, so raise this or the lamp's `intensity` |
| `scatter.forward` | How much more light goes ahead than aside, 0 to 0.9, 0.2 by default. Higher, lamps facing the camera flare and beams seen from the side dim |
| A lamp's or the `light`'s `scatter` | Its share, 1 by default. 0 keeps a fill light, or the sun, out of the air |

A light that casts shadows shadows the fog too, behind whatever blocks it. Rectangle lights and lights from glTF files shine through things. A thing between the camera and a beam hides the beam behind it.

## A sky from a panorama

A product shot gets most of its look from the room round it: softboxes lining a chrome edge, a window falling across a bottle. A panorama of such a place, as a sky, lights the world as the place was. Use an HDR or EXR file named with `Assets.image`, as HDRI sites such as [Poly Haven](https://polyhaven.com/hdris) give them, or a `Space.Panorama` made in code.

```ts
import { Assets, Space, Video } from "corte-video"

const bottle = Assets.model(new URL("./bottle.glb", import.meta.url), { size: 2 })
const studio = Assets.image("Studio", new URL("./studio_small_09_2k.hdr", import.meta.url))

const Bottle = Space.view({
  name: "Bottle",
  reads: { time: Video.Time },
  view: h => h.world
    .camera({ position: [0, 1, 5], target: [0, 1, 0], projection: { kind: "perspective", fov: 30 } })
    .environment({ sky: { kind: "panorama", panorama: studio, rotation: [0, h.reads.time.age * 8, 0], blur: 0.6 }, tone: "neutral" })
    .children(h.mesh(bottle)),
})
export const Product = Video.view({ name: "Product", view: h => h.space(Bottle(h, {})) })
```

| Field | Says |
|---|---|
| `panorama` | An image from `Assets.image`, a `Space.Texture` or a `Space.Panorama` |
| `strength` | How bright it is, as light and as drawn. 1 by default |
| `rotation` | Turns it in degrees: `[0, 90, 0]` brings what was to the right of a camera on +z in front of it |
| `blur` | 0 to 1, how blurred it's drawn behind the world. Its light stays sharp |
| `shown` | `false` lights the world with it but leaves the `background`, or nothing, behind |

The panorama's middle is what a camera on +z looking at the origin sees. A matte surface takes light from the half it faces; a shiny one reflects it, blurred by its roughness. Pass a different panorama to change the place as the film plays.

A panorama brings no sun. For shadows, add a `light` pointing from the panorama's sun or brightest lamp, and turn it with the panorama. The world then refuses the light's `ambient`, `sky` and `ground`, since the panorama gives that light.

:::Callout{tone="warning"}
A PNG or JPEG panorama holds nothing brighter than white, so its sun lights no more than a white wall. For light, use HDR or EXR.
:::

A panorama must be twice as wide as it's high. An HDR or EXR file is only for a sky: a material or `h.image` refuses it. A sky built outside the tree is typed `Space.Environment["sky"]`.

## Light and color

Space works in linear light, as Blender, three.js and glTF do. Every color you give, `#E8574A` or a texture's, is sRGB, decoded to light, lit and encoded back. So a color shows exactly as named where nothing changes its light, as on the `background` and an `unlit` thing.

Light adds up as light, not as the numbers look. A white surface the sun strikes at 60° gets half the light and shows as `#BCBCBC`, not `#808080`. Shadows lit only by `ambient` look brighter than the share suggests: on white, the default 0.07 shows as about `#4B4B4B`, 0.2 as `#7C7C7C`. A bloom's `threshold` is light too: 1 is white, and `#808080` is 0.22.

Light brighter than white clips. A `tone` curve rolls it off instead, as film does:

```ts
import { Space } from "corte-video"

export const sunset: Pick<Space.World, "light" | "tone" | "exposure"> = {
  light: { direction: [1, 0.3, 0.5], color: "#FFB070", ambient: 0.1 },
  tone: "agx",
  exposure: 0.7,
}
```

- `"agx"`, Blender's, turns the brightest light toward white and softens every color, for a cinematic look. White shows as `#CACACA`, so raise `exposure` to bring the picture back up.
- `"neutral"`, Khronos's, keeps hues, for products and brands. White rolls off only to `#F0F0F0`, and darks deepen as in print.

`exposure` is in stops: 1 doubles the light before the curve. The curve shapes the whole picture, the background and `unlit` things included. To keep a background exact, draw the world with a clear background over a layer that paints it.

A mesh's own `colors` and a glTF file's are already linear, as glTF says. An OBJ file's vertex colors are sRGB.

## Checking it

`corte frame Film.ts --at 0 --json` reports, at the first shutter sample:

- `lights`: each light's world position, settings and whether it casts shadows. Rectangle lights show their size and the ways they face.
- `shadowSurfaces`: the meshes that set casting or receiving. A cast of `material` follows each surface's material and opacity.
- `fog`: the lights the fog shows, each one's share, and whether it's shadowed in the fog.

Each frame is worked out on its own, so a frame drawn alone matches the same frame in a sequence. A rectangle light adds a few tenths of a millisecond to a 1080p frame. Its highlight is exact seen square on; at a glancing 60° a glossy one can be off by up to 10 levels of 255 at its edges. Lit fog seen through glass is worked out on a coarser grid, which can soften narrow beams behind it.
