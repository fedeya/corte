---
title: Points and particles
summary: Draw sparks, rain, trails and clouds of millions of points, and throw particles from a moving source.
order: 12
---

Sparks, drops, stars and dust come in great numbers. A sprite is a card that faces the camera, a ribbon draws a trail, and a point cloud draws millions of points from arrays. `Space.particles` works out where each particle of a spray is.

## Sprites

```ts
import { Space } from "corte-video"

const h = Space.tags
export const stars = h.instances
  .placements([
    { position: [-1, 0, 0], tint: "orange" },
    { position: [1, 1, -2], scale: 2 },
  ])
  .children(h.sprite.geometry({ shape: "circle", diameter: 0.1 }).material({ unlit: true }))

export const streak = h.sprite.geometry({ width: 1, height: 0.1 }).roll(15)
```

A sprite faces every camera, reflections included: a rectangle for a label or an image, a circle for a point, one world unit by default. Turning its group moves its center, not its facing. `.roll(15)` turns the picture 15 degrees counterclockwise, and each enclosing copy adds its own `spriteRoll`. For thousands of points, use a [point cloud](#point-clouds-from-arrays).

## Trails

A ribbon joins two or more points in order. Sample a thing's flight to draw a trail behind it:

```ts
import { Animation, Space, Video } from "corte-video"
import { Predicate } from "effect"

const h = Space.tags
export const trail = (now: Video.Now, flight: (seconds: number) => Space.Vec3) => {
  const points = Animation.emit(now, { during: {}, perSecond: 60, lifetime: "0.6 seconds" })
    .filter(({ born }) => born.age < now.age)
    .map(({ born, life }) => ({
      position: flight(born.age),
      opacity: 1 - Animation.progress(life),
    }))
  const position = flight(now.age)
  points.push({ position, opacity: 1 })
  return h.group(
    Predicate.isTupleOfAtLeast(points, 2) &&
      h.ribbon.geometry({ width: 0.07, points }).material({ color: "orange" }),
    h.sprite.geometry({ shape: "circle", diameter: 0.12 }).position(position),
  )
}
```

Build the trail from film time, as here, so a seek or a shutter sample draws the same trail. Each point can set its `width` (0 makes a tip), a `tint` and an `opacity`, which blend along the strip. A texture's U runs across the ribbon and V along it, 0 to 1; a shader's vertex attributes take two rows a point, U = 0 first.

Sprites and ribbons take light but cast no shadow. A see-through ribbon sorts as one object, so split crossing paths when their order matters.

## Particles from a moving source

`Space.particles` describes a spray. Give it the births of `Animation.emit` and it returns where each particle is now:

```ts
import { Animation, Space, Video } from "corte-video"

const h = Space.tags
const spray = Space.particles({
  seed: 7,
  from: [0, 0.05, 0],
  placement: ({ born }) => ({ position: [born.age * 2, 0, 0] }),
  velocity: [0, 3, -2],
  spread: 30,
  acceleration: [0.4, -9.81, 0],
  collision: { point: [0, 0, 0], normal: [0, 1, 0], response: "kill" },
})

export const water = (now: Video.Now, beads: boolean) => {
  const drops = spray(Animation.emit(now, {
    during: {}, perSecond: 1200, lifetime: "1 second",
  }))
  if (beads) {
    return h.instances.placements(drops.map(({ position }) => ({ position })))
      .children(h.sphere.scale(0.02))
  }
  return h.instances.placements(drops.map(Space.streak("8 millis")))
    .children(h.sprite.geometry({ shape: "circle", diameter: 0.02 }))
}
```

`placement` says where the source was at each birth (`born`), so a nozzle on a turning wheel throws water without dragging the drops along: keep the batch in a group that doesn't move. A moving source doesn't add its own speed; add it to `velocity` yourself.

- `from` is a point, a box of full width, height and depth (`{ box: [8, 0, 4] }` for rain), or a mesh `surface`, weighted by triangle area.
- `velocity` is in local units a second; the launch placement turns and scales it.
- `spread` is the cone's half-angle in degrees.
- `acceleration` is constant, in the batch's axes.
- `collision` is a plane whose `normal` points to the free side. `"kill"` removes a particle there, `"stop"` holds it, and `"bounce"` keeps `restitution` of its speed across the plane.

To launch along a surface's normals, read `normal` in `velocity`:

```ts
import { Space } from "corte-video"

export const sparks = Space.particles({
  seed: 12,
  from: { surface: Space.sphere() },
  velocity: ({ normal }) => normal ?? [0, 1, 0],
  spread: 12,
  acceleration: [0, -2, 0],
  collision: {
    point: [0, -1, 0], normal: [0, 1, 0], response: "bounce", restitution: 0.6,
  },
})
```

Each place is worked out from the birth, so a seek never steps through earlier frames.

`Space.streak("8 millis")` stretches each sprite along its travel over that time, for each camera, centered on where it is. It's straight: for curved paths or a moving camera, use shutter samples. A sprite takes the nearest `spriteTravel` round it, and `[0, 0, 0]` clears it.

## Point clouds from arrays

`h.points` draws points from arrays as one thing, as Drei's `<Points>` does: discs facing the camera, or squares with `shape: "square"`.

```ts
import { Animation, Space } from "corte-video"

const h = Space.tags
const count = 50_000
const positions = new Float32Array(count * 3)
const colors = new Float32Array(count * 3)
for (let i = 0; i < count; i++) {
  const r = 3 * Math.sqrt(Animation.random(1, i, 0))
  const a = 2 * Math.PI * Animation.random(1, i, 1)
  positions.set([Math.cos(a) * r, 0.2 * (Animation.random(1, i, 2) - 0.5), Math.sin(a) * r], i * 3)
  colors.set([1, 0.6 + 0.4 * (r / 3), 0.3], i * 3)
}

export const dust = h.points
  .geometry({ positions, colors, diameter: 0.02 })
  .rotation([10, 0, 0])
  .material({ unlit: true })
```

| Array | Holds |
|---|---|
| `positions` | x, y and z of each point, in the cloud's local units |
| `diameter` | One width for every point, in local units, 1 by default |
| `diameters` | One width a point, in place of `diameter` |
| `colors` | Red, green and blue of each point, in linear light, multiplying the material's `color`. White without them. Above 1, a point glows past white under `bloom` |
| `opacities` | One opacity a point, from 0 to 1 |

A point's size is in the world, not in pixels, and the cloud's `scale` scales points with their spacing. `.material(...)` takes what a sprite's does: `unlit`, `color`, `opacity`, `emission`, a `texture` on each point, or a shader. Give `unlit: true` for flat colors.

A cloud holds what its arrays hold when `.geometry` is called: to move the points, give new arrays or write into the same ones first. A cloud in a constant is sent to the GPU once. Place, group or repeat a cloud as any thing. Points that fade blend, and the cloud sorts as one object. Points cast no shadow.

The same particles can be a cloud and streaked sprites at once:

```ts
import { Animation, Space, Video } from "corte-video"

const h = Space.tags
const spray = Space.particles({ seed: 3, from: [0, 0, 0], velocity: [0, 2, 0], spread: 40 })

export const both = (now: Video.Now) => {
  const drops = spray(Animation.emit(now, { during: {}, perSecond: 400, lifetime: "1 second" }))
  return h.group(
    h.points.geometry({ positions: new Float32Array(drops.flatMap((drop) => drop.position)), diameter: 0.03 }),
    h.instances
      .placements(drops.map(Space.streak("20 millis")))
      .children(h.sprite.geometry({ shape: "circle", diameter: 0.03 })),
  )
}
```

To move a million points every frame, work them out [on the GPU](/docs/3d/gpu).

## Checking it

`corte frame --json` lists sprites, ribbons and clouds under `shapes`: a sprite's shape, copies and streak lengths (`travel`), a ribbon's point count, and a cloud's `count`, `diameter` range, box and `bytes`. A cloud holds up to 4,194,304 points. A positions array of the wrong length, a color below 0 or an opacity above 1 fails the frame, naming the view. A spray with a bad dimension, a number that isn't finite or an empty surface throws when it's made.
