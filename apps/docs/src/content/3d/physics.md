---
title: Physics
summary: Drop, knock over and stack bodies, hinge them together, and time sounds and cuts to their hits.
order: 13
---

When things should fall, bounce and come to rest as real ones do, let [Rapier](https://rapier.rs) move them. corte runs it once in the timeline and records the motion, so any camera and any frame can draw it.

## Bodies that fall, hit and stack

```ts
import { Film, Physics, Space, Video } from "corte-video"
import { Effect } from "effect"

const h = Space.tags
const scene = h.group.children(
  h.rigidBody.type("fixed").name("floor").position([0, -0.1, 0])
    .children(h.box.geometry({ width: 40, height: 0.2, depth: 40 })),
  h.rigidBody.name("ball").position([-2, 3, 0]).velocity([2, 0, 0]).bounce(0.7)
    .children(h.sphere.geometry({ radius: 0.4 }).material({ color: "#C08040" })),
)

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const fall = yield* Physics.simulate({ scene, length: "6 seconds" })
      const ball = yield* Physics.follow(fall, "ball")
      const Wreck = Space.view({
        name: "Wreck",
        reads: { time: Video.Time },
        view: (h) => h.world
          .camera({ position: [2, 2, 7], target: ball(h.reads.time).position, projection: { kind: "perspective", fov: 40 } })
          .children(Physics.at(fall, h.reads.time)),
      })
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Wreck(h, {})) })
      yield* Film.shot(Shot, { length: "6 seconds" })
    }),
}).pipe(Film.provide(Physics.layer))
```

Wrap the parts that move together in `h.rigidBody`, run `Physics.simulate` in the timeline when the action starts, and provide `Physics.layer` to the film. `Physics.at(fall, time)` draws the bodies at that moment, even in a shot that starts halfway through. `Physics.follow` gives a named body's place in the world, for a camera to aim at.

A body is dynamic by default, and takes `density`, `drag`, `velocity`, `spin` and pushes. `.type("fixed")` makes a floor or a wall. `.type("kinematic").placement(now => ({ position: ... }))` makes a paddle that moves where you say and pushes what it meets. Every body takes `friction` and `bounce`.

A body collides as its meshes: boxes, spheres and cylinders by their dimensions, other meshes as their convex hull, or their triangles on a fixed body. Give a detailed model a simpler shape with `.collider({ kind: "sphere", radius: 1 })`, or an array of placed shapes. A child view whose geometry exists only when it draws needs an explicit collider. Put uneven scales inside the body.

For a simulation with nothing drawn, give `bodies` in place of `scene` and read the named poses with `Physics.at` for your own `.placement`.

## Timing sounds and cuts to the action

`contacts` lists each moment two bodies start touching. A hit's `speed` is how fast they met along its normal, turning included, so a swinging door hits hard though its hinge stays still: use it to pick which hits to play and how loud. `settled` is when every dynamic body came to rest, if that happened before the end.

```ts
import { Effect, Option } from "effect"
import { Film, Moment, Physics, Sound } from "corte-video"
import { Foley } from "corte-video/kit"

export const knocks = <B extends Physics.Bodies>(fall: Physics.Simulation<B>) =>
  Effect.gen(function* () {
    for (const hit of fall.contacts.filter((contact) => contact.speed > 1.5)) {
      yield* Effect.forkScoped(
        Effect.andThen(Film.until(hit.at), Sound.play(Foley.clack(), { gain: Math.min(1, hit.speed / 6) })),
      )
    }
    yield* Film.until(Moment.add(Option.getOrElse(fall.settled, () => fall.end), "1 second"))
  })
```

## Bodies held together

Put `h.joint` in a body to hold it to another body, named in `to`, or to the world when `to` is left out:

```ts
import { Film, Physics, Sound, Space, Video } from "corte-video"
import { Foley } from "corte-video/kit"
import { Effect } from "effect"

const h = Space.tags
const scene = h.group(
  h.rigidBody.type("fixed").name("post").position([0, 0.5, 0])
    .children(h.box.geometry({ width: 0.2, height: 1.2, depth: 0.2 })),
  // A plank placed level, hinged on its left end and let go 20° down, falls onto its stop at -60°.
  h.rigidBody.name("plank").position([0.6, 1, 0]).children(
    h.box.geometry({ width: 1.2, height: 0.05, depth: 0.3 }).material({ color: "#B8742F" }),
    h.joint.hinge({ to: "post", anchor: [-0.6, 0, 0], axis: [0, 0, 1], angle: -20, min: -60, max: 0 }),
  ),
)

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const swing = yield* Physics.simulate({ scene, length: "3 seconds" })
      const plank = yield* Physics.joint(swing, "plank", "hinge")
      const Flap = Space.view({
        name: "Flap",
        reads: { time: Video.Time },
        view: (h) => h.world
          .camera({ position: [0.6, 0.6, 4], target: plank.at(h.reads.time).position, projection: { kind: "perspective", fov: 40 } })
          .children(Physics.at(swing, h.reads.time)),
      })
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Flap(h, {})) })
      yield* Film.shot(
        Shot,
        Effect.gen(function* () {
          // It bangs when its stop holds it, as loud as it came in.
          for (const stop of plank.stops) {
            yield* Effect.forkScoped(
              Effect.andThen(Film.until(stop.at), Sound.play(Foley.clack(), { gain: Math.min(1, stop.speed / 300) })),
            )
          }
          yield* Film.until(swing.end)
        }),
      )
    }),
}).pipe(Film.provide(Physics.layer))
```

`.hinge` turns round `axis`, `.slide` runs along it, `.ball` turns any way round the anchor, and `.weld` holds the body as placed. `anchor` and `axis` are in the body's own coordinates. Two joined bodies don't collide with each other, and a body can hold several joints, each with its own `name`.

Place the bodies at rest, joined. A hinge's `angle` or a slide's `travel` opens the joint before the simulation starts, and its stops, `min` and `max`, count from the rest too: degrees from -180 to 180, or units. So a door placed closed with `angle: -30` starts ajar. These joints are simulated; for a lid the film opens by a curve, use `.hinge` or `.slide` on a Space part instead (see [Moving parts](/docs/3d/kinematics)).

`Physics.joint(simulation, name, kind)` finds a joint by its body's name, or its own `name`, and its kind. Its `at(time)` gives the hinge's `angle` or the slide's `travel` from the rest, the anchor's `position` in the world, and `gap`, about 0 while it holds. `stops` lists each time it reached a stop, with the `end` and how fast it came in. For a world given as `bodies`, give `joints` by name, each with its `body` and its `to`, named as contacts are: `{ body: "chain", index: 2 }`.

## Limits

Each render process simulates once, when it prepares the timeline, and keeps nothing between runs. A pose takes 28 bytes a body a step: ten seconds of a hundred bodies at 120 steps a second take about 3.2 MiB (`bun benchmarks/physics.ts` in the repository measures it). There are no locked axes, motors, springs, ropes, breaking joints or 2D bodies yet. A joint name that isn't there, or of another kind, fails with `UnknownJoint`, listing the joints there are.
