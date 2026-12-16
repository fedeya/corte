---
title: The world
summary: Set up a world's camera, light and air, group its parts, and turn and aim each thing where you want it.
order: 1
---

A world is a camera, the light and air round it, and the things it sees. This guide puts one together, groups its parts, and aims things without working out angles by hand.

## A camera, light and parts

`h.world` starts a world. `.camera(...)` places the camera and sets its lens, `.environment(...)` sets the light and the air, and `.children(...)` holds the things and the lamps.

```ts
import { Space, Video } from "corte-video"

const Table = Space.view({
  name: "Table",
  view: (h) =>
    h.world
      .camera({ position: [4, 3, 6], target: [0, 0.5, 0], projection: { kind: "perspective", fov: 40 } })
      .environment({
        light: { direction: [-0.6, 1.4, 0.8], ambient: 0.1, shadow: { softness: 0.05 } },
        fog: { color: "#20242C", near: 8, far: 20 },
      })
      .children(
        h.box.position([0, -0.1, 0]).scale([8, 0.2, 8]).material({ color: "#CBBFA9" }),
        h.sphere.position([0, 0.5, 0]).material({ color: "#CB632B" }),
      ),
})

export const Shot = Video.view({
  name: "Shot",
  view: (h) => h.space(Table(h, {})).geometry({ width: "fill", height: "fill" }),
})
```

The camera has a `position`, a `target` it looks at, an `up`, and a `projection`: `perspective` with a `fov`, or `orthographic` with the `height` it shows. One camera sees the whole world, so to shoot a set from two angles, draw the same set component under two cameras. See [Cameras](/docs/3d/cameras) for focus, blur and extra passes.

| `.environment` key | Holds |
|---|---|
| `light` | The sun: `direction`, `color`, `ambient` share, `sky` and `ground` tints, `shadow` |
| `sky` | A drawn `"gradient"` or a `"panorama"` all round, lighting the world and drawn behind it |
| `background` | The color where no sky is drawn. Clear without it |
| `fog` | Things fade into a `color` between `near` and `far` |
| `occlusion` | Less light from all round in corners and creases |
| `bloom` | What's brighter than a `threshold` glows |
| `outline` | Drawn lines where things end and surfaces turn |
| `rays` | Streaks from where the sun shows in the picture |
| `tone`, `exposure` | A curve light goes through, `"agx"` or `"neutral"`, and stops of light before it |
| `antialias` | Smooth edges, on by default |

[Light and sky](/docs/3d/lights) explains each one.

## A world in a Video view

`Space.tags` gives a Video view the same builders a Space view gets as `h`, for a small world inline:

```ts
import { Space, Video } from "corte-video"

export const Still = Video.view({
  name: "Still",
  view: (h) =>
    h.space(
      Space.tags.world
        .camera({ position: [2, 2, 4], projection: { kind: "perspective", fov: 40 } })
        .children(Space.tags.box.material({ color: "#CB632B" })),
    ).geometry({ width: 320, height: 180 }),
})
```

Give `h.space` a whole world: a part, or a world inside a group, fails the type check. Set the drawing's size, key or style on what `h.space` returns.

## Groups and slots

A group moves, turns and scales its children together. A slot lets the parent choose what goes inside a component. Here a swivel turns whatever it holds, and a beacon puts a bulb and a spotlight in it:

```ts
import { Space, Video } from "corte-video"

const Swivel = Space.view({
  name: "Swivel",
  slots: ["body"],
  reads: { time: Video.Time },
  view: (h) => h.group.rotation([0, h.reads.time.age * 90, 0]).children(h.slots.body),
})

export const Beacon = Space.view({
  name: "Beacon",
  view: (h) =>
    Swivel(h, {
      slots: {
        body: h.group(
          h.sphere.geometry({ radius: 0.12 }).material({ color: "#FFD580", emission: 3 }),
          h.spotLight
            .position([0, 0, 0.15])
            .target({ local: [0, -2, 6] })
            .style({ color: "#FFD580", angle: 32, range: 12, intensity: 4 }),
        ),
      },
    }),
})
```

A light and its `local` target follow the group it's in, so the beam sweeps with the swivel. `.target({ world: point })` keeps a lamp on a fixed point while it moves. Scaling a group moves its lights, but their `range` stays in world units. A slot left out stays empty.

Give siblings made by the same component distinct keys. A helper that builds parts takes `h: Space.H` and returns `Space.Content`. What a component reads, such as `Video.Time`, passes through its slots to the video that draws it.

## Which way is which

The world is right-handed, with +y up. A thing's front is its +z: a plane faces +z, solid text reads from +z, and glTF models face +z. A camera on +z looking at the origin sees an unturned thing face it, +x to the right.

A thing is scaled, then turned by its `rotation`, then moved to its `position`. `rotation` is three turns in degrees, round x, then y, then z. Each is round the axes of the thing's group, not its own, and counterclockwise seen from the axis's positive end.

| `rotation` | A thing facing the camera |
|---|---|
| `[90, 0, 0]` | nods its front down to the floor, its top toward the camera |
| `[0, 90, 0]` | turns to face the right of the picture |
| `[0, 0, 90]` | spins counterclockwise in the picture |

## Aiming at a point

Angles worked out by hand are guesswork once things follow a track or watch each other. Give a thing a `target` instead, as you give the camera one: a world point its front faces, however its group moves. Move the target to animate where it looks. The turn follows and never spins the long way round.

```ts
import { Space } from "corte-video"

// A head on a turning body that keeps watching a fly.
export const walker = (heading: number, fly: Space.Vec3) =>
  Space.tags.group.rotation([0, heading, 0]).children(
    Space.tags.box.material({ color: "#3C6E71" }),
    Space.tags.sphere.position([0, 1.6, 0]).target(fly).material({ color: "#F2C9A0" }),
  )

// A car that faces the next point of its road and banks with the road.
export const car = (here: Space.Vec3, next: Space.Vec3, normal: Space.Vec3) =>
  Space.tags.box.position(here).target(next).up(normal).material({ color: "#C8312B" })

// A cylinder laid down first, so its end is what faces the mark.
export const pointer = (base: Space.Vec3, mark: Space.Vec3) =>
  Space.tags.cylinder.position(base).rotation([90, 0, 0]).target(mark).material({ color: "#E8574A" })

// A rod from one point to another.
export const rod = (a: Space.Vec3, b: Space.Vec3) =>
  Space.tags.cylinder.placement(Space.between(a, b, 0.1)).material({ color: "#D9DDE3" })
```

`up` is the world direction the thing's top leans toward, +y by default: turn it to bank or roll. The thing's own `rotation` applies first, in its own axes, so `[90, 0, 0]` makes its +y the side that faces. Facing straight along `up`, a thing turns the least it can: on its back facing up, on its face facing down.

`Space.along(direction)` is the `rotation` that stands +y along a direction without spinning it, to stand a post on a surface's normal. `Space.between(a, b, width)` places a rod from `a` to `b`, for a one-unit mesh centered on its origin such as `Space.cylinder()` or `Space.box()`.

`Space.placement` places a point as the renderer does, groups and targets included: `Space.placement([group, thing])([0, 0, 1])` is where the thing's front ends up in the world. [Moving parts](/docs/3d/kinematics) uses it to follow parts on rails and hinges.
