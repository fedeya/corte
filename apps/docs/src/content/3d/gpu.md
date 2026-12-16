---
title: Computing on the GPU
summary: Move a million points every frame with WGSL programs, and run simulations whose state carries from step to step.
order: 14
---

To move a million birds every frame, give the GPU a rule for each one. A **compute** program works out every element from the time and a seed. A **simulation** carries each element's state from step to step, for rain that bounces or a cord that swings. Point clouds and shaders read what both write without it passing through JavaScript.

## Numbers worked out on the GPU

```ts
import { Space } from "corte-video"
import { Schema } from "effect"

const Swirl = Space.compute("Swirl", {
  params: Schema.Struct({ time: Schema.Finite, seed: Schema.Finite }),
  outputs: {
    position: { size: 3, bounds: { low: [-3, -0.2, -3], high: [3, 0.2, 3] } },
    color: { size: 3 },
  },
  wgsl: Space.wgsl`
    let seed = u32(params.seed);
    let r = 3.0 * sqrt(random(input.index, seed));
    let a = random(input.index, seed + 1u) * 6.2831853 + params.time / (0.4 + r);
    output.position = vec3f(cos(a) * r, 0.4 * random(input.index, seed + 2u) - 0.2, sin(a) * r);
    output.color = vec3f(1.0, 0.6 + 0.4 * r / 3.0, 0.3);`,
})

const h = Space.tags
export const galaxy = (time: number) => {
  const swirl = Swirl.with({ time, seed: 5, count: 1_000_000 })
  return h.points.geometry({ positions: swirl.position, colors: swirl.color, diameter: 0.01 })
}
```

`Space.compute` runs its WGSL block once for each element at each shutter sample. The block reads `input.index`, `input.count`, `params` and `attributes`, and writes each `output.NAME`, which starts at zero; sizes 1 to 4 are `f32` to `vec4f`. `random(index, seed)` gives a number from 0 up to 1, the same on every run, for two `u32`s. Nothing carries between samples, so any frame draws the same alone.

`.with(values)` takes the params, attributes, inputs and `count` in one object, and returns a `Space.Computed` for each output. Give it to `h.points.geometry` as `positions`, `colors`, `diameters` or `opacities`, to a `Space.shader` instance attribute (each element is a copy), to another program's attribute, or to `h.instances.placements` (see [Copies and levels of detail](/docs/3d/instances)). A run with attributes takes its count from them. The same program with the same values runs once a sample, however many things read it.

:::Callout{tone="warning"}
Give `bounds` to every output that places or sizes things, such as a cloud's `positions`: Space culls, sorts and fits shadows by them. Give the corners as numbers or as a function of the params. A shader's vertex block sees them in `maxDisplacement`.
:::

## State that carries from one step to the next

Where a bouncing drop is depends on where it was. `Space.simulation` declares the state each element carries, its first state and how to make the next:

```ts
import { Film, Space, Video } from "corte-video"
import { Effect, Schema } from "effect"

const Fall = Space.simulation("Fall", {
  params: Schema.Struct({ seed: Schema.Finite }),
  state: {
    position: { size: 3, bounds: { low: [-4, 0, -4], high: [4, 6, 4] } },
    velocity: { size: 3 },
  },
  init: Space.wgsl`
    let s = u32(params.seed);
    output.position = vec3f(random(input.index, s) * 8.0 - 4.0, 2.0 + 4.0 * random(input.index, s + 1u), 0.0);`,
  update: Space.wgsl`
    output.velocity = state.velocity - vec3f(0.0, 9.8, 0.0) * input.deltaTime;
    output.position = state.position + output.velocity * input.deltaTime;
    if (output.position.y < 0.0) {
      output.position.y = -output.position.y;
      output.velocity.y = -0.7 * output.velocity.y;
    }
    output.position = clamp(output.position, vec3f(-4.0, 0.0, -4.0), vec3f(4.0, 6.0, 4.0));`,
})

const Balls = (fall: Space.Simulation<{ position: 3; velocity: 3 }>) =>
  Space.view({
    name: "Balls",
    reads: { time: Video.Time },
    view: (h) =>
      h.world
        .camera({ position: [0, 3, 12], target: [0, 2, 0], projection: { kind: "perspective", fov: 40 } })
        .children(h.points.geometry({ positions: Space.sample(fall, h.reads.time).position, diameter: 0.1 })),
  })

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const fall = yield* Fall.simulate({ seed: 3, count: 2_000, rate: 120, length: "8 seconds" })
      const View = Balls(fall)
      // The shot lasts as long as the simulation runs.
      yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(View(h, {})) }), Film.until(fall.end))
    }),
})
```

Run it in the timeline with `.simulate`, as `Physics.simulate` is, with the params, `count`, step `rate` and `length`. `Space.sample(run, time)` gives a `Space.Computed` for each field at that moment. Past its `end` a run holds its last step, so time the shot with `Film.until(fall.end)`.

`init` writes `output`, which starts at zero. `update` writes `output`, which starts as `state`, the last state, and `stateAt(i)` reads any element's last state without races. Both read `input.index`, `input.count`, `input.step`, `input.time` (seconds from the start), `input.deltaTime`, `params` and `attributes`. Step n is always `update` applied n times to `init`, so frame 500 draws the same alone or after any other.

Between steps each field blends in a straight line. To keep a jump, such as a drop that starts again at the top, give a `between` block that writes `output` from `before`, `after` and `input.toward`.

A param is a value, or a function of each step's moment, so the function that draws an umbrella can move the one the rain hits. Its `now.age` counts from the run's start and `now.fps` is the step rate, so match the picture on `now.at` or on marks. Attributes are arrays, one row an element. Grids and lists, such as a path, are read through a `Space.input` and given as a `Space.grid` or `Space.list` to `.simulate` (see [Programmable materials](/docs/3d/custom-materials)).

## Several calculations in one step

A bead in a cord needs where its neighbours ended up after each correction. Give `update` a function that connects `Space.compute` calls, and the GPU runs them in order every step. Here four passes smooth a row of heights:

```ts
import { Space } from "corte-video"

const row = Space.input.list("row")
const Smooth = Space.compute("Smooth", {
  attributes: { height: { size: 1 } },
  outputs: { height: { size: 1 } },
  wgsl: Space.wgsl`
    let i = input.index;
    output.height = attributes.height;
    if (i > 0u && i + 1u < input.count) {
      let average = 0.5 * (${row.load}(i - 1u) + ${row.load}(i + 1u));
      output.height = mix(attributes.height, average, 0.4);
    }`,
})

export const Ripple = Space.simulation("Ripple", {
  state: { height: { size: 1 }, velocity: { size: 1 } },
  init: Space.wgsl`output.height = random(input.index, 3u);`,
  update: ({ state, deltaTime }) => {
    let height = state.height
    for (let i = 0; i < 4; i++) height = Smooth.with({ height, row: height }).height
    return { height, velocity: Space.wgsl`(${height} - ${state.height}) / ${deltaTime}` }
  },
})
```

Space calls the function once, when you define the simulation. Each call finishes for every element before the next reads it, and all the passes take one step on the clock. Reusing a result shares its calculation; calling a program again makes another.

Return a column or a WGSL expression for each field, here the smoothed height and the velocity worked out from the old one. Expressions cost no extra pass. Only the returned fields reach `between`, `Space.sample` and saved states.

- An expression is one line with no trailing semicolon, checked against the field's size. A fragment inserts its text as is, so put parentheses round a sum before you multiply it.
- `step` and `count` are `u32`, `time` and `deltaTime` are `f32`. At `rate: 120`, `time` reaches one second at step 120, whatever the video's frame rate.
- Pass `state` and `attributes` columns as a call's attributes. A list input takes a whole column, even from a call of another `count`.
- `params`, `deltaTime`, `time`, `step` and `count` are symbolic: do their arithmetic in WGSL. For a fixed count, use `count: elements(256)` from the update's argument. A call without attributes that makes a returned column takes the simulation's `count`.
- Give outside inputs, moving obstacles included, to `.simulate`. When a loop's correction adds an input, start its variable with the first correction so its type includes the input.

`examples/features/Cord.ts` in the repository moves a cord this way.

## Particles close enough to interact

A flock steers by its neighbours: each bird averages its velocity with the birds within two units. `Space.input.neighbors` gives a `Space.compute` inside a simulation update a loop over the rows near each one. Bind it to a column of 3D positions.

```ts
import { Space } from "corte-video"

const near = Space.input.neighbors("near", { radius: 2 })
const speeds = Space.input.list("speeds", { size: 3 })
const Align = Space.compute("Align", {
  outputs: { velocity: { size: 3 } },
  wgsl: Space.wgsl`
    var sum = ${speeds.load}(input.index);
    var n = 1.0;
    ${near.forEach(({ index }) => Space.wgsl`
      sum += ${speeds.load}(${index});
      n += 1.0;`)}
    output.velocity = sum / n;`,
})

export const Flock = Space.simulation("Flock", {
  state: { position: { size: 3 }, velocity: { size: 3 } },
  init: Space.wgsl`
    output.position = vec3f(f32(input.index), 0.0, 0.0);
    output.velocity = vec3f(0.0, random(input.index, 42u), 0.0);`,
  update: ({ state, deltaTime }) => {
    const { velocity } = Align.with({ near: state.position, speeds: state.velocity })
    return {
      position: Space.wgsl`${state.position} + ${velocity} * ${deltaTime}`,
      velocity,
    }
  },
})
```

The callback writes the loop's body once. On the GPU the loop visits every other row within the radius once, rows at the same position and exactly on the boundary included, and a bird alone keeps its velocity. Each visit gives the neighbour's original `index`, the `offset` from this row to it and `distanceSquared`. Use `continue` to skip a row and `break` to stop.

- Rows come in cell order, then by index within a cell, so the first isn't always the nearest.
- A dense cluster costs work in proportion to the square of how many are in it.
- Bind `near` to a predicted position column to ask about the prediction. Calls in one step that ask about the same column and radius share one index.

## Moving quantities between particles and a grid

`Space.transfer` spreads what particles carry onto a grid and reads the grid back at their positions. Here each particle deposits its mass and momentum, a call works out a velocity per cell, and the particles sample it back, so heavier particles count for more. The same pattern mixes dye or heat.

```ts
import { Space } from "corte-video"

const Velocity = Space.compute("Velocity", {
  attributes: { mass: { size: 1 }, momentum: { size: 3 } },
  outputs: { velocity: { size: 3 } },
  wgsl: Space.wgsl`
    if (attributes.mass > 0.0) {
      output.velocity = attributes.momentum / attributes.mass;
    }`,
})

export const Flow = Space.simulation("Flow", {
  attributes: { mass: { size: 1 } },
  state: {
    position: { size: 3, bounds: { low: [0, 0, 0], high: [1, 1, 1] } },
    velocity: { size: 3 },
  },
  init: Space.wgsl`
    let side = f32(input.index % 2u) * 2.0 - 1.0;
    output.position = vec3f(0.5 + side * 0.005, 0.5, 0.5);
    output.velocity = vec3f(-side * 0.1, 0.0, 0.0);`,
  update: ({ state, attributes, deltaTime }) => {
    const links = Space.transfer(state.position, {
      cells: [64, 64, 64], low: [0, 0, 0], high: [1, 1, 1], kernel: "quadratic",
    })
    const grid = links.toGrid({
      mass: attributes.mass,
      momentum: { size: 3, value: Space.wgsl`${attributes.mass} * ${state.velocity}` },
    })
    const { velocity } = links.toParticles(Velocity.with(grid))
    return {
      position: Space.wgsl`${state.position} + ${velocity} * ${deltaTime}`,
      velocity,
    }
  },
})

export const flow = Flow.simulate({ mass: [1, 3], rate: 60, length: "1 second" })
```

`toGrid` sums every particle's share into each cell and leaves empty cells at zero. `toParticles` reads the grid back in the particles' order. Each share is weighted over the 3 × 3 × 3 cells round the particle, the weights summing to one, so a round trip smooths a field. This exchanges velocity only: a fluid also needs its inner forces and walls.

- Give a column, or a WGSL expression with its `size`. In it, `links.offset` is the cell's centre minus the particle's position and `links.cellSize` the cell's three widths, in scene units.
- A compute that takes a grid's columns as attributes runs once per cell, x fastest. Give it columns of grids with the same bounds and cells.
- Give at least three cells on each axis and keep particles one cell inside the box: eight cells from 0 to 8 hold positions from 1 up to 7. A particle that crosses fails the frame, naming the step, the particle and the axis.
- A transfer lives inside one update. Deposits from the same positions onto the same grid share an index.

## A moving obstacle from the parts you draw

Drops that hit a turning cup need how far each one is from it. `Space.distanceField` measures a closed part once, and the simulation moves it:

```ts
import { Space } from "corte-video"
import { Context, Effect, Layer } from "effect"

const wall = Space.input.distance("wall")
const Drop = Space.simulation("Drop", {
  state: { position: { size: 3 }, velocity: { size: 3 } },
  init: Space.wgsl`output.position = vec3f(0.1, 0.5, 0.0);`,
  update: Space.wgsl`
    output.velocity.y -= 9.8 * input.deltaTime;
    output.position += output.velocity * input.deltaTime;
    let hit = ${wall.sample}(output.position);
    if (hit.valid && hit.distance < 0.02) {
      output.position += (0.02 - hit.distance) * hit.normal;
      let approach = dot(output.velocity - hit.velocity, hit.normal);
      output.velocity -= min(0.0, approach) * hit.normal;
    }`,
})

const shelf = Space.tags.box.scale([1, 0.1, 1])
class Shelf extends Context.Service<Shelf, Space.DistanceField>()("Shelf") {}
export const layer = Layer.effect(Shelf, Space.distanceField(shelf, { cellSize: 0.01, margin: 0.04 }))

// Give the film Film.provide(layer) and run this in its timeline.
export const drop = Effect.gen(function* () {
  const field = yield* Shelf
  return yield* Drop.simulate({
    count: 1, rate: 120, length: "1 second",
    wall: { field, placement: (now) => ({ rotation: [0, 0, 15 * now.age] }) },
  })
})
```

`Space.distanceField` loads a solid kernel, so it's an Effect: make it a layer and `Film.provide` it. Keep the scale in the part and give the simulation its position and rotation as `placement`, which can place the drawn part too. `cellSize` must resolve the thinnest wall; if it doesn't, the preparation fails and suggests a smaller one. `margin` grows the box by at least that and two cells: cover the particle's radius. Distance is negative inside a solid, so join a cup's inner and outer walls at the rim. Overlapping parts are measured as their union.

Only `update` reads a moving field. Test `valid` first: it's false outside the box. `normal` points out of the solid and `velocity` is how that point moved over the step, in world coordinates. Choose a step short enough that a drop can't jump through a wall. For a field that doesn't move, read it as a three-dimensional `Space.input.grid`.

## Checking it

A mistake in a block fails the frame and names its line; a simulation's bad options fail in the timeline. The GPU counts elements whose output or state isn't finite or leaves its bounds, and points whose color, diameter or opacity is out of range: the frame fails with the program, the field, the step and the count.

`corte frame --json` lists each run under `computes` with its count, inputs, bytes and bounds. A `simulation` adds its rate and the step read, `graph.calls` for a connected `update` (each call's `neighbors` and transfers, and an equal `indexPass` where calls shared an index), and `distanceFields` with each field's size, spacing and `pose`, three rows that take a local point into the world. In the repository, `examples/features/Compute.ts` draws a million birds over grass a computed wind bends, and `examples/features/Rain.ts` rain off a moving umbrella.

## Limits

`Space.compute` takes up to four attributes and four outputs, six together, and 4,194,304 elements a run. `Space.simulation` takes up to eight state fields, three attributes and 10,000 steps a second. It keeps a state every so many steps, up to 128 MiB a run, so a seek back steps from the nearest. A `stateAt` past the last element fails the frames from that step on.
