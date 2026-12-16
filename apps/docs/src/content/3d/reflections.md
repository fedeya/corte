---
title: Reflections and shadows
summary: Lay a 3D thing's shadow over footage, make shiny things reflect what's round them, let nearby colors bounce onto a surface, and set up flat mirrors.
order: 6
---

By default a shiny thing reflects only the sky, and a matte one takes its light from the sky all round. Reach for this guide when a thing should reflect or take color from what's near it, when a floor should be a mirror, or when a 3D shadow should fall on a photo or a video.

## Shadows over a photo or video

Put the world over the footage with a clear background, and place a floor where the photographed floor is, painted with `Material.shadowCatcher`. Only the shadow and the subject cover the footage, even as the camera or the light moves.

```ts
import { Space } from "corte-video"
import { Material } from "corte-video/kit"

const h = Space.tags
const floor = h.plane
  .geometry({ width: 12, height: 12 })
  .rotation([-90, 0, 0])
  .material(Material.shadowCatcher({ opacity: 0.7, color: "#18132a" }))

export const stage = h.world
  .camera({ position: [2, 3, 5], projection: { kind: "perspective", fov: 40 } })
  .environment({ light: { direction: [-1, 2, 1], shadow: { softness: 0.03 } } })
  .children(floor, h.box.position([0, 0.5, 0]).material({ color: "orange" }))
```

The shadow is black unless you give an opaque `color`, and `opacity` scales it, 1 by default. The sun, a point light or a spot can cast it, given a shadow. Elsewhere the floor is clear.

For a finish of your own, read `input.shadow` in a shader's composite block (see [Programmable materials](/docs/3d/custom-materials)). It's the share of light blocked at that point, from 0 to 1, and 0 on unlit surfaces and in the dark. This tints the shadows on a solid thing purple:

```ts
import { Space } from "corte-video"

const Tinted = Space.shader("Tinted", {
  composite: { alpha: "preserve", wgsl: Space.wgsl`pixel = mix(pixel, vec3f(0.1, 0.04, 0.2), input.shadow);` },
})
export const block = Space.tags.box.material({ color: "#E0E0E0" }).material(Tinted.with())
```

## Local reflections

`.reflections("surroundings")` on a mesh or a group makes it reflect the things near it, even those behind the camera. A car's paint then shows the tunnel lights going by.

```ts
import { Space } from "corte-video"

export const Studio = Space.view({
  name: "Studio",
  view: (h) =>
    h.world
      .camera({ position: [0, 1.4, 4.5], target: [0, 0.5, 0], projection: { kind: "perspective", fov: 32 } })
      .children(
        h.cylinder.scale([2.4, 0.1, 2.4]).material({ color: "#1E2024", roughness: 0.6 }),
        h.sphere
          .position([0, 0.55, 0])
          .material({ color: "#E4E8EC", metalness: 1, roughness: 0.04 })
          .reflections("surroundings"),
        // The softbox behind the camera appears in the ball.
        h.box.position([1.5, 1.5, 7]).target([0, 0.5, 0]).scale([2, 2.5, 0.05]).material({ unlit: true, emission: 3 }),
      ),
})
```

Space looks round from the middle of the group's bounds, at each shutter sample, and corrects for how near things are. A thing leaves itself out of its reflection. Put a car's body, wheels and glass in one `h.group.reflections("surroundings").children(body, wheels, glass)` so they share one look, and keep the road outside so it shows in the paint. Roughness and the coat blur the reflection.

The closest setting wins: a named part over its mesh, a mesh over its group. Set `"sky"` on a badge inside a reflective group to keep only the sky in it. Copies placed with `h.instances` see one another. There's one bounce: other shiny things in the reflection show only the sky.

## Light from what's round a thing

`.ambient("surroundings")` on a mesh or a group lights it with what's round it, as well as the sky. A lit red panel beside a white housing tints the face toward it red, as a bounce card does on a set, even with the panel out of the picture.

```ts
import { Space } from "corte-video"

export const Corner = Space.view({
  name: "Corner",
  view: (h) =>
    h.world
      .camera({ position: [1.2, 1.5, 3.5], target: [0.5, 0, 0], projection: { kind: "perspective", fov: 40 } })
      .environment({ light: { direction: [0, 1, 0], color: "#000000", ambient: 0.15 } })
      .children(
        h.group.ambient("surroundings").children(h.box.material({ color: "#E0E0E0" })),
        // The spot lights only the panel; the housing's face toward it shows its red.
        h.box.position([1.4, -0.3, 0]).rotation([0, 0, 45]).scale([1.2, 0.02, 1.2]).material({ color: "#D02010" }),
        h.spotLight
          .position([1.4, 3.2, 0])
          .target({ world: [1.4, -0.3, 0] })
          .style({ color: "#FFFFFF", intensity: 3, range: 8, angle: 24, shadow: true }),
      ),
})
```

The tint fades as the panel moves away or turns, and goes when something stands between them or the panel's lamp goes out. Glowing things count too, so a screen's blue falls on the face in front of it. It also takes light away: what's round a thing hides the sky behind it, so a thing in a dark room gets darker.

It looks round as reflections do, and a group that sets both shares one look. A group's own things don't light each other, so keep the panel out of the housing's group, or give each part its own `.ambient("surroundings")`. A part inside can say `"sky"`. There's one bounce.

## Flat mirrors

`.reflections("mirror")` makes a sharp mirror of a thing, a group or a set of copies.

```ts
import { Space } from "corte-video"

export const floor = Space.tags.plane
  .geometry({ width: 20, height: 20 })
  .rotation([-90, 0, 0])
  .material({ color: "#192D41" })
  .reflections({ kind: "mirror", strength: 0.8, roughness: 0.2, blur: 12 })
```

| Field | Says |
|---|---|
| `strength` | How much mirror, 1 by default. Lower, the material shows through |
| `roughness` | 0 to 1, how much far reflections soften more than near ones |
| `blur` | An even blur, in pixels. 0 by default |
| `exclude` | Layers left out, such as `[display]` from `Space.layer("Display")` to hide a monitor |

A mirror works over matte and unlit materials too. Mirrors leave each other out. On a mesh with named parts, `h.mesh(sign).materials({ Glass: { reflections: "mirror" } })` mirrors only the glass.

:::Callout{tone="warning"}
An automatic mirror must be flat and undeformed, in its own XY plane. For an offset, bent or imported surface, give the mirror plane yourself in a camera pass (see [Views for a shader](/docs/3d/cameras#views-for-a-shader)).
:::

## Checking it

`corte frame Film.ts --at 0 --json` lists each group that reflects or takes light from its surroundings, with how many things it leaves out, and each mirror with its settings and the views it asks for.

A world can look round from up to 21 places at once, reflections and light together. Each look draws six views a frame. At 1080p a reflection costs about 34 MB and 4 to 5 ms a frame; light alone, with smaller views, 1.5 to 5 ms. Each mirror on a different plane draws another full-size view.
