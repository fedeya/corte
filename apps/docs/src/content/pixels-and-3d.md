---
title: Pixels and 3D
summary: Pixels drawn by code, SkSL shaders, and 3D worlds with meshes, materials, lights, shadows, textures, models from files and motion blur.
order: 3.5
---

Shapes, text and pictures cover most frames. When you need pixels no shape makes, such as noise, a plot of a million points or a 3D world, use a **source of pixels**: code that fills a canvas, shown in the frame like an image.

## Sources of pixels

`Pixels.source` takes a name, a Schema for its params and a `draw` function. `draw` fills a canvas of straight RGBA, as many pixels across as the frame shows. Use the source directly with `h.pixels`. The first frame that uses it gets it ready once for that film, including when it first appears in a nest or transition. With no geometry, it fills the room it is given: here, the whole frame.

```ts
import { Schema } from "effect"
import { Film, Pixels, Video } from "corte-video"

const Rings = Pixels.source("Rings", {
  params: Schema.Struct({ phase: Schema.Finite }),
  draw: ({ width, height, rgba }, { phase }) => {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const ring = Math.sin(Math.hypot(x - width / 2, y - height / 2) / 8 - phase) > 0 ? 255 : 0
        rgba.set([ring, ring, ring, 255], (y * width + x) * 4)
      }
    }
  },
})

const Hypnosis = Video.view({
  name: "Hypnosis",
  reads: { time: Video.Time },
  view: (h) => h.pixels.source(Rings.with({ phase: h.reads.time.age * 3 })),
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Hypnosis, { length: "4 seconds" }),
  }),
)
```

`draw` must be a pure function of the canvas and the params, so a frame always draws the same. For pixels that move, pass the frame (or anything derived from it) as a param.

A source that needs something first, such as a table read from a file, a model, or a service the film provides with `Film.provide`, gets it with `load: Pixels.load(data, effect)`. For every source or filter with a load, use `yield* Terrain.prepare` in the timeline. The film then knows its errors and services. The load runs once for the preparation, even if the timeline runs again. It returns data in the form the Schema `data` encodes to, `data` decodes it, and `draw` is given what it decoded after its inputs:

```ts
import { Effect, FileSystem, Schema } from "effect"
import { SharedMemory } from "effect/workers"
import { Film, Pixels, Video } from "corte-video"

// A height map read from a file once, drawn as gray, `rise` lifting it. In shared memory, every
// thread of a render reads the one copy.
export const Terrain = Pixels.source("Terrain", {
  params: Schema.Struct({ rise: Schema.Finite }),
  load: Pixels.load(
    Schema.Struct({ heights: SharedMemory.schema(Uint8Array) }),
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const read = yield* fs.readFile(new URL("./heights.raw", import.meta.url).pathname)
      const heights = SharedMemory.make(Uint8Array, read.length)
      heights.set(read)
      return { heights }
    }),
  ),
  draw: ({ width, height, rgba }, { rise }, _inputs, { heights }) => {
    for (let at = 0; at < width * height; at++) {
      const shade = Math.min(255, (heights[at % heights.length] ?? 0) + rise)
      rgba.set([shade, shade, shade, 255], at * 4)
    }
  },
})

export const terrain = Film.make({
  video: { width: 640, height: 360, fps: 30 },
  timeline: () => Effect.gen(function* () {
    const ground = yield* Terrain.prepare
    const Hills = Video.view({
      name: "Hills",
      view: (h) => h.pixels.source(ground.with({ rise: 32 })),
    })
    yield* Film.shot(Hills, { length: "1 second" })
  }),
})
```

When a source takes a while to draw, `corte render` draws it on threads of its own, one for each frame it draws at once, so a source in TypeScript uses every core; `--json` counts its frames there in `sourcesOnThreads`. The effect runs only on the render's own thread: each thread loads the film's file again, finds the unique definition made at module scope, and is sent the data once. The film's services are never built on a thread. Every thread, the render's own included, decodes the same data with `data`, so every draw is given the same, and a decode can build what isn't data, such as a lookup structure, on each thread; data that doesn't decode fails the preparation with an `InvalidDataError`. Each thread gets a copy of the data, except typed arrays described with `SharedMemory.schema`, which every thread shares. So `draw` reads only its canvas, params, inputs and data: a seed the file picks with `Math.random()` as it loads, or a value the film changes later, is another on each thread. Take randomness from `Animation.random(seed, ...keys)`, with the seed as a param. A source a thread can't draw draws on the render's main thread, and `--json` names it in `sourcesOnMainThread` with a `reason` and a `message`.

A source draws only as many pixels as its box covers in the frame. `.style({ resolution, sampling: "pixelated" })` draws fewer and scales them up as squares. Inside a layer, a source draws at the layer's resolution, and the layer's filters apply to it: a 3D world in one bit is a source inside a dithered layer, its world with `antialias: false` so its edges step like the layer's pixels.

## Filters of your own

A layer's `filters` take corte's own, such as `Filters.Dither`, and yours. `Pixels.filter` is written like a source, but it draws a layer anew: its canvas starts as a copy of the layer's pixels, and it gets the layer as it drew too, to read from. The canvas holds what the frame shows of the layer, so `canvas.box` says where the layer's box is in it, and `canvas.scale` how many pixels a unit of the layer is. Measure from them and what the filter draws stays on the layer as it moves, scales and runs off the frame:

```ts
import { Effect, Schema } from "effect"
import { Film, Filters, Pixels, Video } from "corte-video"

// A vignette: the layer darker toward the edges of its box, wherever it is.
const Vignette = Pixels.filter("Vignette", {
  params: Schema.Struct({ amount: Schema.Finite }),
  draw: ({ width, height, rgba, box }, { amount }) => {
    const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const far = Math.hypot((x - middle.x) / box.width, (y - middle.y) / box.height) * 2
        const shade = 1 - amount * Math.min(1, far * far)
        const at = (y * width + x) * 4
        for (let channel = at; channel < at + 3; channel++) rgba[channel] = (rgba[channel] ?? 0) * shade
      }
    }
  },
})

const Postcard = Video.view({
  name: "Postcard",
  reads: { time: Video.Time },
  view: (h) =>
    h.layer
      .geometry({ at: { x: 160 + h.reads.time.age * 120, y: 160 }, width: 640, height: 400 })
      .style({
        fill: "#E8D5B0",
        filters: [
          // New grain every two frames: the seed is the frame a hold on twos began on.
          Filters.Grain.with({ amount: 0.08, size: 2, seed: Video.frame(Video.posterize(h.reads.time, { frames: 2 })) }),
          Vignette.with({ amount: 0.6 }),
        ],
      })
      .children(h.label.geometry({ align: "center" }).style({ fontSize: 72, fill: "#3A2A1A" }).children("Greetings")),
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Postcard, Effect.void, { length: "4 seconds" }),
  }),
)
```

Look up the JavaScript callback with `corte docs Pixels.filter.options.draw`. Use `Vignette.with(params)` alongside `Filters.Grain.with(params)`. It draws where a source draws, on threads when it's slow, with the same rules for `draw` and `load`: its `draw` is given the layer after its params, and what it loaded last. A filter that reads pixels around the one it writes, such as a blur or a smear, says how far with `reach: (params) => units`: the layer is then drawn that much past what the frame shows, so what it reads at the frame's edge is the layer. The reaches of a layer's filters add up.

## Shaders

Write a `Pixels.sksl` template in `Pixels.source` or `Pixels.filter`. Both define `half4 main(float2 p)` and return premultiplied RGBA. A source measures `p` in raster pixels from the top left of `canvasSize`. A filter measures it in the layer’s local units, the same units as `layerSize` and `reach`. Read the preceding pass with `layer.eval(p)`. Look up the shader option with `corte docs Pixels.source.options.sksl`.

Make an input once beside the program. Interpolate its reads in the template and give `.with` one object containing the parameters and all drawings and data the program reads. Each drawing fills the source's box. A view inside reads that box through `Video.Size`. Changing `resolution` changes how many pixels the shader samples while keeping text and layout in place. If the same view draws a source more than once with the same input names, give each instance a distinct key with `h.pixels.key("left").source(...)`. The key stays with that instance when the drawings move. This shader melts a title.

```ts
import { Schema } from "effect"
import { Pixels, Scene, Video } from "corte-video"

const picture = Pixels.input.picture("picture")
export const Melt = Pixels.source("Melt", {
  params: Schema.Struct({ t: Schema.Finite, drip: Schema.Finite, tint: Scene.Color }),
  sksl: Pixels.sksl`
  half4 main(float2 p) {
    float2 uv = p / canvasSize;
    float fall = drip * (0.5 + 0.5 * sin(uv.x * 40.0 + t)) * uv.y;
    half4 seen = ${picture.sample}(float2(uv.x, uv.y - fall));
    return half4(seen.rgb * half3(tint), seen.a);
  }`,
})

export const Melting = Video.view({
  name: "Melting",
  reads: { time: Video.Time },
  view: (h) =>
    h.pixels
      .source(Melt.with({ t: h.reads.time.age, drip: 0.2, tint: "#FFD0F0",
        picture: h.label.geometry({ align: "center" }).style({ fontSize: 200, fill: "#FFFFFF" }).children("MELT"),
      }))
      .geometry({ width: "fill", height: "fill" }),
})
```

- Corte declares one uniform per parameter. Use `Schema.Finite` for a `float` and `Schema.Int` or `Schema.Boolean` for an `int` (1 for true, 0 for false). A color uses `float3` for RGB. A tuple gives a vector such as `float2` or `int3`. A square tuple of tuples gives a `float2x2`, `float3x3` or `float4x4` matrix, one column per inner tuple.
- `${picture.sample}(uv)` reads a drawing from 0 to 1 on each axis. `${picture.cells}()` returns its pixel dimensions and `${picture.load}(int2(x, y))` reads one pixel by index. Pass `Video.texture(size, drawing)` for an independent size.

A shader that fails to compile reports its name and line when the film first uses it. Skia draws shaders on GPU or CPU, according to the rasterizer selected for the film. A 3D source opens its device on first use.

### Shared functions, lists and grids

A `Pixels.declare` template defines one function. Each shader gets one copy of every function it calls, even through other functions. Here the filter needs a drawing and a list because `glow` reads both. Adding another point changes the list alone.

```ts
import { Pixels, Video } from "corte-video"

const mask = Pixels.input.picture("mask")
const points = Pixels.input.list("points", { size: 2, max: 16 })
const glow = Pixels.declare`float glow(float2 uv) {
  float light = 0.0;
  for (int i = 0; i < ${points.max}; ++i) {
    if (i < ${points.count}()) {
      light += exp(-40.0 * distance(uv, ${points.load}(i)));
    }
  }
  return light * ${mask.sample}(uv).a;
}`
const Shine = Pixels.filter("Shine", {
  sksl: Pixels.sksl`half4 main(float2 p) {
    half4 c = layer.eval(p);
    return half4(mix(c.rgb, half3(c.a), half(min(1.0, ${glow}(p / layerSize)))), c.a);
  }`,
})

export const Light = Video.view({
  name: "Light",
  view: (h) => h.layer.style({
    fill: "#183355",
    filters: [Shine.with({
      mask: h.ellipse.style({ fill: "white" }),
      points: Pixels.list([0.3, 0.5, 0.7, 0.5], { size: 2 }),
    })],
  }),
})
```

SkSL loops need a constant bound. `${points.max}` supplies it. The count can change each frame, down to zero. Out-of-range loads return zero. More entries than `max` fail the frame with both lengths. `corte frame --json` shows the count in `pixelPrograms`.

For a curve, make `Pixels.input.grid("curve", { dimensions: 1 })` and give it `Pixels.grid([0, 0.7, 1], { cells: [3], low: [0], high: [1], at: "corners" })`. A 2D field uses two axes, x fastest. `sample` blends across the box and `load` reads one cell. Values sit at cell centers by default. Use `edge: "repeat"` or `"zero"` on a picture or grid input to change the default clamp. Lists and grids hold one to four floats per entry and up to 8192 entries per axis. Skia samples raw float32 images without color conversion. Sampling can have half precision on the GPU.

Keep a list or grid that stays the same outside the view and reuse it across frames. Corte takes a snapshot of the numbers at construction. Treat that snapshot as immutable. Skia receives the packed floats directly and shares a buffer across reads in the same frame. The scene JSON keeps the shape and a key for the contents. If you save the scene separately from the film, keep the numeric data too and supply it again with `.with` when drawing.

## 3D

Use `Space.view` to define a component that draws a part or a whole world with a camera. Place that world in a video with `h.space`. The GPU handles light, shadows, fog, focus and motion blur.

```ts
import { GoogleFonts, Space, Video } from "corte-video"
import { Schema } from "effect"

const font = GoogleFonts.Bungee()
const Sign = Space.view({
  name: "Sign",
  props: Schema.Struct({ title: Schema.String }),
  view: h => h.group(
    h.text.geometry({ font, depth: 0.2 }).material({ color: "gold" }).children(h.props.title),
    h.box.geometry({ width: 5, height: 0.2 }).position([0, -0.2, 0]),
  ),
})
const Street = Space.view({
  name: "Street",
  view: h => h.world.camera({ position: [0, 0, 8], projection: { kind: "perspective", fov: 42 } })
    .children(Sign(h, { props: { title: "OPEN" } })),
})
export const Shot = Video.view({ name: "Shot", view: h => h.space(Street(h, {})) })
```

The letters use the same `Assets.font` or `GoogleFonts` face as a 2D label. They are centered horizontally, with the baseline at y = 0 and one world unit per em. The default depth is 0.2. Use `spacing` to add space between letters in ems. An empty or blank string draws nothing.

Use `h.box`, `h.plane`, `h.sphere` and `h.cylinder` as they are or set their dimensions with `.geometry(...)`. Give `h.lathe`, `h.extrude`, `h.tube`, `h.sweep` and `h.loft` their profile, shape, points or sections in `.geometry(...)`. Each call replaces the geometry settings. Moving or repainting a shape reuses the same mesh. Run `corte frame Film.ts --at 0 --json` to read each shape's path, kind and copy count, the words and font of solid text, and each drawing a surface is painted with: its size and the things it shows on. These describe the tree before camera clipping.

### Points, sprites and trails

A sprite keeps facing the camera, including in a reflection or a second camera's pass.
Use a rectangle for a label or an image and a circle for a point. For thousands of points
with no node each, use a [point cloud](#point-clouds-from-arrays). Both default to one world
unit. Moving a sprite away from a perspective camera makes it smaller. Group rotation moves
the centers. Use `.roll(15)` to turn the picture counterclockwise by 15 degrees. Each enclosing
instance adds its own `spriteRoll` in degrees.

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

A ribbon connects two or more local positions in order. Supply a route directly, or sample
an object's flight to make a trail. Build the path from film time so a seek or a shutter
sample produces the same trail as playing from the beginning.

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

Each point can override the full `width` in local units (zero makes a tip), multiply the
material by a `tint` and set `opacity`. These values interpolate along the strip. Texture U runs
across the width and V follows distance along the local path from 0 to 1. Vertex attributes
use two vertices per point, first U = 0, then U = 1. Paths with the same point count reuse
the same mesh.

Sprites and ribbons respect depth and receive light. They do not cast shadows. Transparent
ribbons sort as whole objects. Split crossing paths into separate ribbons if the order matters.
In `corte frame --json`, look under `shapes` for the sprite shape, ribbon point count and
number of copies before clipping.

### Particles from a moving source

`Animation.emit` gives each birth an id and two clocks. `Space.particles` samples the
launch at `born` and advances it by `life.age` seconds. A wheel can turn after throwing
water without dragging the drops along. Keep the batch in a stationary group and supply
the wheel's position and rotation at birth.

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

The source can also be a box with full dimensions, as in `from: { box: [8, 0, 4] }` for
rain across a rectangle, or a mesh surface. A surface uses the area of each triangle
in the supplied mesh. To launch along its local face normals, use the sampled normal.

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

Velocity uses local units per second. The launch transform also turns and scales velocity.
Add any speed inherited from the source explicitly. The cone angle runs from the velocity
axis to the edge, in degrees. Acceleration is constant in the batch's axes. The plane's
normal points into the allowed half-space. At contact, `"kill"` removes the drop, `"stop"`
holds it at the hit and `"bounce"` returns the specified fraction of its normal speed.
Tangential motion continues through a bounce. Sampling a later time skips earlier impacts.

`Space.streak` projects instantaneous travel for each camera and reflection. It adds that
length to the sprite's width, centered on the current position. Use shutter samples for
curved paths or camera motion. Under `shapes` in `corte frame --json`, `travel` reports the
count and range of added widths in scene units before clipping, per view. The main view
has no `pass` name. A sprite inherits the nearest supplied `spriteTravel` in nested
batches. Set it to `[0, 0, 0]` to clear it.

### Bodies that fall, hit and stack

Wrap the parts that move together in `h.rigidBody`. Space uses their geometry for collisions.
Run `Physics.simulate` in the timeline at the moment the action starts. [Rapier](https://rapier.rs)
steps at a fixed rate and records the motion. Any camera can draw the same action with
`Physics.at`, even if the shot starts halfway through the fall. Give a body a name to follow it
in world coordinates with `Physics.follow`.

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

Bodies are dynamic by default. Use `.type("fixed")` for floors and walls. For a paddle or a hand
that pushes other bodies, use `.type("kinematic").placement(now => ({ position: ... }))`.
Set friction and bounce on the body. Dynamic bodies also accept density, drag, velocity, spin and pushes.

A body with several meshes has several collision shapes that move as one. Boxes, spheres and
cylinders use their dimensions. Other meshes use their convex hull, or their triangles for a
fixed body. To give a detailed model a simpler shape, use `.collider({ kind: "sphere", radius: 1 })`
or pass an array of shapes with local positions and rotations. Use an explicit collider for a
child view whose geometry is only available when drawing. Put uneven scales inside the body.
For a simulation without drawings, pass `bodies` in place of `scene` and read named poses with
`Physics.at` for use with `.placement`.

`contacts` lists the moments when two bodies start touching, in order. Each hit's `speed` measures
how fast they met along the contact normal, including rotation. A swinging door can land a hard
hit even when its hinge stays still. Use that speed to pick which impacts to play and how loud
to make them. If all the dynamic bodies come to rest before `end`, `settled` gives you the moment
to time the end of the shot.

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

Each render process runs the simulation when it prepares the timeline. Each recorded pose takes
28 bytes per body per step, including the initial pose. At 120 steps a second, ten seconds of
a hundred bodies take about 3.2 MiB for poses. Reading a frame only needs the two neighboring
steps. Run `bun benchmarks/physics.ts` in the repository to measure both costs on your machine.
Nothing is kept between runs, so an edit to the world always simulates again. There are no
locked axes, motors, springs or 2D bodies yet.

### Bodies held together

Put `h.joint` in a body to hold it to another body, named in `to`, or to the world when `to` is
left out. `anchor` is the point it's held at, a point of the body's own in the coordinates its
meshes are in. `.hinge` lets the body turn round `axis` and `.slide` lets it run along it, `axis`
also in the body's own axes. `.ball` lets it turn any way round the anchor, and `.weld` holds it
as it's placed. Two bodies a joint holds don't collide with each other. A body can hold several
joints, each with its own `name`.

Place the bodies at rest, joined: the other body's side is where the anchor is then. A hinge's
`angle` or a slide's `travel` opens the joint from there before the simulation starts, carrying
the body and whatever hangs from it, and its stops, `min` and `max`, count from the rest too:
degrees from -180 to 180 for a hinge, units for a slide. So a door placed closed and given
`angle: -30` starts ajar, and its stops still say where it's closed and how far it opens.

These joints are simulated: the bodies they hold swing, slide and stop as gravity, the bodies
they hit and their stops move them. For a part whose turn or run the film says at each moment,
a lid opened by a curve, use `.hinge` or `.slide` on a Space part instead.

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

`Physics.joint` finds a joint by its name and its kind: its body's name unless `name` says
otherwise, and `"hinge"`, `"slide"`, `"ball"` or `"weld"`. A name that isn't there, or a joint of
another kind, fails with `UnknownJoint`, which lists the ones there are. `at` gives where it is at
any moment: a hinge's `angle` and a slide's `travel` from the rest, the anchor's `position` in the
world, and `gap`, how far apart its two sides are where it holds them, about 0 while it holds. A
hinge's or a slide's `stops` lists each time it reached a stop, with the `end` it reached and how
fast it came in, in degrees or units a second. For a world given as `bodies`, give `joints` by name,
each with the `body` that holds it and the `to` it's held to, as contacts name them:
`{ body: "chain", index: 2 }`. Joints can't yet break, drive themselves with a motor, or act as
springs or ropes.

### Point clouds from arrays

`h.points` draws many points as one thing, from arrays, the way a Drei `<Points positions
colors sizes>` does. Each point is a disc facing every camera, or a square with
`shape: "square"`. The GPU reads the arrays as one buffer and expands each point itself, so a
point costs 32 bytes and no node, placement or JavaScript object of its own.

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

- `positions` holds x, y and z for each point, in the cloud's local units.
- `diameter` is every point's width in local units, 1 by default, as a sprite's is. Give
  `diameters` instead, one a point, for points of their own sizes. A perspective camera shows a
  far point smaller, and the cloud's `scale` scales the points with their spacing. There is no
  size in pixels: a point keeps its size in the world at any resolution.
- `colors` holds red, green and blue for each point, in linear light, as a mesh's vertex
  colors do: they multiply the material's `color`. Without them every point is white. Above 1,
  a color glows past white under `bloom`.
- `opacities` holds one opacity a point, from 0 to 1.
- `.material(...)` takes what a sprite's does: `unlit`, `color`, `opacity`, `emission`, a
  `texture` painted on each point's card, or a shader with instance attributes. As a sprite,
  a point is lit as a card facing the camera; give it `unlit: true` for flat colors.

A cloud holds what its arrays hold when `.geometry` is called. Change the points with new
arrays, or by writing into the same ones before the call: either way the frame shows what they
held, and the GPU receives only the 4 KiB pages of the buffer that changed. A cloud made once,
in a constant, is read once.

A cloud is a thing: place it, turn it, put it in a group or repeat it with `h.instances`, and
each copy draws all its points with the copy's tint and opacity. Points respect depth and the
camera's own facing in every pass. Discs and squares are solid; points that fade with
`opacities` or `opacity` blend, and the whole cloud sorts as one object, not point by point.
Points don't cast shadows. A cloud holds up to 4,194,304 points, and an empty one draws nothing.

The same `Space.particles` samples can be a cloud and streaked sprites at once:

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

In `corte frame --json`, a cloud is under `shapes` with its `count`, its narrowest and widest
`diameter`, whether it is `colored` and `faded`, the `low` and `high` corners of its points'
box, and the `bytes` of its buffer. A positions array of the wrong length, a color below 0 or an opacity above 1 fails
the frame with `h.points:` and what to give, naming the view.

### Numbers worked out on the GPU

To move a million birds every frame, give the GPU a rule for each bird. `Space.compute` runs
that rule once per element at each shutter sample, before drawing. Point clouds and shaders
consume the resulting columns directly on the GPU. JavaScript can supply just the time and a
seed. The renderer waits for the GPU to return validation counts each frame. The size of that
readback depends on the number of outputs and clouds, even when a cloud grows to a million points.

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

- The block reads `input.index`, from 0, and `input.count`, the program's `params` and its
  `attributes`, and writes each declared `output.NAME`, which starts at zero. Sizes 1 to 4 give
  `f32`, `vec2f`, `vec3f` or `vec4f`. `random(index, seed)` gives a number from 0 up to 1 for two
  `u32`s, the same on every run: give a whole seed.
- Nothing carries from one sample to the next. Give the time and a seed as parameters: the same
  values make the same elements on any frame, alone or in any order, and every camera, shadow and
  reflection of a sample reads what its runs wrote.
- `.with(values)` returns one `Space.Computed` per output, typed by its size. `values` holds the
  program's parameters, attributes and inputs, by name, and the run's `count`, in one object. Give it to `h.points.geometry` as `positions`, `colors`, `diameters` or `opacities`,
  beside arrays if you like, to a `Space.shader` instance attribute (a run's elements are copies,
  not a mesh's vertices), or to another program's attribute. A run with attributes takes its
  count from them; give `count` only to a run without any.
  The same program with the same values, count and attributes runs once a sample, however many
  things read it.
- An attribute takes an array, which the GPU receives once and then only where its numbers
  change, or another run's output with the same count.
- Declare `bounds` for an output that places or sizes things: Space culls, sorts and fits
  shadows by them, so a cloud's computed `positions` and `diameters` need them. Give the corners
  as numbers, or as a function of the parameters. A shader whose vertex block reads a computed
  attribute sees its two corners in `maxDisplacement`.
- The GPU counts every element whose output isn't a finite number or falls outside its bounds,
  and every point whose color, diameter or opacity is out of range. The frame then fails with the
  program, the output and how many elements, and a mistake in the block names its line.

Up to four attributes and four outputs, six together, and up to 4,194,304 elements a run. In
`corte frame` each run is listed once with its count, what it reads and the bytes and bounds of
what it writes, and a cloud says which of its columns are packed on the GPU and from where. Run
`corte frame examples/features/Compute.ts --at 3s --output flock.png` in the repository for a
million birds over a field of grass a computed wind bends. To place copies of a mesh from a run,
give its outputs to `h.instances.placements` as columns: see
[Copies placed on the GPU](#copies-placed-on-the-gpu).

### State that carries from one step to the next

Rain that bounces, sparks that scatter, a flock that steers by its neighbours: where each of
them is depends on where it was. `Space.simulation` declares the state each element carries and
how to make the first state and the next one. Run it
in the timeline, as `Animation.simulate` and `Physics.simulate` are run, and read it in a view with
`Space.sample`: one `Space.Computed` for each field of the state at the view's moment.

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

- `init` writes `output`, which starts at zero. `update` writes `output`, which starts at
  `state`, the element's last state, and can read any element's last state with `stateAt(i)`.
  An index past the last element fails the frames from the step that read it, naming the step.
  Each element writes only its own next state from the last one, so nothing races whatever it
  reads. Both read `input.index`, `input.count`, `input.step` (the step being written),
  `input.time` (its seconds since the start), `input.deltaTime` (seconds per step), `params` and
  `attributes`, as a compute block does.
- A block reads whole grids and lists of numbers, such as an obstacle's distance field or a
  path, by interpolating a `Space.input`'s reads. Give each a `Space.grid` or a `Space.list` in
  `.simulate`'s values, beside the parameters and attributes. The run reads them for its whole
  length. See [grids, lists and pictures](#grids-lists-and-pictures-a-program-reads).
- The state at step n is `update` applied n times to `init`, with nothing else entering. Frame
  500 is the same drawn alone, after every frame before it, after a later one, in parallel, or
  in a shutter's samples: the renderer steps forward from the nearest state it kept.
- A moment between two steps blends each field in a straight line, as `Animation.sample` does.
  Give a `between` block to keep a jump, such as a drop that started again at the top: it writes
  `output` from `before`, `after` and `input.toward`.
- A parameter is a value, or a function of each step's moment that gives it, sampled once a step
  in the timeline as Physics' moving bodies are: the same function that draws an umbrella can
  move the one the rain hits. Its
  `now.age` counts from the run's start and `now.fps` is the step rate, so write what has to
  match the picture on `now.at` or on marks. Attributes are arrays an element, and inputs are
  grids and lists, given once for the whole run.
- Read past its `end`, a run holds its last step: time the shot by it, `Film.until(rain.end)`,
  rather than writing its length twice.
- The GPU keeps each run once a process, whichever view reads it, and keeps its state every so
  many steps, up to 128 MiB a run and 1 GiB in all: a seek back steps from the nearest. A run is
  freed when the film's preparation ends. A state field that isn't finite, or leaves its bounds,
  fails the frame with the field and the step.

Up to eight state fields of 1 to 4 floats, three attributes, and 10,000 steps a second. A
mistake in the options or the parameters dies in the timeline, saying what to write. In
`corte frame` a run is listed under `computes` with its `simulation`: its rate, its last step, the
step read and the bytes of its state. Run `corte frame examples/features/Rain.ts --at 4s --output
rain.png` in the repository for rain that bounces off an umbrella crossing a street at night.

### Several calculations in one step

A bead in a cord needs to know where its neighbours ended up after each correction.
Give `update` a function that connects `Space.compute` calls. Space calls it once when
you define the simulation. The GPU runs the connected calculations for each physical
step. Here each pass smooths a row of heights while keeping the ends fixed.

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

Each call finishes for every element before the next one reads it. Reusing a result
shares its calculation. Calling the same program again makes a separate calculation.
The four passes take one step on the clock. The original `state.height` stays available,
and only the fields returned from `update` reach `between`, `Space.sample` and saved states.

Return a column or a WGSL expression for each field. Here `height` is the corrected
height and `state.height` is the old one. Their difference divided by the step
duration gives the velocity. The GPU evaluates all expressions together when it writes
the next state, so velocity needs no extra pass. You can also use expressions alone.

Interpolate a column to read this element. Write a single expression without a trailing
semicolon. The WGSL compiler checks it against the field's size. Nested WGSL fragments
insert their text directly, so put parentheses around a sum before multiplying it.
In WGSL, `step` and `count` are `u32`, while `time` and `deltaTime` are `f32`.
At `rate: 120`, `deltaTime` stays at 1/120 of a second and `time` reaches one second
at step 120, regardless of the video's frame rate.

- Bind `state` and `attributes` columns as attributes for one row per element. A list
  input accepts a whole column for indexed reads, even when the populations differ.
  For example, a program reading that list can have `count: 256` and then supply
  its output as a list to a program with the original population.
- Bind `params`, `deltaTime` (seconds per step), `time` (elapsed seconds), `step` (step number)
  and `count` as symbolic values. Do arithmetic in WGSL. For a call with a fixed count
  and no other symbolic arguments, use `count: elements(256)` from the update's argument.
  Return columns of the simulation's population. Use its `count` for a call without
  attributes that produces such a column.
- Give external inputs, including moving obstacles, to `.simulate`. TypeScript follows
  inputs through calls and nested WGSL expressions. When a correction adds
  an external input, initialize the loop variable with that first correction and
  repeat from iteration one so its type includes the input.
- In `corte frame --json`, `simulation.graph.calls` lists each program in order with
  its count and dependencies as zero-based positions in the list. `temporaryBytes`
  measures the working space shared by intermediate results. `stateBytes` measures
  a saved step. See `examples/features/Cord.ts` for a moving cord.

### Which particles are close enough to interact?

Use `Space.input.neighbors` in a `Space.compute` inside a simulation update. Bind it to a
column of 3D positions. For example, a flock can average the velocity of each bird with
the velocities of the birds within two units. An isolated bird keeps its velocity.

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

The callback writes a WGSL loop once. On the GPU the loop visits each other row
within the radius once, including rows at the same position and exactly on the
boundary. The radius and its square must be positive, finite, normal 32-bit floats.
The loop gives the original `index`, the `offset` from this row to its neighbor
and `distanceSquared`. Use `continue` to skip a row or `break` to stop. Visits follow
cell order and then ascending row index within each cell. The first row can be
farther away than a later one. A dense cluster can require work proportional to
the square of its population.

Bind `near` to a prediction's position column to query that prediction. Calculations
that query the same column and radius in a step share a spatial index. In
`simulation.graph.calls`, `neighbors` lists the input name, radius, column and
source (`state`, `attributes` or the producing call's index). Equal `indexPass`
values show where the GPU reused one index. Inspection describes the work
scheduled for a step. Actual neighbor counts depend on the positions at that step.

### Move quantities between particles and a grid

Use `Space.transfer` to distribute a particle's mass and momentum, calculate a
velocity per cell and sample those velocities back at the particle positions.
Dividing the total momentum by the total mass gives heavier particles more
influence. The same pattern can mix dyes, heat or other quantities.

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

Each transfer uses quadratic B-spline weights over a 3 × 3 × 3 neighborhood of
cell centers. The weights sum to one. `toGrid` sums all contributions and leaves
empty cells at zero. `toParticles` interpolates in the original row order. Applying
both operations smooths a field. The example above models velocity exchange.
A fluid solver also needs internal forces and boundary conditions.

- Give a column directly or specify `size` for a WGSL expression. In both directions
  `links.offset` is the cell center minus the particle position and `links.cellSize`
  holds the three cell widths, both in scene units. They are local to this transfer's
  expressions. The transfer applies the weight once to each expression.
- A compute with grid attributes keeps that grid. Use columns with matching bounds
  and dimensions even if two different grids hold the same number of cells.
  Indexed list reads can still come from another population. Grid rows run x fastest.
- Use at least three cells on each axis. Reserve one outer cell on each side.
  For example, eight cells from 0 to 8 support positions from 1 inclusive to 7
  exclusive. If a particle crosses that limit the frame reports the step, particle
  and axis. Expand the box or constrain the motion.
- Transfers live inside one update. Repeated deposits with the same positions
  and grid share an index. Inspect `simulation.graph.calls` for each direction,
  layout, cell size, row count and dependencies.

### A moving obstacle from the parts you draw

Bake a closed part once before the timeline starts. The solid kernel loads asynchronously,
so use `Film.provide` to prepare the field. Keep its scale in the part and give its position
and rotation to the simulation. The same movement can place the drawn part. In a hollow cup
the glass has negative distance and the empty space inside has positive distance. Join the
inner and outer walls at the rim. Overlapping closed parts are measured to their union.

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

`cellSize` controls the spacing of samples in the part's units. Choose it small enough to
resolve the thinnest wall. If a face lacks nearby samples on both sides, preparation fails
with a suggested smaller spacing. `margin` extends the box on every side by at least that
distance and at least two cells. Cover the particle radius even when refining the grid.

Only `update` can read a moving field. Test `valid` first. Outside the box or where the
gradient has no direction it is false. The outward normal and the velocity of the queried
point over the last step are in world coordinates. This reads one point. Choose a step
short enough that a drop cannot jump through a wall. For a static scalar read, give the
field directly to a three-dimensional `Space.input.grid`.

In `corte frame --json`, each simulation's `distanceFields` lists each input's name, grid
size, bytes, local bounds, spacing, margin and pose at the step read. The three rows of
four numbers in `pose` take a local point into the world.

### Drawing a surface from a field

An isosurface joins places where a number reaches a chosen value. These two drops
share one surface when they meet. Their field stays on the GPU, and the same
triangles draw in every camera, reflection and shadow of that shutter sample.

```ts
import { Space, Video } from "corte-video"

export const Pair = Space.view({
  name: "Pair",
  reads: { time: Video.Time },
  view: (h) => {
    const x = Math.cos(h.reads.time.age * 2)
    const points = Space.list([-x, 0, 0, x, 0, 0], { size: 3 })
    const field = Space.density(points, { radius: 0.75, cellSize: 0.04, particleVolume: 0.25 })
    const skin = Space.isosurface(field, { level: 0.5, inside: "above" })
    return h.mesh(skin).material({ color: "#8ED9E6", roughness: 0.18 })
  },
})
```

Each particle spreads its `particleVolume` in cubic world units over a sphere of
influence of radius `radius`. Contributions add, so nearby particles can bridge the
gap between them. The normalized Poly6 kernel gives a dimensionless field that can
exceed 1. Doubling the radius at fixed volume divides the peak of an isolated drop
by eight. Choose the visible boundary with `level`. To get a finer surface at the
same scale, reduce `cellSize`. Halving it takes about eight times as many samples.

The grid follows world multiples of `cellSize` and extends past the particles by
their radius plus one sample. An empty list gives a two-by-two-by-two grid of zeros.
For moving particles, give the position field `bounds` in the simulation's `state`
or the compute program's `outputs`. This lets the renderer size the grid without
reading positions back from the GPU.

```ts
import { Space, Video } from "corte-video"

export const fluidField = (run: Space.Simulation<{ position: 3 }, "position">, now: Video.Now) => {
  const points = Space.list(Space.sample(run, now).position, { size: 3 })
  return Space.density(points, { radius: 0.05, cellSize: 0.01, particleVolume: 0.02 ** 3 })
}
```

The result is a `Space.SampledGrid`, a `Space.Grid<3, 1>` with a uniform `cellSize`. A shader or another compute program can read the same
field with `Space.input.grid`. In `corte frame --json`, `computes` shows the upstream run,
the particle count, the density parameters and the output size. Keep position bounds tight. A field over
4,194,304 samples fails inspection with the requested dimensions and byte count.

Use `Space.field` to compose a shape directly. The following two lobes share one
surface. Vary their positions or rotations over time and sample the result at
whatever resolution the shot needs.

```ts
import { Space } from "corte-video"
import { Array, pipe } from "effect"

const F = Space.field
const lobes = [
  { position: [-0.35, 0, 0], radii: [1, 0.6, 0.8], rotation: [0, 0, 25] },
  { position: [0.35, 0, 0], radii: [1, 0.6, 0.8], rotation: [0, 0, -25] },
] as const
const shape = pipe(lobes, Array.map(F.ellipsoid), F.sumAll)
export const skin = pipe(shape, F.toGrid({ cellSize: 0.04 }), Space.isosurface({ level: 0.3, inside: "above" }))
```

`F.ball({ position, radius })` has equal radii. An ellipsoid rotates around x, y
and z in order, in degrees. The radii give the full reach of each contribution.
At distance `d` measured in radii the value is `strength × max(0, 1 − d²)⁴`.
Strength defaults to 1, so a single ball reaches 0.31640625 at half its radius.
A negative strength lowers the sum and can split a surface.

`F.sum(a, b)` combines two fields. `F.sumAll` takes an iterable. Both accept 3D
scalar grids, including `Space.density`. An aligned grid supplies its values directly.
Other grids interpolate within their box. All grids contribute zero outside it. Add fields whose numbers make sense together.
Summing two signed distances, for example, does not give the union of the shapes.

```ts
import { Space } from "corte-video"
import { pipe } from "effect"

const F = Space.field
const points = Space.list([0, 0, 0], { size: 3 })
const fluid = Space.density(points, { radius: 1, cellSize: 0.04, particleVolume: 0.5 })
const cut = F.plane({ position: [0, 0, 0], normal: [1, 0, 0], radius: 0.25, strength: -1 })
export const split = pipe(fluid, F.sum(cut), F.toGrid(fluid), Space.isosurface({ level: 0.5, inside: "above" }))
```

`F.toGrid(fluid)` reuses the corners and spacing of `fluid`. A plane reaches
`radius` to either side and extends forever along its face, so it needs a box.
You can also supply `{ low: [-1, -1, -1], high: [1, 1, 1], cellSize: 0.04 }`.
Each side must span a whole number of intervals. Without a box, `toGrid` covers
all finite sources, aligns the samples to world multiples of `cellSize` and adds
a layer of zeros. An empty sum then gives eight zeros. Use `Space.FiniteField`
for a helper that always allows automatic bounds and `Space.Field` if it may
include planes. The GPU adds the contributions in order in one sampling pass.
Look under `computes` in `corte frame --json` for counts by kind and the sampled box.

For a signed distance field, `h.mesh(Space.isosurface(wall))` draws its zero level with
negative distances inside. For any other scalar grid choose `level` and `inside` together.
Equality is outside. A field entirely on one side draws nothing. A surface that reaches the
last samples stays open there. Add samples outside the object to close it.

The renderer interpolates within six tetrahedra per cell, with a shared diagonal on each
face. Normals follow the gradient with the grid spacing on each axis taken into account.
Use position and normal for procedural shading. There are no texture coordinates or stable
vertex numbers. For CPU ray queries use the original mesh. In `corte frame --json`, `shapes`
reports the source, sample layout, box, level, interior and byte size of the field.

### Sharing models and pictures

Pass the model to `h.mesh`, and give a material its pictures directly. Use `Assets.model` for an OBJ, glTF or GLB model and `Assets.image` for an image file: the same value `h.image` draws flat. A film loads a resource on first use and shares it across components. Keep reusable meshes and pictures outside the view, and treat their buffers as immutable. To animate the geometry itself, use the shape builders in the tree.

A tube's radius and a sweep's scale are numbers in the tree. To vary them along a path, pass the mesh made by `Space.tube` or `Space.sweep` with a function to `h.mesh`.

```ts
import { Space, Video } from "corte-video"

import { Schema } from "effect"

const pawn = Space.lathe({
  profile: [
    [0, 0],
    [0.34, 0],
    [0.3, 0.12],
    [0.12, 0.52],
    [0.2, 0.58],
    [0.12, 0.86],
    [0, 0.9],
  ],
})


const Piece = Space.view({
  name: "Piece",
  props: Schema.Struct({ file: Schema.Finite, rank: Schema.Finite }),
  view: h => h.mesh(pawn).position([h.props.file, 0, h.props.rank]),
})

const Game = Space.view({
  name: "Game",
  reads: { time: Video.Time },
  view: h => {
    const angle = h.reads.time.age / 2
    return h.world
      .camera({
        position: [12 * Math.cos(angle), 10, 12 * Math.sin(angle)],
        projection: { kind: "orthographic", height: 9 },
      })
      .environment({ light: { direction: [-0.6, 1.4, 0.8], ambient: 0.1, shadow: { softness: 0.05 } } })
      .children(
        h.box.position([0, -0.1, 0]).scale([8, 0.2, 8]).material({ color: "#CBBFA9" }),
        Piece(h, { key: "white", props: { file: 0.5, rank: 2.5 } }),
        Piece(h, { key: "black", props: { file: -0.5, rank: -2.5 } }),
      )
  },
})

export const Chess = Video.view({
  name: "Chess",
  view: h => h.space(Game(h, {})).geometry({ width: "fill", height: "fill" }),
})
```

A world inside a group or a piece passed to `h.space` fails the type check. Give siblings of the same component distinct keys. Inside `Space.view`, use `h.mesh(pawn)`. Outside a spatial view, `Space.tags` provides the same builders for an inline world. Call `h.space(world)` first, then set the drawing's size, key or style.

```ts
import { Space, Video } from "corte-video"


export const Still = Video.view({
  name: "Still",
  view: h => h.space(
    Space.tags.world
      .camera({ position: [2, 2, 4], projection: { kind: "perspective", fov: 40 } })
      .children(Space.tags.box.material({ color: "#CB632B" })),
  ).geometry({ width: 320, height: 180 }),
})
```

| Mesh | Makes |
|---|---|
| `Space.box({ width, height, depth, radius })` | A box, with edges rounded to `radius` |
| `Space.plane({ width, height, repeat })` | A flat rectangle facing +z: a card, a poster, a floor |
| `Space.sphere({ radius })` | A sphere |
| `Space.cylinder({ radius, height })` | A cylinder |
| `Space.lathe({ profile })` | `[radius, height]` points turned around the y axis: chess pieces, vases |
| `Space.extrude({ shape, depth })` | A flat polygon of `[x, y]` points made solid: arrows, logos |
| `Space.tube({ points, radius, segments, up, closed, caps, repeat })` | A circle swept through 3D `points`, straight from each to the next and shaded smooth, its `radius` one for all or a function of how far along it is, 0 to 1, so it tapers: cables, rope, rails, a horn. `closed` makes a loop; otherwise its ends are capped unless `caps` is false. With `curve` in place of `points`, `up` and `closed`, along a `Space.curve` (see Curves) |
| `Space.sweep({ points, shape, scale, up, closed, caps, repeat })` | Any `[x, y]` polygon swept along `points` as a tube sweeps a circle, sharp where it turns more than 30° and smooth elsewhere: rails with an I-section, beams, mouldings. Or along a `curve` |
| `Space.curve(points, { closed, up, level })` | Not a mesh: a smooth curve through 3D points, for a tube or a sweep to follow and for `Space.onCurve` to place things on by distance (see Curves) |
| `Space.loft({ sections, closed, caps, repeat })` | Loops of 3D points joined section to section, each its own size and outline: a car's body, a forearm into a palm, a bottle from a square base to a round neck |
| `Space.thicken(mesh, { thickness, side, names })` | An open surface given a wall, with a rim along its open edges, so it's a closed solid: a housing, a hull, a cup's body. Returns a `Result` |
| `Space.combine(parts)` | Several meshes merged into one, so a crowd of a thousand characters is a thousand things, not a thousand times their parts |
| `Assets.model(path, { size })` | An OBJ, glTF or GLB file (see below) |

A tube is one mesh, however long, with no joints: a helix of track, a cable hung between two towers. It sits where its points are, straight from each to the next, so a smooth path through `points` takes many of them: three points make an elbow. For a smooth path through a few points, give it a `Space.curve` (see Curves).

```ts
import { Space } from "corte-video"

// Three turns of a spring, 60 points a turn.
export const spring = Space.tube({
  points: Array.from({ length: 181 }, (_, i) => {
    const angle = (i / 60) * Math.PI * 2
    return [Math.cos(angle), i / 120, Math.sin(angle)] as const
  }),
  radius: 0.05,
})

// A cable hung between two towers 4 apart, sagging 0.6 in the middle.
export const cable = Space.tube({
  points: Array.from({ length: 41 }, (_, i) => {
    const x = i / 10 - 2
    return [x, 3 - 0.6 * (Math.cosh(1) - Math.cosh(x / 2)) / (Math.cosh(1) - 1), 0] as const
  }),
  radius: 0.02,
})

// A party horn, wide at its mouth and to a point at its end, however many points it has.
export const horn = Space.tube({
  points: Array.from({ length: 41 }, (_, i) => [i / 20, Math.sin(i / 8) * 0.3, 0] as const),
  radius: (along) => 0.3 * (1 - along),
})
```

It's carried from point to point by parallel transport, the least turn that keeps it square to the path, so it doesn't twist or flip on a curve, and it keeps its width round a corner of up to 120°; sharper, it narrows, and turned straight back it folds. `up` is the way its top faces where it starts. `radius` is one number, or a function of how far along the tube a point is, 0 at the start to 1 at the end by length, so a taper stays put when the path gets more points. A texture wraps round it once, its middle along the top and its seam beneath, and runs its length once from the start, or `repeat: [round, along]` times: stripes on a scarf, ties under a rail.

`Space.sweep` carries any polygon the same way. A corner of the polygon that turns more than 30° stays sharp, as `Space.extrude`'s do, and gentler ones shade smooth, so a square makes a beam and a 16-sided polygon a round rod; repeat a point to make any corner sharp.

### Curves

`Space.curve` is a smooth path through points, in the order given: a coaster's track, a cable, a camera's flight, a bee's path round a flower. It passes through every point and bends smoothly between them without overshooting where points bunch up, so a few points make a long smooth line. The same curve is what a tube or a sweep follows, and where `Space.onCurve` puts a thing, a group or a camera by how far along it is, so a cart rides exactly the rail it's drawn on.

```ts
import { Film, Space, Video } from "corte-video"
import { Duration } from "effect"

const track = Space.curve(
  [
    [-6, 1, 0],
    [0, 1, -4],
    [5, 4, -2],
    [4, 1, 3],
    [-2, 2, 4],
  ],
  { closed: true, level: true },
)
const length = Space.curveLength(track)
const speed = 5 // units a second
// A tie every half unit or so, as many as fit evenly round.
const ties = Math.round(length / 0.5)

const Ride = Space.view({
  name: "Ride",
  reads: { time: Video.Time },
  view: (h) => {
    const distance = speed * h.reads.time.age
    const cart = Space.onCurve(track, { distance })
    // A point in the cart's own axes, in the world: a seat above it. And one above the track four
    // units on, to look at down the track.
    const seat = Space.placement([cart])([0, 0.9, 0])
    const ahead = Space.placement([Space.onCurve(track, { distance: distance + 4 })])([0, 0.6, 0])
    return h.world
      .camera({
        position: seat,
        target: ahead,
        up: cart.up,
        projection: { kind: "perspective", fov: 65 },
      })
      .children(
        h.sweep.geometry({ curve: track, shape: [[-0.4, 0], [0.4, 0], [0.4, 0.06], [-0.4, 0.06]] }),
        h.instances
          .placements(Array.from({ length: ties }, (_, i) => Space.onCurve(track, { fraction: i / ties })))
          .children(h.box.geometry({ width: 1, height: 0.05, depth: 0.12 })),
        h.group.placement(cart).children(h.box.geometry({ width: 0.7, height: 0.4, depth: 1 }).position([0, 0.3, 0])),
      )
  },
})

// One lap, as long as the track makes it.
export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Film.shot(
        Video.view({ name: "Lap", view: (h) => h.space(Ride(h, {})) }),
        { length: Duration.seconds(length / speed) },
      ),
  }),
)
```

`Space.onCurve(curve, { distance })` is a point `distance` along it, in the units of its points: equal steps of distance are equal steps on the curve however far apart its points are, so `speed * seconds` rides at a steady speed. `{ fraction }` is a share of its length instead, 0 at the start and 1 at the end, and keeps its share when a revision makes the curve longer. An open curve holds at its ends; a closed one goes round and round, as CSS's `offset-distance` does. The result is a placement: `position`, and a `rotation` that faces a thing's front, its +z, along the curve and its top, its +y, toward the curve's top, the same top a tube or a sweep along it has, and `up`, that top. Give it to `.placement(...)` or as a row of `h.instances`, in the group the curve's tube is in: it's in the coordinates of the curve's points. `Space.placement([cart])` turns points in its axes into the world's, for a camera that rides along; for a curve in a moved or turned group, put the group first and turn `up` as a normal is turned, with `Space.surfacePoint([group])`. `Space.curveLength` says how long the curve is, to time a lap or to space ties.

A point given twice running is a sharp corner, as a sweep's shape's is; for straight pieces from point to point all along, give a tube `points` instead. A closed curve comes back round from its last point to its first, smooth there too. The top starts toward `up`, +y by default, and is carried along with the least twist, so through a loop or a corkscrew it never flips; over hills and bends that twist it banks. `level: true` keeps the top toward `up` instead, as near as the curve allows, as a road's or a rail's is, except where the curve runs along `up`, up the side of a loop, where it turns half round. Fewer than two different points, fewer than three for a closed curve, or a coordinate that isn't a number fails with what to change: `Space.curve` throws when it's called. For points read from a file, decode them with `Schema.decodeUnknownResult(Space.Curve)` to get the same message as a failure to handle; a decoded curve may be closed or not, so a tube along it takes no `caps`.

### A surface through changing sections

A sweep carries one shape. When the outline itself changes along the way, as a car's body does from its tail to its nose, give `Space.loft` the sections: each a loop of 3D points, wherever and however tilted it sits, from one end to the other. Point i of each section joins point i of the next, so every section has the same number of points in the same order round, starting at the same place; from one section to the next the surface runs straight, so give more sections where the silhouette curves.

```ts
import { Space } from "corte-video"

// A bottle: square at its base, rounding into a round neck. Each section repeats the points at
// the square's corners, so the base keeps sharp edges; on the round neck the repeats don't show.
const round = 48 // a multiple of 8, so a point lands on each corner
const section = (height: number, width: number, squareness: number) =>
  Array.from({ length: round }, (_, i) => {
    const angle = (i / round) * Math.PI * 2
    const [x, z] = [Math.cos(angle), Math.sin(angle)]
    const reach = width * (1 + (1 / Math.max(Math.abs(x), Math.abs(z)) - 1) * squareness)
    return [x * reach, height, z * reach] as const
  }).flatMap((point, i) => (i % (round / 4) === round / 8 ? [point, point] : [point]))

export const bottle = Space.loft({
  sections: [section(0, 0.4, 1), section(0.9, 0.4, 1), section(1.15, 0.33, 0.5), section(1.35, 0.16, 0), section(1.7, 0.13, 0)],
})

// A ring whose section swells three times round: `closed` joins the last section to the first.
export const wreath = Space.loft({
  closed: true,
  sections: Array.from({ length: 60 }, (_, i) => {
    const turn = (i / 60) * Math.PI * 2
    const thickness = 0.15 + 0.06 * Math.cos(turn * 3)
    return Array.from({ length: 16 }, (_, j) => {
      const around = (j / 16) * Math.PI * 2
      const out = 1 + thickness * Math.cos(around)
      return [out * Math.cos(turn), thickness * Math.sin(around), out * Math.sin(turn)] as const
    })
  }),
})
```

A revision changes the sections, and the mesh follows: widen one section and only its ring moves. The surface faces out whichever way the sections run round, as long as all run the same way. Repeat a point in every section for an edge through it that stays sharp, or a whole section for an edge all round. Unlike a sweep, a loft keeps no corner sharp by itself, so an animated outline doesn't grow and lose edges as it turns. The first or the last section may close to a point; each other end is capped flat, unless `caps` is false. A texture runs round each section once from its first point, by length, and along the surface by how far the sections are apart, or `repeat: [round, along]` times. To change the sections every frame, as a palm does while the wrist moves, describe them in the tree with `h.loft.geometry({ sections })`.

Sections with different numbers of points, a section that runs round the other way, or one between the ends that comes to a point fail with what to change, `Space.loft` when it's called and `h.loft` before the frame is drawn.

### A wall for a surface

Give a loft, a lathe or another procedural shape a `.wall(...)` to make it solid. A second surface faces the other way and a rim joins the two along each open edge. Measure `thickness` perpendicular to the surface in local units, before scaling the part.

```ts
import { Space } from "corte-video"

// A housing modeled as its outside skin: rounded-rectangle sections, open at the base, doming to a
// point. The wall goes inside it, so the outside keeps the size it was modeled at.
const section = (y: number, scale: number) =>
  Array.from({ length: 48 }, (_, i) => {
    const angle = (i / 48) * Math.PI * 2
    const [x, z] = [Math.cos(angle), Math.sin(angle)]
    const reach = scale / (Math.abs(x) ** 3 + Math.abs(z) ** 3) ** (1 / 3)
    return [x * reach * 0.6, y, z * reach * 0.36] as const
  })
const sections = [section(0, 1), section(0.12, 1), section(0.3, 0.9), section(0.4, 0.6), section(0.42, 0)]
export const housing = (thickness: number) =>
  Space.tags.loft
    .geometry({ sections, caps: false })
    .wall({ thickness, names: { rim: "Lip" } })
    .material({ color: "#d9d3c7" })
    .materials({ Lip: { color: "#e8603c" } })
```

The default `side: "back"` keeps the outside dimensions. Use `"front"` to keep the inside dimensions of a cup or `"center"` for half the wall on each side. A closed shape becomes hollow and has no rim. Use `caps: false` to leave the ends of a loft open. A section reduced to a single point still closes that end.

Pass the thickness at the current instant to animate it. Replacing the geometry keeps the wall. Calling `.wall(undefined)` removes the wall and its named paints. Check `shapes[].wall` in `corte frame --json` for the thickness, side and surface names. A plane with a wall is a solid, so it cannot be a flat mirror or a deformation grid.

Name the inside with `names.back` and each open edge with the shared `names.rim` to paint them independently of the face. The back keeps the face's texture coordinates. The rim's coordinates run along each edge by length and across the thickness.

For a mesh you already have, or to work with the resulting triangles, use `Space.thicken(mesh, wall)`. It returns a `Result`. A `ThickenError` gives the reason, location when known, and what to change. For example, when the surface curves too tightly, `fits` gives the maximum thickness there. Use `Effect.fromResult` to carry the error in an Effect. Models animated by a skeleton, morph targets or clips need a static mesh first.

### Cutting, joining and intersecting solids

`h.subtract(base, ...cutters)` takes the cutters out of the first solid, `h.union(...parts)` joins them into one, and `h.intersect(...parts)` keeps what they all fill. Each takes solids written as any part is, placed in its own coordinates: shapes, walled surfaces, `h.mesh` with a mesh value, and other booleans. The result is placed, painted and lit as a thing is.

```ts
import { Space } from "corte-video"

const g = Space.tags
const section = (y: number, scale: number) =>
  Array.from({ length: 48 }, (_, i) => {
    const angle = (i / 48) * Math.PI * 2
    const [x, z] = [Math.cos(angle), Math.sin(angle)]
    const reach = scale / (Math.abs(x) ** 3 + Math.abs(z) ** 3) ** (1 / 3)
    return [x * reach * 0.6, y, z * reach * 0.36] as const
  })
const sections = [section(0, 1), section(0.12, 1), section(0.3, 0.9), section(0.4, 0.6), section(0.42, 0)]

// A housing with ribs inside, trimmed to its skin, and a slot through its front wall. The slot's
// faces are the cutter's, so its paint shows inside the cut.
export const housing = (thickness: number, slot: number) =>
  g
    .subtract(
      g.union(
        g.loft.geometry({ sections, caps: false }).wall({ thickness, names: { rim: "Lip" } }),
        g.intersect(
          [-0.3, 0.3].map((x) => g.box.geometry({ width: 0.012, height: 0.5, depth: 1 }).position([x, 0.27, 0])),
          g.loft.geometry({ sections, caps: true }),
        ),
      ),
      g.box.geometry({ width: slot, height: 0.03, depth: 0.3 }).position([0, 0.2, 0.3]).material({ color: "#e8603c" }),
    )
    .material({ color: "#d9d3c7", roughness: 0.42 })
    .materials({ Lip: { color: "#e8603c" } })
```

Every face of the result comes from one operand and keeps its texture coordinates, colors and normals, interpolated where a cut crosses it. An operand's `material` paints the faces it brings, over the boolean's own: a cutter painted red shows red inside the hole, and a box intersected with a model paints its section. The boolean's `materials` reach the names its operands have, such as a wall's rim. A list, such as `ribs.map(rib)`, is one operand, the union of what it holds, so `h.intersect(ribs.map(rib), skin)` trims every rib to the skin and a list never shifts which operand is the base.

Give a material shader on an operand one row per original vertex for each `step: "vertex"` attribute, including for a named surface. Space interpolates the values where the cut crosses a triangle. Attributes with `step: "instance"` still follow the copies. Changing the values alone reuses the cut.

Each operand must be a closed solid. The types take shapes, planes with a wall, `h.mesh` with a mesh value and other booleans, and refuse lights, groups, text, camera-facing parts and model files. A surface with no thickness, such as a loft with `caps: false`, fails with the operand, where it's open and what to add. Faces of two operands in one plane, operands that only touch, and thin pieces are settled the same way every time. An operand can't deform or animate its nodes, since the boolean is made once from its triangles. Read a model file with `Space.read` and give its mesh to `h.mesh`.

The same operands make the same solid in every frame, in any order and on any thread. A boolean is made when a frame first draws it, in milliseconds for a few thousand triangles, and kept for frames that draw it again. Animate a dimension and each frame makes its own. `corte frame` lists the pieces each world draws: the operation, which operand brought each piece and how many triangles it has, or that it brings no faces, as a cutter that misses the base.

To work with the triangles, use `Space.union(parts)`, `Space.subtract(base, cutters)` or `Space.intersect(parts)` with the parts `Space.combine` takes. They return an `Effect`, not a `Result` as `Space.thicken` does, because the WebAssembly they run on loads the first time one is made. It fails with a `SolidError`: its `reason`, the `part` to blame, counted from 0 with the base first, `at` where, and what to change. Unlike `Space.combine`, which keeps every face of every part, the result is one solid with no face inside another. A part's `name` names the faces it brings, so a cut's faces can be painted by name.

```ts
import { Effect } from "effect"
import { Space } from "corte-video"

// A block with a bore, and the bore's faces named to paint apart.
export const block = Space.subtract({ mesh: Space.box({ width: 1, height: 1, depth: 1 }) }, [
  { mesh: Space.cylinder({ radius: 0.25, height: 2 }), name: "Bore" },
]).pipe(Effect.map((mesh) => Space.tags.mesh(mesh).materials({ Bore: { color: "#e8603c" } })))
```

### The world

Choose a camera with `h.world.camera(camera)`, set the light and atmosphere with `.environment({ light, sky, fog })` and put the parts and lamps in `.children(...parts)`. One camera sees the whole world. To shoot a set from two angles, draw the same set component under two cameras.

| Field | Says |
|---|---|
| `camera` | `position`, the `target` it looks at, `up`, and a `projection`: `orthographic` with the `height` it shows, or `perspective` with a `fov`. Optional `focus` for depth of field |
| `light` | The sun: its `direction`, `color`, `ambient` share, the `sky` and `ground` colors that tint ambient light, and `shadow` |
| `sky` | What's all round, by its `kind`: `"gradient"`, drawn, or `"panorama"`, a picture of a place (see A sky from a panorama). It lights the world from everywhere, shows in reflections, and is drawn behind everything unless `shown: false` |
| `background` | The color behind everything where no sky is drawn; clear without it |
| `fog` | Things fade into a `color` between `near` and `far`, optionally lying low with a `height`. With a `scatter`, the lamps' and the sun's light shows in it (see Light in the fog) |
| `occlusion` | Less light from all round in corners, creases and under things, within a `radius`; the sun, lamps and glows are untouched |
| `bloom` | What's brighter than a `threshold` glows |
| `outline` | Lines where things end and surfaces turn, for a drawn look |
| `rays` | Streaks of sunlight from where the sun shows in the picture, in clear air too; for light seen in the fog, give the fog a `scatter` |
| `tone` | A curve light goes through on its way to the picture, `"agx"` or `"neutral"`; none by default (see Light and color) |
| `exposure` | How much brighter the light is before the curve, in stops: 1 doubles it |
| `antialias` | Smooth edges, on by default; `false` for hard, stepped ones |

A group moves, turns and scales its children together. Use the same component to place a light and its housing. A slot lets the parent choose what goes in a rotating head. Omit a slot to leave it empty.

```ts
import { Space, Video } from "corte-video"

const Swivel = Space.view({
  name: "Swivel",
  slots: ["body"],
  reads: { time: Video.Time },
  view: h => h.group.rotation([0, h.reads.time.age * 90, 0]).children(h.slots.body),
})
export const Beacon = Space.view({
  name: "Beacon",
  view: h => Swivel(h, {
    slots: {
      body: h.group(
        h.sphere.geometry({ radius: 0.12 }).material({ color: "#FFD580", emission: 3 }),
        h.spotLight.position([0, 0, 0.15]).target({ local: [0, -2, 6] })
          .style({ color: "#FFD580", angle: 32, range: 12, intensity: 4 }),
      ),
    },
  }),
})
```

A light's position and its `local` target follow the enclosing group. Use `.target({ world: point })` to keep aiming at a fixed point as the lamp moves. Scaling the group moves its lights and local targets. Their range stays in world units. A helper can take `h: Space.H` and return `Space.Content`. The requirements of a component flow through its slots to the video that draws it.

### Bending a drawing or a mesh

A field moves each point from its resting position. Declare it once, then give each copy its own
parameters in the view. Here the left edge stays still while the right edge waves. Seeking to a
moment gives the same bend regardless of which frame came before.

```ts
import { Deform, Space, Video } from "corte-video"
import { Schema } from "effect"

const Wave = Deform.field("Wave", {
  params: Schema.Struct({ seconds: Schema.Finite }),
  map: ([x, y, z], { seconds }, bounds) => {
    const u = bounds.x.length === 0 ? 0 : (x - bounds.x.lo) / bounds.x.length
    const phase = 2 * Math.PI * (u - seconds)
    return [x, y + u * 0.12 * Math.sin(phase), z + u * 0.2 * Math.cos(phase)]
  },
})
const resolution = Deform.Resolution.make({ columns: 48, rows: 12 })

export const Flags = Video.view({
  name: "Flags",
  reads: { time: Video.Time },
  view: h => {
    const wave = Wave.with({ seconds: h.reads.time.age })
    return h.group.row().children(
      h.group.geometry({ width: 320, height: 160 }).deform(wave, resolution)
        .children(h.label.style({ fontSize: 48 }).children("PORT")),
      h.space(Space.tags.world.camera({ position: [0, 0, 6], projection: { kind: "orthographic", height: 3 } }).children(
        Space.tags.plane.geometry({width:2,resolution}).deform(wave),
        Space.tags.sphere.position([2, 0, 0]).deform(wave),
      )).geometry({ width: 480, height: 240 }),
    )
  },
})
```

A drawing maps the group's layout box to a unit square centered on the origin with y up.
The background and children move together. Content outside the original box is cropped.
The group keeps its place in layout. An external label attached with `Video.ref(id).point(...)`
follows the drawn point. An attachment going into a folded group needs a unique destination.

In Space the coordinates and bounds are local to the mesh, after a file's size adjustment and
before its joint animation and placement. A bend moves existing vertices. Give a plane enough
columns and rows for the curve. For normals and normal maps, the renderer samples the field just
outside each vertex too. Keep the map smooth and orientation preserving. A collapsed or inverted
local frame gives an error naming the object and vertex.

To share exactly the same triangles across a drawing and a plane, sample once with
`Deform.grid(resolution, wave)` or give a function of the original point. Across and down start
at the top left and measure fractions of width and height. Depth is in heights toward the viewer,
and the drawing ignores it. Cells split along the diagonal from top right to bottom left.

```ts
import { Deform, Space, Video } from "corte-video"
import { Result } from "effect"

const resolution = Deform.Resolution.make({ columns: 48, rows: 12 })

export const banner = (h: Video.H, phase: number) => Result.gen(function* () {
  const sheet = yield* Deform.grid(resolution, ({ u, v }) => ({
    across: u,
    down: v + u * 0.1 * Math.sin(6 * u - phase),
    depth: u * 0.2 * Math.cos(6 * u - phase),
  }))
  const pin = yield* Deform.sample(sheet, { u: 0.87, v: 0.08 })
  const drawing = h.group.deform(sheet).children(h.label.children("PORT"))
  const cloth = Space.tags.plane.geometry({resolution}).deform(sheet)
  return { drawing, cloth, pin }
})
```

### Moving a few controls or pinning four corners

For cloth or an illustration, put independent controls on a sparse grid. `Deform.smooth` passes
a Catmull–Rom curve through them in both directions and samples the result into a denser grid.
Choose a multiple of each original cell count to keep every handle on a vertex. A straight edge
stays straight when its controls stay put. Between controls the curve can overshoot. Use the
dense grid to position a label with `Deform.sample`, or let `Video.ref` follow the drawing directly.

```ts
import { Deform, Video } from "corte-video"
import { Result } from "effect"

export const Flag = Video.view({
  name: "Flag",
  reads: { time: Video.Time },
  view: h => {
    const phase = h.reads.time.age * Math.PI
    const cloth = Deform.grid({ columns: 4, rows: 2 }, ({ u, v }) => ({
      across: u,
      down: v + u * 0.12 * Math.sin(phase - 5 * u + v),
      depth: 0,
    })).pipe(Result.flatMap(Deform.smooth({ columns: 48, rows: 24 })))
    return Result.match(cloth, {
      onFailure: error => h.label.children(error.message),
      onSuccess: sheet => h.group.geometry({ width: 480, height: 240 }).deform(sheet)
        .children(h.label.style({ fontSize: 60 }).children("PORT")),
    })
  },
})
```

For a flat sign, pin its four corners with `Deform.perspective`. A single projection keeps straight
lines straight through the entire design, including the diagonal. Use `make` on `Deform.Perspective`
for known fixed corners. For animated input, handle `InvalidDeformation` when the corners cross,
collapse or form a concave shape. The example draws the failure message so a bad frame is visible.

```ts
import { Deform, Video } from "corte-video"
import { Result } from "effect"

export const Poster = Video.view({
  name: "Poster",
  reads: { time: Video.Time },
  view: h => {
    const inset = 0.2 + 0.1 * Math.sin(h.reads.time.age)
    const sign = Deform.perspective({
      topLeft: { across: inset, down: 0 }, topRight: { across: 1 - inset, down: 0 },
      bottomLeft: { across: 0, down: 1 }, bottomRight: { across: 1, down: 1 },
    })
    return Result.match(sign, {
      onFailure: error => h.label.children(error.message),
      onSuccess: plane => h.group.deform(plane).children(h.label.children("Departures")),
    })
  },
})
```

For a character, a joint from `Rig2D.pose` can drive a control in the drawing's local box.
Use `Path.warp` when you need the resulting vector outline. Group deformation works on the
composed picture, including text, images and nested views. A spatial field gives identical
rest positions the same destination, so it cannot separate two coincident parts by their identity.

### Repeating a 3D component

Inside a Space view, give `h.instances` the placements and put the parts to repeat in its children. A single mesh, a group with lamps, or a component with moving parts all work. For a shower of sparks, use the births from `Animation.emit` to write the placements.

```ts
import { Animation, Space, Video } from "corte-video"

const Spark = Space.view({
  name: "Spark",
  view: h => h.group(
    h.sphere.scale(0.07).material({ emission: 4 }),
    h.sphere.position([0, -0.1, 0]).scale([0.03, 0.2, 0.03]).material({ emission: 1 }),
  ),
})
export const Fountain = Space.view({
  name: "Fountain",
  reads: { time: Video.Time },
  view: h => {
    const sparks = Animation.emit(h.reads.time, { during: {}, perSecond: 300, lifetime: "2 seconds" })
    const rows = sparks.map(({ id, life }): Space.Instance => {
      const t = life.age
      const angle = id * 2.4
      return {
        position: [t * Math.cos(angle), 5 * t - 3 * t * t, t * Math.sin(angle)],
        tint: id % 3 ? "#FFB54C" : "#FFF4D0",
        opacity: 1 - Animation.progress(life),
      }
    })
    return h.world
      .camera({ position: [0, 1, 8], projection: { kind: "perspective", fov: 40 } })
      .children(h.instances.placements(rows).children(Spark(h, {})))
  },
})
```

The children run once per shutter sample. Copies of a component share its pose, materials and textures. For different wingbeats, define a variant per phase. Each variant can hold a full subtree, including lamps.

```ts
import { Space } from "corte-video"

export const Trees = Space.view({
  name: "Trees",
  view: h => {
    const tree = (width: number) => h.group(
      h.cylinder.scale([0.2, 2, 0.2]),
      h.sphere.position([0, 1, 0]).scale([width, 2, width]),
    )
    return h.instances.variants({ oak: tree(2), pine: tree(1) }).placements([
      { variant: "oak", position: [-2, 0, 0] },
      { variant: "pine", position: [1, 0, -1], tint: "green" },
    ])
  },
})
```

Use `Space.Instance<"oak" | "pine">` when building those rows separately. Each row can set `position`, `rotation`, `scale`, `target` and `up`. The batch itself moves like a group. To follow a point on one copy, include its row between the batch and the part in `Space.placement([batch, row, part])`.

When rows change order, or some come and go, give each a `key`: a string no other row of that batch has, whichever variant it shows. The row stays the same copy wherever it moves in the list, and a query's `hit.rows` gives its key beside its `index` at that moment. Without a key, a copy is known by its row's index.

```ts
import { Space } from "corte-video"
import { Array as Arr, Option, Order, Result } from "effect"

const h = Space.tags
const cars = [{ id: "red", start: -3, speed: 2 }, { id: "blue", start: -1, speed: 1 }] as const

// Red passes blue after two seconds. The rows follow their places on the road, so they swap.
const race = (seconds: number) => {
  const running = cars.map(({ id, start, speed }) => ({ id, x: start + speed * seconds }))
  return h.instances
    .placements(Arr.sortWith(running, car => car.x, Order.Number).map(({ id, x }) => ({ key: id, position: [x, 0, 0] as const })))
    .children(h.box.key("roof"))
}

// The car a drop falling at `x` lands on at that moment, whichever row it's in.
export const under = (seconds: number, x: number) =>
  Space.hittable(race(seconds)).pipe(
    Result.map(Space.hit({ origin: [x, 10, 0], direction: [0, -1, 0] })),
    Result.map(Option.flatMap(hit => Arr.findFirst(cars, car => car.id === hit.rows[0]?.key))),
  )
```

At 0 seconds red is `{ index: 0, key: "red" }`, and at 3 seconds `{ index: 1, key: "red" }`. `hit.keys` has the keys of elements alone, here `["roof"]`.

A nested batch starts its own keys, so every car can have a wheel called `"front"`. Two rows of one batch with the same key fail the frame and the query, saying which rows.

A tint multiplies colors in linear light. Its alpha and `opacity` fade each surface and dim each lamp. Each lamp still illuminates the scene independently, so use an emissive material when only the spark itself needs to glow. The renderer batches compatible meshes and sorts translucent surfaces across the world.

An empty list draws nothing. Nested placements multiply. With three trees of twelve leaves each, `corte frame` reports three trees and 36 leaves at the first shutter sample, before fading or clipping. In a Video view the same calls place drawings at pixel coordinates. Repeating `h.space(...)` there repeats the finished picture. Repeat the parts inside the world to give each copy its own depth, lighting and shadows.

### Copies placed on the GPU

For tens of thousands of copies that move every frame, a meadow in the wind or a crowd, give
`h.instances.placements` columns instead of rows: `position`, and optionally `rotation`,
`scale` and `tint`, named as a row's fields are, one element a copy. Each is a `Float32Array` or
an output of a `Space.compute` run, and a run whose outputs are named so can be given whole. The
GPU places the copies from them at each shutter sample. No frame builds a row a copy in
JavaScript, and nothing is read back. How many copies there are follows from the columns.

```ts
import { Space } from "corte-video"
import { Schema } from "effect"

// Reeds on a grid, each turned its own way and leaning as a gust runs across them.
const Gust = Space.compute("Gust", {
  params: Schema.Struct({ time: Schema.Finite }),
  outputs: {
    position: { size: 3, bounds: { low: [-10, 0, -10], high: [10, 0, 10] } },
    rotation: { size: 3 },
    scale: { size: 1, bounds: { low: [0.7], high: [1.3] } },
  },
  wgsl: Space.wgsl`
    let x = f32(input.index % 200u) / 10.0 - 10.0;
    let z = f32(input.index / 200u) / 10.0 - 10.0;
    output.position = vec3f(x, 0.0, z);
    output.rotation = vec3f(0.0, random(input.index, 1u) * 360.0, 15.0 * sin(x * 0.4 - params.time * 2.0));
    output.scale = 0.7 + 0.6 * random(input.index, 2u);`,
})

const h = Space.tags
export const reeds = (time: number) => {
  const gust = Gust.with({ time, count: 40_000 })
  return h.instances
    .placements(gust)
    .children(h.box.position([0, 0.5, 0]).scale([0.02, 1, 0.02]).material({ color: "#7A8F3A" }))
}
```

- `position` is in the batch's axes, `rotation` in degrees, turned as a row's is, and `scale`
  one number a copy, or three, 0 or more. `tint` multiplies the copy's colors in linear light,
  three numbers a copy. Columns can mix arrays and runs; they must have the same count. A key
  that isn't one of these, as a run's other output, doesn't compile: pick the columns out, as
  `{ position: gust.position }`.
- The children are one template, drawn once a sample. Each copy is lit, casts and receives
  shadows and is depth tested as a copy placed by a row is. A `Space.shader` instance attribute
  reads the copy's own row, so a run's other outputs can bend or color each copy.
- Space bounds what it can't see: a computed `position` and `scale` need `bounds`, and the
  copies' box is their positions' box widened by the template, turned any way when the copies
  turn. Shadows and the camera's depth range are fitted to it.
- The batch moves, turns and nests as a group. Inside rows of an outer batch, each outer copy
  places its own set; columns can't sit inside other columns.
- A `target` on the batch turns it as a whole. To aim a child, group or nested row at a world
  point from each copy's position, give the outer batch rows.
- What needs each copy's place on the CPU takes rows instead, and Space refuses it with columns,
  saying what to change: clear surfaces, which are sorted back to front copy by copy; sprites,
  ribbons and points; a part that reflects or is lit by what's round each copy; a mirror on a
  copy's surface; lamps; and `.variants`.
- An `h.detail` among the copies chooses its level on the GPU, for each copy and each view, by
  the same rule as copies by rows: near trees of a forest draw their fine version, far ones
  their coarse one, and each view draws only the triangles of the levels it chose, however many
  levels and however deep they nest.
- A copy with a negative scale or tint fails the frame, saying how many. To mirror copies,
  mirror the template or the batch.

Up to 4,194,304 copies a batch. The GPU writes a row a surface a copy, 144 bytes, so a million
copies of a tree of three surfaces hold about 430 MB on the GPU. In `corte frame` the batch lists its copies, says they're placed on the GPU
and where each column comes from, and the runs are listed under `computes`. Run
`corte frame examples/features/Grove.ts --at 3s --output grove.png` in the repository for a
meadow of 200,000 blades, 30,000 flowers and 1,500 trees bending in an evening wind.

### Levels of detail

A part that looks small needs fewer triangles than the same part filling the picture. `h.detail` holds its versions, finest first, each with how tall the picture can be where the part stands for a view to draw it: `pictureHeight`, in the part's own units. A tree 5 units tall fills a third of the picture while the picture is under 15 units tall there. The last level can go without `pictureHeight`, and is drawn however small the part looks; give it one, and a view where the picture is taller draws nothing.

```ts
import { Space } from "corte-video"

const crown = Space.sphere({ segments: 96, rings: 48 })
const rough = Space.sphere({ segments: 12, rings: 6 })

export const Tree = Space.view({
  name: "Tree",
  view: h =>
    h.detail.levels([
      { pictureHeight: 15, children: [h.cylinder.scale([0.2, 2, 0.2]), h.mesh(crown).position([0, 2, 0]).scale(1.6)] },
      { pictureHeight: 60, children: h.mesh(rough).position([0, 2, 0]).scale(1.6) },
      { children: h.box.position([0, 2, 0]).scale(1.4) },
    ]),
})
```

The height is the one the part looks at, so the lens counts as much as the distance: a long lens shows a far tree big and draws its fine level, a dolly zoom keeps its level, and an orthographic camera's picture is its `height` wherever the camera stands. So does the part's size: a copy scaled up twice sees the picture half as tall in its units, as it looks twice as big, and the groups round it count too. At exactly a level's `pictureHeight`, the next level is drawn.

Each view chooses one level of each copy for itself, at each shutter sample: the camera, and each `Space.pass` from its own camera or mirror, so a monitor showing the part small draws its coarse version while the camera draws the fine one. A switch during a shutter blends the two levels. Shadows are cast by the levels the camera chose. A light can't be inside a level, since every view sees the same light: place it beside `h.detail`.

`corte frame` lists what each view drew of each part with levels: the level of each copy, how many drew none, and how tall the picture was where they stood. Copies placed from arrays the film holds are counted the same way, copy by copy (`chosen: "counted"`). Copies whose places a `Space.compute` run or a simulation writes exist only on the GPU, so for them each view lists the levels a copy may draw and how tall its picture may be within the bounds the run declares (`chosen: "within bounds"`); a scale from the run leaves the picture's height without a top, since a copy may shrink to nothing. Every level is made ready, so a switch costs nothing, and a view draws only the triangles of the level it chose. The levels are versions you made: corte doesn't simplify a mesh for you. See `examples/features/Detail.ts`.

### Turning and aiming

The world is right-handed, with +y up, and a mesh's front is its +z: a plane faces +z, text reads from +z, and glTF models face +z by their format's rule. A camera on +z looking at the origin sees an unturned thing face it, +x to the right of the picture.

A thing is sized by its `scale`, then turned by its `rotation`, then moved to its `position`. The `rotation` is three turns in degrees: round x first, then round y, then round z, each round the axes of the world, or of the group it's in, not the thing's own turned ones. Each turn is counterclockwise seen from the positive end of its axis, by the right hand:

| `rotation` | Turns | A thing facing a camera on +z |
|---|---|---|
| `[90, 0, 0]` | round x, +y toward +z | nods its front down to the floor, its top toward the camera |
| `[0, 90, 0]` | round y, +z toward +x | turns to face the right of the picture |
| `[0, 0, 90]` | round z, +x toward +y | spins counterclockwise in the picture |

Degrees worked out by hand are guesswork once things follow a track or look at each other. To face a point, a thing or a group takes a `target`, as the camera does: a point of the world, not of its group, that its front faces wherever its group moves and turns it. `up`, a direction of the world, +y by default, is where its top leans; turn it to roll the thing, as a car banks into a turn. Its own `rotation` turns it first, in its own axes, so `[90, 0, 0]` makes its +y, the tip of a cone, the side that faces. To animate where it looks, move the target: the turn follows by itself and never spins the long way round.

```ts
import { Space } from "corte-video"

export const walker = (heading: number, fly: Space.Vec3) =>
  Space.tags.group.rotation([0, heading, 0]).children(
    Space.tags.box.material({ color: "#3C6E71" }),
    Space.tags.sphere.position([0, 1.6, 0]).target(fly).material({ color: "#F2C9A0" }),
  )

export const car = (here: Space.Vec3, next: Space.Vec3, normal: Space.Vec3) =>
  Space.tags.box.position(here).target(next).up(normal).material({ color: "#C8312B" })

export const pointer = (base: Space.Vec3, mark: Space.Vec3) =>
  Space.tags.cylinder.position(base).rotation([90, 0, 0]).target(mark).material({ color: "#E8574A" })

export const rod = (a: Space.Vec3, b: Space.Vec3) =>
  Space.tags.cylinder.placement(Space.between(a, b, 0.1)).material({ color: "#D9DDE3" })
```

| Field or helper | Says |
|---|---|
| `target` | A point of the world the front, +z, faces, inside any group; the thing keeps its group's size. Facing straight up or down along `up`, it turns the least it can from facing +z: on its back facing up, on its face facing down |
| `up` | With a `target`, the world direction the top, +y, leans toward: +y by default |
| `Space.along(direction)` | The `rotation` that stands +y along `direction` in its group's axes, tipping it over round a level line without spinning it round its length; straight down, half a turn round x |
| `Space.between(a, b, width)` | The `position`, `rotation` and `scale` of a rod from `a` to `b` in its group's coordinates, `width` thick, for a mesh centered on its origin and one unit long and wide, as `Space.cylinder()` and `Space.box()` are: spread it into the thing |

`Space.placement` places things as the renderer does, `target` included, so `Space.placement([group, thing])([0, 0, 1])` is where a thing's front ends up in the world.

### Attaching parts and running them to a stop

A drawer sits on its rails, a lid on its hinge, a barrel in its lens. Say where the two parts meet with one point of each: the parent's point is the part's `position`, in the parent's coordinates, and the part's own point is its `anchor`, in its own coordinates, as an anchor point is in After Effects. The anchor lands on the position, and the part's `rotation` and `scale` turn and size it round that point. No origin has to be worked out by hand: move the slot, deepen the part or shrink it, and it stays attached.

Two joints move it from there, each with a stop at either end:

- A `slide` runs it along a straight line: `axis` is a direction in the parent's axes, the ones its `position` is in, `travel` is how far it has run in the parent's units, and `min` and `max` are its stops.
- A `hinge` turns it round a line through its anchor: `axis` is a direction in the parent's axes, `angle` is in degrees, counterclockwise seen from the axis's positive end as a `rotation` turns, and `min` and `max` are its stops. The part's own `rotation` turns it first, as it sits on the hinge.

A travel or an angle past a stop rests on that stop, exactly, so a part can be driven past its end and hold there. Both belong to the parent: they turn, move and stretch with it. A part can slide and hinge at once, as a sheet nods forward while it comes out of a slot. Nothing carries from one frame to the next, so a frame drawn alone or after a seek backward places the part the same way.

```ts
import { Space } from "corte-video"

// A printer's slot and its rear, in its own units. A smaller printer sits with its rear in the
// slot, runs out until 40% of it is still inside, and nods its front down as it comes.
const slot: Space.Vec3 = [0, 0.1, 0.6]
const rear: Space.Vec3 = [0, 0, -0.6]
export const fed = (run: number): Space.Placement => ({
  position: slot,
  anchor: rear,
  scale: 0.62,
  slide: { axis: [0, 0, 1], travel: -0.75 + 0.45 * run, min: -0.75, max: -0.3 },
  hinge: { axis: [1, 0, 0], angle: 16 * run, min: 0, max: 16 },
})

const printer = (inside?: Space.Content) =>
  Space.tags.group(Space.tags.box.geometry({ width: 1.6, height: 0.7, depth: 1.2 }), inside)

// A printer feeding a printer feeding a printer: each joint sits on the part before it.
export const jam = (run: number) =>
  printer(Space.tags.group.placement(fed(run)).children(printer(Space.tags.group.placement(fed(run)).children(printer()))))

// A lid hinged on its back edge, opening up to 110 degrees.
export const box = (open: number) =>
  Space.tags.group(
    Space.tags.box.geometry({ width: 1, height: 0.5, depth: 1 }),
    Space.tags.box
      .geometry({ width: 1, height: 0.05, depth: 1 })
      .position([0, 0.25, -0.5])
      .anchor([0, -0.025, -0.5])
      .hinge({ axis: [-1, 0, 0], angle: open, min: 0, max: 110 }),
  )
```

On a builder, `.anchor(point)`, `.slide({ axis, travel, min, max })` and `.hinge({ axis, angle, min, max })` set the same fields, `undefined` takes one away, and `.placement(value)` takes a whole `Space.Placement` with them. Rows of `h.instances` take them too, so each drawer of a cabinet can run its own way. `Space.Slide` and `Space.Hinge` are their types, for a helper's return.

Use the same placements to draw a part and to find where it is. `Space.placement` follows anchors and joints as the renderer does, so a camera can aim at the front of the last printer, or a label can follow it, from the values that drew it:

```ts
import { Space } from "corte-video"

const fed = (travel: number): Space.Placement => ({
  position: [0, 0.1, 0.6],
  anchor: [0, 0, -0.6],
  scale: 0.62,
  slide: { axis: [0, 0, 1], travel, min: -0.75, max: -0.3 },
})

export const camera = (travel: number): Space.Camera => {
  const chain = [{ rotation: [0, 20, 0] } satisfies Space.Placement, fed(travel), fed(travel)]
  return {
    position: [2, 1.6, 3],
    target: Space.placement(chain)([0, 0, 0.6]),
    projection: { kind: "perspective", fov: 40 },
  }
}
```

A node of a model takes an `anchor`, a `slide` and a `hinge` among its node edits, in the file's units and its parent node's axes, so the barrels of an imported lens run out of each other with `.nodes({ Barrel: { slide: { axis: [0, 0, 1], travel, min: 0, max: 0.4 } } })`. Share them in a `Space.Pose`, and `Space.nodePlacement(model, "Barrel", pose)` follows them as the drawing does. With an `anchor` on a node, give its `position` too: the anchor goes where the position says.

`corte frame` lists each part placed by an anchor or a joint under `anchors`: where its anchor lands in the world, its origin when it has none, how far its slide ran and its hinge turned, what was asked when a stop held it short, and which stop it rests on. An axis with no length, or stops out of order, fails at the element that has them with what to write instead. A sprite faces the camera and rolls round its middle, so it takes neither an `anchor` nor a `hinge`, though it can slide.

| Field | Says |
|---|---|
| `anchor` | A point of the part's own, in its mesh's or its group's coordinates, that `position` puts in the parent and that `rotation`, `scale` and a `hinge` turn and size it round. Its origin when left out |
| `slide` | `{ axis, travel, min, max }`: a run from `position` along a direction of the parent's, in its units, held between the stops |
| `hinge` | `{ axis, angle, min, max }`: a turn in degrees round a line of the parent's through the anchor, held between the stops |

### Holding a tip on a moving part

A fingertip on a key that is going down, a foot on a platform that slides, a gripper's jaw on a part that turns: something holds to a point of a part that moves, for part of a performance, then lets go. Say the point on the part, and corte works out where the tip goes and how the chain that holds it bends.

- `Space.surfacePoint(placements)` places a point of a part's surface and the way the surface faces there, its normal, with the transforms the renderer draws the part with: anchors, slides and hinges included. With `{ in: placements }`, it gives them in another part's coordinates instead of the world's: the hand a finger hangs from. `Space.placement` takes the same `in`.
- `Kinematics.reach3D` poses a chain of links of fixed lengths to put its tip on a point, or on a contact: a surface point with a `clearance`, how far the tip stays off it, a pad's radius for a fingertip. Its joints bend toward `bend`, a direction, within each joint's `min` and `max`, and share the bend by their `share`. It never stretches a link: a tip that can't get there stops as near as it can, and the pose says by how much it missed, as `miss`, split into `contact.gap` along the normal and `contact.slip` across the surface.
- `Gesture.touch`, from `corte-video/kit`, says where a tip holds through a run of holds: it comes down onto each surface before its `down`, stays on it while it gives and while it comes back from `up`, and only then rises and crosses to the next. Its `pressures` say how far each surface has given, to turn the key by.

Solve a chain in the coordinates of the part it hangs from and draw it inside that part's group, as a finger is drawn inside its hand. Move the hand and the finger goes with it; move the key and the fingertip follows the key:

```ts
import { Film, Kinematics, Space, Video } from "corte-video"
import { Gesture } from "corte-video/kit"

const g = Space.tags
const skin = { color: "#bc8668", roughness: 0.6 }
const keyboard: Space.Placement = { rotation: [6, -8, 0] }
// A key hinged along its back edge, pressed by `pressure` from 0 to 1.
const key = (note: number, pressure: number): Space.Placement => ({
  position: [note * 0.22, 0.11, -0.73],
  hinge: { axis: [1, 0, 0], angle: 3.6 * pressure, min: 0, max: 3.6 },
})
const top: Space.SurfacePoint = { point: [0, 0, 0.95], normal: [0, 1, 0] }

const Playing = Video.view({
  name: "Playing",
  reads: { time: Video.Time },
  view: (h) => {
    const time = h.reads.time
    // The wrist drifts to the right while the finger plays.
    const hand: Space.Placement = { position: [0.1 + 0.1 * time.age, 0.47, 1.08], rotation: [-12, 0, 0] }
    const tip = Gesture.touch({
      time,
      clearance: 0.077,
      hover: 0.09,
      holds: [
        { on: (pressure) => Space.surfacePoint([keyboard, key(0, pressure)], { in: [hand] })(top), down: "0.4 seconds", up: "1 second" },
        { on: (pressure) => Space.surfacePoint([keyboard, key(1, pressure)], { in: [hand] })(top), down: "1.5 seconds", up: "2 seconds" },
      ],
    })
    const finger = Kinematics.reach3D({
      root: [0, 0, -0.5],
      lengths: [0.25, 0.16, 0.12],
      joints: [{ min: 0, max: 105 }, { min: -8, max: 85, share: 0.67 }],
      bend: [0, 1, 0.45],
      target: tip.target,
    })
    return h.space(
      g.world
        .camera({ position: [2.4, 1.4, 1.6], target: [0.3, 0.2, 0.3], projection: { kind: "perspective", fov: 30 } })
        .environment({ light: { direction: [-0.3, 1, 0.5], ambient: 0.2 } })
        .children(
          g.group.placement(keyboard).children(
            // Each key turns by the pressure of the hold that plays it, in the order of the holds.
            ...[0, 1].map((note, hold) =>
              g.group
                .placement(key(note, tip.pressures[hold] ?? 0))
                .children(g.box.geometry({ width: 0.2, height: 0.2, depth: 1.57 }).position([0, -0.1, 0.79])),
            ),
          ),
          g.group.placement(hand).children(
            g.sphere.geometry({ segments: 24 }).scale([0.6, 0.2, 0.66]).position([0, 0, -0.22]).material(skin),
            g.tube.geometry({ points: finger.points, radius: 0.077 }).material(skin),
          ),
        ),
    )
  },
})

export default Film.entry(
  Film.make({ video: { width: 1280, height: 720, fps: 30 }, timeline: () => Film.shot(Playing, { length: "2.5 seconds" }) }),
)
```

`finger.points` run from the knuckle through each joint to the tip, for a tube through them. `finger.links` place a part on each link, at its start with its +y along the link and its +z the way its joint points, so a nail goes on the last one with `g.group.placement(finger.links[2]).children(nail)`. `finger.joints` say how far each joint bends, in degrees, and which rest on a stop. A foot planted on a platform is the same: a contact on the platform's top, a leg of two links that bends forward, and a sole stood along the normal with `Space.along(target.normal)`.

What to read back, each frame:

| Field | Says |
|---|---|
| `reached` | The tip is on its target |
| `miss` | How far the tip is from its target, `0` when reached. A chain too short points straight at it; one too long curls as far as its joints let it |
| `contact.gap` | How far off the surface the tip is beyond its clearance: positive above, negative pressed in |
| `contact.slip` | How far across the surface the tip is from its point |
| `joints[i].stop` | `"min"` or `"max"` when a joint rests on that stop |

A frame depends only on its time, so a frame drawn alone, out of order or between two others holds its tips the same way. Near full stretch a little more reach straightens the joints a lot, as in any chain; leave a chain some bend where it holds a contact. The [contact study](https://github.com/fedeya/corte/blob/main/examples/6.3-astra/Contact.ts) plays two of Astra's fingertips on keys of a keyboard that tilts while the wrist leads, and steps a foot onto a platform that slides and tilts, with the gap and slip of each printed under the picture.

### Resting on a surface and asking what's there

A thing that rides a moving surface, a boat on a swell or a ball on a tilting tray, asks the surface where it is instead of working out its height by hand. `Space.hittable(parts)` takes the parts a view draws, the same values, and places their triangles as the renderer does: groups, batches, anchors, slides, hinges, targets, a model's posed nodes and a mesh's deformation. `Space.hit(parts, ray)` gives the first surface a ray meets, `Space.hits` every one, nearest first, and `Space.nearest(parts, point)` the nearest point of the surfaces. Each answer is a `Space.Hit`: where, how far, the normal as the renderer lights it and the triangle's own, which side was met, and which part, by its elements' keys, its [batch rows](#repeating-a-3d-component), its surface's name and its model node. `Space.ray(camera, box, point)` is the ray a camera sees along through a point of the picture, the other way from `Space.project`.

```ts
import { Deform, Space, Video } from "corte-video"
import { Option, Result, Schema } from "effect"

const Swell = Deform.field("Swell", {
  params: Schema.Struct({ seconds: Schema.Finite }),
  map: ([x, y, z], { seconds }) => [x, y, z + 0.3 * Math.sin(x + 1.5 * seconds)],
})
const resolution = Deform.Resolution.make({ columns: 80, rows: 80 })
const camera: Space.Camera = { position: [0, 4, 9], projection: { kind: "perspective", fov: 42 } }

export const Sea = Space.view({
  name: "Sea",
  reads: { time: Video.Time },
  view: (h) => {
    const seconds = h.reads.time.age
    const water = h.group.rotation([0, 9 * seconds, 0]).children(
      h.plane.geometry({ width: 20, height: 20, resolution }).rotation([-90, 0, 0]).deform(Swell.with({ seconds })),
    )
    // The water as it's drawn this frame, and the line straight down from above the buoy.
    const sea = Result.getOrThrow(Space.hittable(water))
    const below = Option.getOrThrow(Space.hit(sea, { origin: [1, 10, 2], direction: [0, -1, 0] }))
    return h.world.camera(camera).children(
      water,
      h.cylinder.position(below.point).rotation(Space.along(below.normal)).scale([0.2, 0.8, 0.2]),
    )
  },
})
```

Give the parts as the world holds them: what's met is in the coordinates the parts were given in, the world's when they're the world or parts it holds as they are. A thing drawn inside a group is asked with that group round it, as `Space.placement` takes the chain round a part. `hit.local` is the same point in the coordinates of the part it's on, for `Space.surfacePoint` to follow that point as the part moves. Both sides of every triangle are met, and `front` says which. A copy a batch hides with no opacity and a model node posed invisible aren't met.

A mesh's triangles are indexed once while the mesh lives, a shape's while it keeps its numbers, and a bent mesh's while the field keeps its numbers, so asking every frame costs only placing them: a few microseconds a ray. A mesh bent anew is indexed anew, about 25 ms for 16,000 triangles. Only what the CPU can place is met: `Space.hittable` fails with `UnhittablePartError`, saying where and what to do, for a model file not read yet (read it with `Space.read`), a skinned model or a posed one with morph targets, a deformed model, a shader that moves vertices or cuts holes, sprites, ribbons, points, solid text, a rigid body before its simulation (ask `Physics.at`'s parts) and a `Space.view` call (write its parts in a function the view and the query both call). Holes a picture's clear parts cut aren't seen: a ray meets the triangle.

### Materials

Without a `material`, a thing is matte, like clay, unless it's a model whose file says what it's made of (see [Models from files](#models-from-files)). Given `roughness`, `metalness`, `ior`, transmission, `anisotropy` or `iridescence`, it reflects the sky and the lights; a `coat` reflects them over whatever is under it, and a `sheen` glows at its edges, matte included:

```ts
import { Space } from "corte-video"

export const samples = Space.tags.group(
  Space.tags.sphere.position([-3, 1, 0]).material({ color: "#E6E9EE", roughness: 0.15, metalness: 1 }),
  Space.tags.box.position([-1, 0.5, 0]).material({ color: "#E8574A", roughness: 0.45 }),
  Space.tags.sphere.position([1, 1, 0]).material({ color: "#BFE6FF", roughness: 0.05, transmission: 1, thickness: 0.4 }),
  Space.tags.box.position([3, 0.5, 0]).material({ color: "#4AF2FF", emission: 4 }),
  Space.tags.sphere.position([5, 1, 0]).material({ toon: 3 }),
  Space.tags.sphere.position([7, 1, 0]).material({ color: "#B0102A", roughness: 0.5, metalness: 0.8, coat: {} }),
  Space.tags.box.position([9, 0.5, 0]).material({ color: "#7A4A22", roughness: 0.9, coat: { roughness: 0.15 } }),
)
```

| Field | Says |
|---|---|
| `roughness` | From 0, a mirror, to 1, chalk. 0.5 by default once it shines |
| `metalness` | From 0 to 1. Metal reflects in its own color |
| `emission` | Glows in its own color, or in the one a model's part glows in. Above 1 it blooms, with `bloom` on |
| `opacity` | Coverage, 0 to 1. Fades the whole surface including reflections. Defaults to 1 |
| `transmission` | How much of the nonmetallic base lets light through, 0 to 1. Defaults to 0 |
| `ior` | Index of refraction, at least 1. Affects dielectric reflections even on opaque surfaces. Defaults to 1.5 |
| `thickness` | Distance traveled along the bent ray in local mesh units. Defaults to 0 for a thin sheet |
| `matte` | Matte as clay whatever else says it shines, under whatever coat it has: takes a model's part back to it |
| `coat` | A clear coat on top, as lacquer or varnish: a sharp glint and the sky reflected over whatever is under it, more at a glancing angle. `roughness` is the coat's own, 0.03 by default; `strength`, from 0 to 1, how much coat, 1 by default |
| `anisotropy` | Highlights drawn out along the surface, as brushed metal's (see Layers over a surface). `strength`, 0 to 1, 1 by default; `rotation` in degrees from the tangent, 0 by default |
| `iridescence` | A thin film whose reflections change color with the angle, as soap or oil. `thickness` in nanometres, 400 by default; `ior` the film's, 1.3 by default; `strength`, 0 to 1, 1 by default |
| `sheen` | A soft glow at the edges, as velvet or felt. `color`, white by default; `strength`, 0 to 1, 1 by default; `roughness`, 0 to 1, 0.5 by default |
| `dispersion` | How much the light through it splits into colors, 20 over its Abbe number: crown glass 0.33, diamond 0.36. Needs `transmission`, and a `thickness` or a `volume`. 0 by default |
| `volume` | What fills it, as water, wine or milk (see Liquids). `absorption`, the light it takes: white light turns `color` after `distance` world units of it. `scattering`, the light it turns aside: once every `distance` world units on average, `tint` saying how much of each color beside the others, white by default, and `forward`, 0 to 0.9, how much of it goes on ahead, 0 by default. Either, both or neither, and `false` turns one off. Lets light through: `transmission` 1 unless said |
| `toon` | Light in this many hard bands |
| `unlit` | Shows its color and texture exactly, ignoring every light: a screen, a sign, a sprite |
| `doubleSided` | Both sides of its triangles drawn: a leaf or a flag seen from behind. `false` only the side they face. By default as its mesh says: planes, open sweeps and OBJ files both, a glTF model's parts as their materials say, other meshes one |
| `normalScale` | How much the thing's normal map tilts its light (see Normal maps): 1 by default, 0 flat, 2 twice as deep, below 0 ridges turned into grooves |

#### Layers over a surface

Three layers change how a surface answers the light without changing what it's made of underneath. Each is an object, as `coat` is: giving it turns it on at full strength, `strength: 0` turns it off, and a thing's `material` goes over a model's part field by field.

```ts
import { Space } from "corte-video"

const h = Space.tags
export const samples = h.group(
  // A pot lid spun on a lathe: its texture's u runs round it, so a quarter turn stretches the
  // highlights across the grooves, out from the middle.
  h.cylinder.scale([1.2, 0.05, 1.2]).material({
    color: "#C9CDD2", metalness: 1, roughness: 0.25, anisotropy: { strength: 0.8, rotation: 90 },
  }),
  // A soap bubble: clear, its reflections colored by a film 380 nanometres thick.
  h.sphere.position([2, 0.5, 0]).material({
    color: "#FFFFFF", transmission: 1, roughness: 0, iridescence: { thickness: 380, ior: 1.33 },
  }),
  // Velvet: matte, with a rose sheen that spreads across it.
  h.box.position([4, 0.5, 0]).material({
    color: "#4A0A1E", matte: true, sheen: { color: "#FFB0C8", roughness: 0.6 },
  }),
)
```

`anisotropy` stretches highlights and reflections along the surface's tangent, the way its texture's `u` grows, turned `rotation` degrees counterclockwise seen from the front; the fine grooves run across them. On Space's shapes `u` runs round the axis of a sphere, a cylinder and a lathe, their flat caps included, across a plane along x, and on each face of a box from left to right seen from outside. So a can brushed round its side takes `rotation: 90`, highlights running up it; on a flat cylinder `rotation: 0` draws them round its middle, as a watch's sunburst dial, and `rotation: 90` out from it, as a record's rings or a spun lid. Every mesh Space makes has texture coordinates, so it has a tangent; a mesh without them has nothing to stretch along, its highlights stay round, and `corte frame` reports `along: "none"`. A model's part can say the direction pixel by pixel, as glTF's `anisotropyTexture` does, and a `rotation` a thing says turns those directions further.

`iridescence` puts a film thinner than light's waves over the surface, which reflects some colors and cancels others by how far the light travels through it: round 200 to 600 nanometres the bands are bright, thicker they grow pale, and the color moves with the angle the surface is seen at. The further the film's `ior` is from the surface's own, the stronger the colors. On a dark base or a metal it shows most, as oil on a puddle or heated titanium; on a white dielectric it's faint. A model's part can say its strength and thickness pixel by pixel. A matte surface has no film.

`sheen` is light caught by fibres standing off a surface: it grows toward the edges and toward light coming from behind, and spreads further across the surface the rougher it is. It dims what's under it by as much as it reflects, sits under a clear coat, and stays on a matte surface, as on cloth. A model's part can say its color and roughness pixel by pixel.

None of them changes a frame that doesn't use them: a thing without them is drawn as before, and each costs only where it's on. `corte frame --json` lists each surface's resolved `layers`, with the maps it reads.

#### Glass, refraction and fading

To migrate a pane previously drawn with `opacity: 0.2`, start with `transmission: 0.8` and leave opacity at one. The new material keeps its reflections while transmitting light. Fade it with `opacity` when it leaves the shot.

```ts
import { Space } from "corte-video"

export const lens = (fade: number, frost: number) => Space.tags.sphere
  .material({ color: "#E1F9FF", transmission: 1, ior: 1.5, thickness: 0.4 })
  .material({ opacity: fade, roughness: frost })
```

The base color tints the transmitted light. Use white for colorless glass. A thin pane can reflect and blur. Give it thickness to displace the image based on its shaded normal and index. At index 1 the ray continues straight. The distance follows mesh placement, including unequal scales, and `Space.combine` carries a part's own thickness along with its geometry. Setting thickness on the resulting mesh uses its new local units. The renderer uses the supplied path length for one bend. It does not trace an exit surface or cast caustics.

Each camera samples its own image in screen space, including the sky and earlier transparent surfaces drawn back to front. To bend a title or footage, put it on an unlit plane inside that world. A video layer underneath `h.space` is outside the camera image. Samples outside the frame or on a nearer solid fall back to the undisplaced pixel. Intersecting transparent meshes share the usual limits of sorting by surface center. Each transmitting surface needs a snapshot. It leaves solid depth, normals and masks untouched and casts a shadow only with `.shadow(true)`.

`dispersion` splits the view through glass into colors, as a prism or a cut stone does: red bends least and blue most, each by an index of its own spread round `ior` as KHR_materials_dispersion has it, so colored fringes appear where the view through it bends. It needs `transmission`, and a `thickness` or a `volume`, to bend through; `corte frame --json` reports `effectiveDispersion` 0 otherwise. A rough pane blurs each color apart, three times the work of one.

#### Liquids

A `volume` fills a thing, as water fills a pool or blood a drop. Two things happen to the light in it, each said on its own with a distance in units of the world:

- `absorption` takes light. After `distance`, white light has turned `color`, and after twice as far, `color` times itself.
- `scattering` turns light aside, once every `distance` on average. What's behind fades, and the volume glows where it's lit.

Wine and tinted glass only absorb. Milk hardly absorbs and scatters every millimetre. The sea does both. With neither, a volume is clear and only bends the view.

corte measures how much of it each pixel sees through, from its surface to its far side or to what's solid behind it, whichever is nearer. So a pool is pale where it's shallow and deep where it's deep, and a drop bright at its rim and dark at its middle, with nothing painted. Lengthen the pool or scale the drop and the colors follow.

```ts
import { Space } from "corte-video"

const h = Space.tags
// Red wine, in a glass whose inside is a few centimetres wide.
export const wine = h.cylinder.scale([0.06, 0.05, 0.06]).material({
  roughness: 0.02, ior: 1.34, volume: { absorption: { color: "#7A0A1E", distance: 0.05 } },
})
// Milk: nothing absorbed, so all the light that goes in comes back out.
export const milk = h.cylinder.scale([0.06, 0.05, 0.06]).material({
  roughness: 0.2, ior: 1.35, volume: { scattering: { distance: 0.001, tint: "#FFF8E8" } },
})
// A drop of blood 8 mm across, on whatever it falls on.
export const drop = h.sphere.geometry({ radius: 0.004 }).scale([1, 0.45, 1]).material({
  roughness: 0.06, ior: 1.35,
  volume: { absorption: { color: "#620008", distance: 0.002 }, scattering: { distance: 0.013, tint: "#FF004B" } },
})
// A sea over its bed: turquoise where it's shallow, blue where it's deep.
export const sea = h.plane.geometry({ width: 200, height: 200 }).rotation([-90, 0, 0]).material({
  roughness: 0.03, ior: 1.33,
  volume: {
    absorption: { color: "#2E8C8A", distance: 4 },
    scattering: { distance: 8, tint: "#88DDFF", forward: 0.6 },
  },
})
```

- An open surface, as a sea's plane, is as deep as the eye goes under it: to the bed, or without end where nothing is under it, where only what it scatters shows.
- Scattering makes it glow where it's deep and lit: the sun, points and spots light it through their cones and shadows, and the sky from above. In the dark it only hides what's behind.
- A scattering's `tint` is a proportion, read in linear light: its strongest channel scatters every `distance` and the others less often, however dark the tint is. So `#FF0000` and `#400000` scatter alike, and black is refused. To scatter less, make `distance` longer. For none, say `scattering: false`.
- The tint shows where a volume is thin. Where it's deep and absorbs nothing, every color comes back out in the end and it looks white, as milk does. Give it a little `absorption` to color it there: `{ color: "#FFE9B0", distance: 0.01 }` turns that milk to cream.
- Setters merge a volume by its parts, and what a thing says goes over its model's the same way. A part left out stays as it was, so one that says only its `scattering` keeps the `absorption` before it. An `absorption` is said whole, as its color belongs to its distance. A `scattering` without `tint` or `forward` keeps those.
- `false` turns a part off, a model's too: `volume: { absorption: false }` clears tinted glass, which still bends the view and scatters what it did. With both off the volume is clear.
- `undefined` takes your own edit back, a `false` too, and what the model says shows again. A `scattering` said over a `false` starts from its defaults, a white `tint` and a `forward` of 0, and brings back nothing from before.
- The view bends once at entry according to `ior`. The ray crosses the actual triangles after placement, skinning and vertex displacement, even where the exit is outside the image. Air gaps between separate shells in the same draw add no absorption. The volume replaces both the base tint and `thickness`.
- Use a closed mesh wound outward, with the whole boundary in one material draw, or a single open surface facing the camera. A double-sided shell shades at its first entry. Shells before the camera's near plane don't count, and one the near plane cuts open isn't filled. For an underwater camera, use world fog to fill the view.
- A unit sphere at 60° incidence with `ior: 1.35` gives a chord of about 1.534 world units. A half-unit plate at the same angle gives 0.652. Increasing the mesh resolution brings the measured distances closer to smooth curves.

**What the renderer approximates**

The ray keeps its direction after the first bend. There is no second refraction or internal reflection at an exit. Overlapping shells, inconsistent winding and holes in a closed mesh can give incorrect lengths. Where a cutout, a clear alpha or a film's blended composite removes a surface, the next surface of the mesh behind it is drawn and the ray starts there. The intersection tests use whole triangles, so a hole in a wall farther along the ray still counts as a wall. A missing exit means open water.

A bent ray can hit an opaque object hidden from the camera, smaller than a pixel or outside the picture. It tests the placed triangles of each opaque draw included in this view, respecting winding, two-sided materials, the near and far planes, the view's clip plane, circular sprites, alpha cutoffs and shader cutouts. Only the first surviving hit counts. Its own shader, textures and lights give the color at the intersection. An open surface extends to that hit, or without end where the ray misses. With a closed shell, the view past the last exit follows the camera direction through that point, starting at the exit. This keeps a rod in a glass from appearing again behind itself.

When the view contains opaque draws, a ray gathers the light scattered by world fog in the air between shells and beyond the last exit, up to the first opaque hit or the end of the fog. Only the material between that light and the eye dims it. The air in front of the first surface keeps its own light. Inside the material, only its own scattering lights the path.

The renderer aims through the pixel center. With antialiasing, a triangle can cover only part of the pixel. The ray still starts at the center if that point, close to the covered part in 3D, lies on the same triangle or on one that shares a corner with it. Otherwise the ray starts on the covered part of the triangle. Where triangles are much smaller than a pixel, neighboring rays can start at slightly different points. A thin object seen through it can still alias as it moves. Roughness blurs neighboring refracted colors. Refracted rays sample material maps at full resolution (mip level zero), since adjacent rays can hit unrelated objects. Fine patterns can shimmer in the distance. The contact uses the shadow maps of the view and gets no screen-space ambient occlusion. A shader reading a camera image still sees only what that camera recorded. Transparent objects do not end the ray. With opaque draws present the contact pass shades the solid or sky directly, so it omits other transparent layers along that path. With no opaque draws the renderer samples the accumulated picture as for ordinary glass.

Scattering samples each occupied span at 24 points. Lighting from the surface to those points uses the entry tangent plane. The renderer approximates multiple scattering by dividing light from each lamp and the sun between a directional beam and diffuse light. In uniform illumination, scattering alone replaces the light it redirects. Absorption still dims the light. Dispersion traces absorption and displacement separately for each color and uses the central ray for scattered light.

**Cost**

With a volume in view, the GPU records transformed vertices and builds a hierarchy of bounding boxes per volume and per opaque batch. All volumes in a view share its opaque trees. Each tree needs 48 bytes per triangle and 64 bytes per group of four triangles, rounding the group count up to a power of two. The temporary position image uses 16 bytes per vertex plus row padding. An opaque batch also keeps 128 bytes of attributes per vertex plus 16 per custom attribute, counting every instance. The render reports an error if a batch exceeds the GPU storage binding limit.

Each volume tests its rays against each opaque batch. In the worst case a ray visits every triangle. Keeping neighboring triangles together in index order helps prune the search. With opaque draws, the temporary textures for paths, colors and distances use 100 bytes per pixel with one sample and 244 with four, plus 128 with dispersion. Volumes of the same kind reuse these textures in a view. With scattering fog, an extra pass per sample and color gathers the light beyond the last exit before rough glass blurs the contacts. Identical samples share the march. With antialiasing, checking the center costs an extra search of the mesh where the rasterizer moves the shading point, including along internal edges. The pass borrows the depth layer and restores it once per volume. Ordinary glass skips the trees and contact passes. Glass retains four shader picture inputs on a 16-texture GPU and six on an 18-texture GPU.

Matte and unlit surfaces disable transmission. A fully metallic surface reflects instead. A shader's composite edits the surface light before the view through it is added. Use `corte frame --json` to check `optics` on the first shutter sample. It lists the inherited values before instance fades, and for each part of a volume its `coefficients`: how much red, green and blue linear light it takes or scatters a unit. A part that's off is `false`. `transmission` is the number the material says. `effectiveTransmission` accounts for uniform metalness, and is `"per pixel"` where a transmission map, a metalness map or a shader can vary it across the surface, which `transmissionVariesBy` lists. It's worked out from the material: `corte frame` doesn't measure any pixel for it.

For imported glTF materials, corte reads transmission, IOR and thickness, their textures included: a window's panes and frame in one picture let light through only where it says. A positive thickness factor enables volume attenuation, which is the volume's `absorption`. The renderer keeps the linear color from the file. A zero green channel in the thickness map selects a thin wall. Positive samples use the measured path through the mesh. An opaque part keeps its volume unseen, with a `transmission` of 0: give it a `transmission` to see through it, a `volume` alone doesn't. Set an explicit material value to override a model. To restore it on a revised visor, use `.materials({ Visor: { transmission: undefined } })`. Zero turns transmission off.

### Ink and smoke with varying density

Use `h.volume(grid).medium(medium)` for smoke in air. The grid supplies its local
bounds and offset. A camera can move into it. There is no surface to reflect
light or bend the view. For ink in a bottle, give the same grid and medium to
a closed mesh as `.material({ volume: { ...medium, density: grid } })`.

```ts
import { Space } from "corte-video"

const h = Space.tags
const points = Space.list([-0.1, -0.2, 0, 0, 0.1, 0, 0.1, 0.3, 0], { size: 3 })
const smoke = Space.density(points, { radius: 0.4, cellSize: 0.025, particleVolume: 0.08 })
const medium: Space.Medium = {
  absorption: { color: "#444444", distance: 1 },
  scattering: { distance: 1, tint: "#B8D6FF", forward: 0.2 },
}
export const cloud = h.volume(smoke).medium(medium).position([0, 2, 0])
export const ink = h.sphere.material({ ior: 1.33, volume: { ...medium, density: smoke } })
```

Call `.medium` before adding the cloud to a scene. A first call with `{}` gives
clear air. Later calls keep omitted channels and merge scattering fields just
as on a mesh. Use `false` to disable a channel or `undefined` to withdraw an edit.
A cloud has no model to inherit from.

Move, rotate and scale the grid around its local origin before or after setting
the medium. Scaling changes how far light travels through it in world units.
When the camera is inside the smoke, the ray starts at the near plane. It
stops at the first opaque hit, the far plane or the
grid exit, whichever comes first. A zero grid or a medium with neither channel
leaves the picture unchanged. Each grid describes one instant. A film can
supply a different grid at every sample.

The renderer estimates the light reaching a free volume from the sun, points
and spots using the optical depth toward the eye. It also uses the sky.
The cloud casts no shadows. A lamp's `scatter` controls only `Space.Fog`, so
even a lamp with `scatter: 0` can light the smoke. A rectangle light illuminates
objects seen through the smoke without lighting the smoke directly.
Overlapping volumes composite in depth order like other transparent draws.
Their densities are not added together along a shared ray.

On a mesh only the overlap with the grid contributes. Making the mesh smaller
clips the field. How you apply the grid determines its coordinates.

- On a `Space.combine` part, give the grid in the part's coordinates before placement.
  An edit by that name, `.materials({ ink: { volume: { density } } })`, uses the same
  coordinates. In a nested combination the part that supplied the name sets its frame.
  A grid inherited from a part keeps the frame where it was given.
- On the combined mesh, `.material({ volume: { density } })` puts one grid across all
  its parts, in the combination's coordinates.
- On an unskinned glTF drawn directly, each rigid node uses its own local coordinates,
  including when several nodes share a material. This applies both to `.material`
  and to edits by material name. A skinned primitive uses model coordinates before
  fitting. The grid does not deform with individual joints. `Space.combine` flattens
  the model into a part, so a grid on that part uses the flattened mesh's coordinates.
- In `h.union`, `h.subtract` and `h.intersect`, a grid follows the operand where you
  paint it, including nested operands and rigid glTF nodes. A grid on the outer
  operation spans the solid. An edit by name follows the named part or node.

Keep `Space.Material` props as JSON and attach the grid in the view with `Space.Paint`
or on a `Space.Part`. A later `density: undefined` withdraws that setter's edit and
restores the underlying grid. With no grid the multiplier is 1 throughout the mesh.
A sample of 2 doubles both absorption and scattering per world unit. Neither changes `ior`.

Each corner must hold a finite non-negative number. A field with negative strengths
can cut an isosurface, but its final samples must stay non-negative here. Density varies
trilinearly between corners and is zero outside the grid. For a raw `Space.Grid<3, 1>`,
use `Space.field.toGrid(raw, { cellSize, low, high })` even if the input uses corners.
A centered grid interpolates between centers and holds the nearest center up to each
edge. A corner grid includes both endpoints. Choose a whole number of intervals on
each axis. Without explicit bounds the sampler adds a margin and aligns to the lattice.
Resampling can change the field between the original samples.

The GPU integrates each cell the refracted ray crosses inside the mesh, skipping air gaps.
It places the 24 scattering samples by accumulated density, then uses their world positions
for light distances and shadows. For a contained medium, incoming light uses the same
tangent-plane approximation as a uniform volume, with the accumulated optical
depth along the view ray.
Each draw with a grid adds four bytes per sample to the GPU's triangle hierarchy, padded
to a multiple of 16 bytes. The renderer checks computed values on the GPU.
Use `corte frame` to read the grid placement and the optical channels.
It reports `clear` when neither channel is active. In `corte frame --json`, look under
`optics[].volume.density`. In `Movie.inspect`, each item of `layout` can have the same
`optics` entries. They describe the first shutter sample.

- `boundary` is `"grid"` for free smoke (always in the `"object"` frame) and `"mesh"` for a contained medium.
- `source` names the producing column or an array. `cells` counts the samples on each
  axis. Look under `computes` for the runs behind the field.
- `frame` tells you where `low` and `high` were measured. `"object"` means the cloud or
  mesh as a whole, `"part"` a placed part or boolean operand and `"node"` a rigid glTF node named by `node`.
- `toObject` maps a point in that frame to the object before placing it in the world.
  Read three rows of four numbers. Each row multiplied by `[x, y, z, 1]` gives one
  coordinate. This includes nested part placements or the glTF pose and model fit.
  Copies share this transform even when they sit in different places.

For example, moving a part two units right leaves its grid bounds alone. The first
row of `toObject` is then `[1, 0, 0, 2]` for a grid on that part and `[1, 0, 0, 0]`
for a grid painted over the entire combination, with no other transforms.

For a contained medium these bounds describe the grid before the mesh clips it. Even a transformed bounding
box cannot tell which parts of the mesh a ray crosses. Inspection does not run the
GPU to check computed values. Render a frame to check those samples.

### Programmable materials

Use `Space.shader` when a finish needs the mesh, light or camera. Each block holds WGSL statements, written with the `Space.wgsl` tag, so what a block reads is part of its type. The same program can paint many meshes and take different values in each shutter sample. For a filter on the finished image, use `Pixels.filter`.

```ts
import { Space, Video } from "corte-video"
import { Schema } from "effect"

const Rim = Space.shader("Rim", {
  params: Schema.Struct({ ink: Schema.String, gain: Schema.Finite }),
  surface: Space.wgsl`
    let rim = 1.0 - abs(dot(surface.normal, input.viewDirection));
    surface.emission += params.ink * params.gain * rim * rim;`,
})

export const Glow = Space.view({
  name: "Glow",
  reads: { time: Video.Time },
  view: (h) => h.sphere
    .material({ color: "#091737", roughness: 0.4 })
    .material(Rim.with({ ink: "#40faff", gain: 2 + Math.sin(h.reads.time.age) })),
})
```

Give each program a distinct name. A parameter is read in the WGSL type its schema says: a number becomes an `f32`, a whole one (`Schema.Int`) an `i32` and one checked by `Schema.isUint32()` a `u32` (a minimum alone only checks values: `Schema.Natural` stays an `i32`), a boolean a `bool`, an opaque CSS color a linear `vec3f`, a fixed tuple of two to four of those a vector (`vec2i`, `vec4<bool>`), and two to four tuples of two to four numbers a matrix, one tuple a column, as WGSL and SkSL read it: a matrix printed in rows is written turned. `Space.Matrix` declares a `mat4x4f`, and `Space.matrix(placements)` makes one that does what `Space.placement` does: `(params.place * vec4f(p, 1.0)).xyz`. With only `in`, `Space.matrix([], { in: [placement] })`, it takes the world's points into a part's own coordinates, to read something measured on the part where the part is now. Whole numbers arrive to the last of their 32 bits. Pass time explicitly so a backward seek gives the same result. Use `.materials({ Glass: { shader: null } })` to clear a whole-model shader on one surface.

- **Vertex** runs after morphs, deformation fields and joints, before placement. Edit `vertex.position`, `vertex.normal` and `vertex.tangent` in local space. Update the directions when bending a surface. You can change `vertex.uv` and the RGB of `vertex.tint`. Tint comes from the instance, including its opacity in alpha. Set opacity on the material or placement so the renderer can sort transparent geometry. Supply `maxDisplacement` as an upper bound on travel in local units for camera depth and shadow fitting. Give the mesh enough vertices to describe the bend.
- **Cutout** runs in the camera and every shadow map. Put `discard` here. All fragment blocks read `input.localPosition` after displacement, `input.worldPosition`, `input.worldNormal`, `input.uv` and `input.tint`.
- **Surface** also reads `input.viewDirection`, a unit vector toward the camera in world space. Change linear RGB `surface.color` and `surface.emission`, the world-space `surface.normal` after normal mapping, or `surface.metalness` and `surface.roughness`. The usual lighting, fog and post effects follow. An unlit material keeps its color and emission.
- **Composite** runs after lighting, before fog. Use ``composite: { alpha: "preserve", wgsl: Space.wgsl`pixel *= vec3f(1.0, 0.8, 0.6);` }`` to edit linear RGB while keeping material coverage, depth and casting. With `alpha: "blend"`, `pixel` starts as straight linear RGBA with alpha 1. Set its alpha to control coverage. The renderer multiplies by texture coverage and material and instance opacity, then blends back to front. Blended shaders leave solid depth, normals and masks untouched. They cast only with `.shadow(true)`, using the mesh and its cutout.

#### Grids, lists and pictures a program reads

Every kind of program reads whole grids, lists and pictures the same way: `Space.shader`, `Space.post`, `Space.compute` and `Space.simulation`. Make each input once, with its name and shape, and interpolate its reads in a block: `${field.sample}(p)`. What a program's blocks interpolate is what it reads, and `.with` takes a value for each, by that name, beside the parameters and attributes. An input whose name isn't written out, or two inputs of one name and different shapes, fail the types. A program reads one input of a name: two made apart, even of one shape, are refused, so a declaration from a recipe never reads a film's own input by chance. Make an input once and interpolate it wherever it's read. A compute run and a simulation keep `count`, `rate` and `length` for themselves: an input or a parameter can't take those names.

- **A grid** holds numbers in cells along one, two or three axes over a box of the world: `Space.input.grid("field", { dimensions: 3, size: 1 })`, where `size` is the floats in a cell (1 by default). Past its box the input holds the edge cell, starts again from the other side or reads zeros, as its `edge` says: `"clamp"` (the default), `"repeat"` or `"zero"`. Give it a `Space.grid(values, { cells, low, high })`. The numbers run x fastest, then y, then z. `${field.sample}(point)` reads between the cells, `${field.load}(cell)` reads one cell and `${field.cells}()` counts them. Each number holds at its cell's middle; with `at: "corners"` the numbers sit on a lattice from `low` to `high` instead, the first at `low` and the last at `high`, as a color table (a `.cube` LUT) or heights measured at points are.
- **Grids** are many grids of one shape, each over a box of its own, read by index: `Space.input.grids("obstacles", { dimensions: 3, edge: "zero" })`, its `edge` for each. Give them `Space.grids([...])`. `${obstacles.sample}(i, point)` interpolates in grid `i`, `${obstacles.load}(i, cell)` reads one cell directly and `${obstacles.count}()` counts grids. An invalid grid index fails the frame.
- **A picture** is read over the 0–1 picture space, with `v` = 0 at the top, as `input.uv` reads it: `Space.input.picture("photo", { read: "color" })` for linear light or `read: "data"` for raw channels, with an `edge` as a grid's. Give it an `Assets.image`, pixels or a drawing sized with `Video.texture`, as a material map takes. Fragment blocks use the same mip filtering as material maps. Vertex blocks read level zero because vertices have no screen-space derivatives. A compute run or a simulation runs before anything is drawn, so it reads no pictures.
- **A list** holds entries in order: `Space.input.list("colors", { size: 3 })`, with `size` 1 by default. Give it a `Space.list(values, { size })`, read entry `i` with `${colors.load}(i)` and count them with `${colors.count}()`. A read past the last entry fails the frame, naming the program and the list. A vertex block can't count, so the types refuse a list there.

The numbers can be an array, a `Float32Array` or a `Space.compute` output, which stays on the GPU. A simulation reads numbers it holds, for its whole run. A program reads up to eight inputs. A surface program can sample up to six pictures. Glass binds three camera textures and skips the ambient occlusion map, leaving four to six pictures depending on the GPU.

```ts
import { Assets, Space } from "corte-video"
import { Schema } from "effect"

const noise = Space.input.picture("noise", { read: "data" })
const Wipe = Space.shader("Wipe", {
  params: Schema.Struct({ progress: Schema.Finite }),
  cutout: Space.wgsl`if (${noise.sample}(input.uv).r < params.progress) { discard; }`,
  surface: Space.wgsl`
    let edge = ${noise.sample}(input.uv).r - params.progress;
    surface.emission += vec3f(3.0, 0.45, 0.08) * exp(-32.0 * edge);`,
})
const grain = Assets.image("Grain", new URL("./grain.png", import.meta.url))
export const mask = Space.tags.box.material(Wipe.with({ progress: 0.4, noise: grain }))
```

A grid of numbers places a field in the world. Here a height map 64 cells a side tints the ground, and a list of three colors picks a band:

```ts
import { Space } from "corte-video"
import { Schema } from "effect"

const side = 64
const heights = Float32Array.from({ length: side * side }, (_, i) =>
  Math.sin((i % side) / 6) * Math.cos(Math.floor(i / side) / 6),
)
const height = Space.input.grid("height", { dimensions: 2 })
const colors = Space.input.list("colors", { size: 3 })
const Bands = Space.shader("Bands", {
  surface: Space.wgsl`
    let h = ${height.sample}(input.worldPosition.xz) * 0.5 + 0.5;
    surface.color = ${colors.load}(min(u32(h * 3.0), ${colors.count}() - 1u));`,
})
export const ground = Space.tags.plane.geometry({ width: 8, height: 8 }).rotation([-90, 0, 0]).material(
  Bands.with({
    height: Space.grid(heights, { cells: [side, side], low: [-4, -4], high: [4, 4] }),
    colors: Space.list([0.1, 0.3, 0.1, 0.5, 0.45, 0.3, 0.9, 0.9, 0.95], { size: 3 }),
  }),
)
```

#### Attributes that vary across vertices and copies

A field of grass can share a mesh and a material. Give each blade a phase and each vertex a flexibility. The two top corners can bend while the bottom corners stay planted.

```ts
import { Space } from "corte-video"
import { Schema } from "effect"

const Wind = Space.shader("Wind", {
  params: Schema.Struct({ time: Schema.Finite }),
  attributes: {
    phase: { step: "instance", size: 1 },
    flex: { step: "vertex", size: 1 },
  },
  vertex: {
    maxDisplacement: (_, { flex }) => flex.reduce((peak, n) => Math.max(peak, Math.abs(n)), 0),
    wgsl: Space.wgsl`vertex.position.x += attributes.flex * sin(params.time + attributes.phase);`,
  },
})

const blades = [{ x: -1, phase: 0 }, { x: 0, phase: 1 }, { x: 1, phase: 2 }]
const h = Space.tags
export const meadow = (time: number) => h.instances
  .placements(blades.map(({ x }): Space.Instance => ({ position: [x, 0, 0] })))
  .children(h.plane.material(Wind.with({ time, phase: blades.map(({ phase }) => phase), flex: new Float32Array([0.3, 0.3, 0, 0]) })))
```

Pass the same ordered collection to both projections when you sort or filter the blades. Attributes go by a row's index, and a row's `key` doesn't move them: made from the same sorted list as the rows, each stays with its copy. An instance attribute has one row per placement in the nearest batch, including invisible rows and rows for other variants. A nested batch starts its own numbering. Outside a batch use one row. Each camera and shadow map keeps the original row through sorting.

A vertex attribute has one row per vertex in the original mesh's `positions`, even when painting only a named material. The GPU interpolates these rows across triangles. Instance values stay constant. Read both as `attributes.NAME` in vertex, cutout, surface and composite blocks.

Declare up to four attributes. Size 1 gives an `f32`, sizes 2–4 give `vec2f`, `vec3f` or `vec4f`. Supply packed numbers in row order as a flat array or `Float32Array`, in the one object `.with` takes, beside the parameters and inputs. Give each its own name. Each call captures a complete sample, so you can reuse the input array. The displacement bound receives the same values rounded to GPU precision. The renderer compares each column with its previous contents and uploads only changed pages when it can reuse the buffer.

Check `shaders[].attributes` in `corte frame --json` for each name, step, size, row count, byte length and first row. Byte length describes the bound values. Actual transfers depend on the buffers available for that frame.

Run `corte frame examples/features/Shaders.ts --at 8s --output wind.png --json` in the repository. Its `shaders` section gives the applied programs, their parameter values, displacement bounds and input keys at the first shutter sample. The example also shows a camera-dependent hologram and a dissolving sculpture.

#### Functions shared between programs

Write a function once with `Space.declare` and interpolate it where code calls it: `${noise}(p, seed)`. A material and a camera effect can then share one seeded field, each at its own scale and coordinates. A declaration that calls another interpolates it the same way.

```ts
import { Space } from "corte-video"
import { Schema } from "effect"

const hash = Space.declare`fn hash(cell: vec3i, seed: u32) -> f32 {
  let h = bitcast<vec3u>(cell) * vec3u(1597334673u, 3812015801u, 2798796415u);
  return f32(((h.x ^ h.y ^ h.z ^ seed) * 747796405u) >> 8u) / 16777216.0;
}`
const noise = Space.declare`fn noise(p: vec3f, seed: u32) -> f32 {
  let i = vec3i(floor(p));
  let s = smoothstep(vec3f(0.0), vec3f(1.0), fract(p));
  let a = mix(${hash}(i, seed), ${hash}(i + vec3i(1, 0, 0), seed), s.x);
  let b = mix(${hash}(i + vec3i(0, 1, 0), seed), ${hash}(i + vec3i(1, 1, 0), seed), s.x);
  let c = mix(${hash}(i + vec3i(0, 0, 1), seed), ${hash}(i + vec3i(1, 0, 1), seed), s.x);
  let d = mix(${hash}(i + vec3i(0, 1, 1), seed), ${hash}(i + vec3i(1, 1, 1), seed), s.x);
  return mix(mix(a, b, s.y), mix(c, d, s.y), s.z);
}`

const Patchy = Space.shader("Patchy", {
  params: Schema.Struct({ seed: Schema.Int }),
  surface: Space.wgsl`
    let wide = ${noise}(input.worldPosition * 0.9, u32(params.seed));
    let fine = ${noise}(vec3f(input.uv * 36.0, 0.5), u32(params.seed) + 1u);
    surface.roughness = mix(0.06, 0.78, 0.7 * wide + 0.3 * fine);`,
})
const Heat = Space.post("Heat", {
  params: Schema.Struct({ seed: Schema.Int, time: Schema.Finite }),
  wgsl: Space.wgsl`
    let n = ${noise}(vec3f(input.screenUV * vec2f(7.0, 19.0), params.time), u32(params.seed));
    pixel = colorAt(input.screenUV + vec2f(n - 0.5, 0.0) * 0.007);`,
})

const h = Space.tags
export const shot = (time: number) => h.world
  .camera({ position: [0, 2, 6], target: [0, 0, 0], projection: { kind: "perspective", fov: 38 } })
  .post(Heat.with({ seed: 7, time }))
  .children(h.box.geometry({ width: 6, height: 0.1, depth: 4 }).material({ metalness: 1 }).material(Patchy.with({ seed: 7 })))
```

Each `Space.declare` holds one `fn`, `struct`, `const` or `alias`; `Space.wgsl` holds a block's statements, or a fragment of them that goes in where another block interpolates it. Code reaches only what it interpolates: a block that writes `hash(...)` by name doesn't compile, even when `noise` calls it. Each declaration gets a name of its own in the compiled program, so two declarations with one name, or a name corte uses inside, never collide.

A declaration can read inputs too: what it interpolates, a program that interpolates it reads, and `.with` asks for. A function that should read whichever grid it's given is a TypeScript function that makes a declaration for each: ``const height = (ground: typeof terrain) => Space.declare`fn height(p: vec3f) -> f32 { return ${ground.sample}(p.xz); }` ``. Pass a function `params`, `input` and positions as arguments. It can call `colorAt`, and it takes the limits of the block that calls it: a function with `discard` belongs in a cutout, one that samples a camera pass runs where the calling block may, and `dpdx` or `fwidth` works only in fragment blocks.

A program receives each declaration once, however many paths lead to it, and each compiled stage only what its blocks call, so an unused declaration adds nothing. A compile error names the declaration and its line. `shaders[].declarations` in `corte frame --json` lists what each program links, dependencies first.

Procedural detail isn't filtered. Fade a fine scale where one pixel spans more than a cell, using `dpdx` and `dpdy` of its coordinates, or it swims as the camera moves. [`examples/features/Fields.ts`](https://github.com/fedeya/corte/blob/main/examples/features/Fields.ts) does this. Integer arithmetic, as in `hash` above, gives the same values on every GPU. SkSL has no unsigned integers or bit operators, so a `Pixels.source` needs a float hash of its own. Don't expect it to match WGSL pixel for pixel: the same float hash agreed within one 8-bit step between SkSL on the GPU and WGSL, but Skia on the CPU differed in 0.03% of pixels.

### Shadows over a photo or video

Put the world over the footage and leave its background clear. Place a receiver where the photographed floor or wall would be. Light it with the sun, a point light or a spotlight. Only the shadow and the subject cover the footage, even as the camera or light moves.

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

The default shadow is black. An opaque CSS `color` tints it and `opacity` scales it from 0 to 1 (default 1). The recipe replaces the shader and enables lighting. Without a shadow the receiver is transparent.

To make a custom finish, read `input.shadow` in a composite block. It measures the share of diffuse light blocked at the surface using linear Rec. 709 luminance before material color. Sky, ambient and other lights fill in the shadow. Zero means no light blocked, including on unlit surfaces and in complete darkness. One means all of it was blocked. For example, tint the shadows of a solid object with `{ alpha: "preserve", wgsl: "pixel = mix(pixel, vec3f(0.1, 0.04, 0.2), input.shadow);" }`.

### Local reflections

A shiny surface reflects the sky by default. Set `.reflections("surroundings")` on a mesh or group to reflect nearby objects, even those behind the camera. A car's paint then shows the tunnel lights going by and the car overtaking it. Move a light, recolor it or remove it and its reflection follows.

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

The capture leaves out the object itself. Put a car's body, wheels and glass in `h.group.reflections("surroundings").children(body, wheels, glass)` to share a single capture. Keep the road outside so it shows in the paint. At each shutter sample, Space captures the world from the center of the group's bounds, then corrects for the distance to nearby objects. The base and clear coat blur the reflection according to their own roughness. Open areas show the sky or panorama.

A named surface takes precedence over its mesh, which takes precedence over its group. For example, set `"sky"` on a badge inside a reflective group to keep the sky in the badge. Copies placed by `h.instances` see one another. Reflections have one bounce. A local capture sees the base of a flat mirror. Other shiny objects in captures and camera passes reflect the sky.

Each local capture draws six views. A group whose visible surfaces all override its lighting needs no capture of its own. Each view sorts transparent surfaces by their centers. When panes overlap, the combined color uses the nearest visible surface for parallax. At 1080p, a cube with 512 pixels per side uses about 34 MB and took 4 to 5 ms per frame on an M5 Max. A world supports up to 21 simultaneous captures. `corte frame` reports the groups and how many objects each leaves out.

### Light from what's round a thing

A matte surface gets its light from all round from the sky by default. Set `.ambient("surroundings")` on a mesh or group to light it with what's round it as well: a lit red panel beside a white housing tints the face toward it red, as a bounce card does on a set. The panel needn't be in the picture. The tint fades as the panel moves away or turns, and goes when something opaque stands between them or the panel's lamp goes out. What glows lights what's round it too, so a screen's blue falls on the face in front of it.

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

It replaces light as well as adding it. What's round the housing hides the sky behind it, so the face toward the panel loses as much of the sky's light as the panel covers, and a thing in a dark room gets darker. Ambient occlusion and this hide the same sky once, not twice. The sun and the lamps reach the housing as before.

It sees the world as `"surroundings"` reflections do, and shares that view when a group sets both: from the middle of the group's bounds at each shutter sample, leaving out its own things. A group's own things don't light each other, so keep the panel out of the housing's group, or give each part that should take another's color its own `.ambient("surroundings")`. Inside such a group, a part or a named surface can say `"sky"`. Copies placed by `h.instances` light one another. There's one bounce: in a mirror, and in what a group sees, things are lit by the sky alone.

Each such group draws six small views a frame, 128 pixels a side when nothing reflects its surroundings, and shares the 21 views a world supports with the reflections. On an M5 Max at 1080p it added about 1.5 ms to a frame of the corner above, and up to 5 ms with the housing filling the frame. `corte frame` lists each group and how many things it leaves out. `benchmarks/space-bounce.ts` measures the corner against a reference that integrates the panel's light.

### Water and wet floors

In a perspective shot, use `"planar"` on a plane to see nearby objects in the material, even after they leave the picture. Move the floor or its group and the reflected view follows.

```ts
import { Space } from "corte-video"

const h = Space.tags
export const floor = h.plane
  .geometry({ width: 16, height: 16 })
  .rotation([-90, 0, 0])
  .material({ color: "#364554", roughness: 0.11, coat: { strength: 0.32, roughness: 0.028 } })
  .reflections("planar")
```

A plain color has no reflection. Give the material roughness or a coat. A matte base can still reflect through a coat. A normal map or a shader's `surface.normal` bends the base reflection. The coat follows the interpolated geometry normal. For waves, move vertices of a subdivided plane in a shader with `maxDisplacement`, or use a deformation field or grid. Keep the camera outside the displaced sheet. It can cross the height of the water beyond the sheet’s edges. The reference plane is the local XY plane at rest, including for `h.mesh(Space.plane(...))`.

Each distinct plane needs a reflected view with color and depth, taking two shader texture inputs. Coplanar tiles share it. Planar surfaces and automatic mirrors omit one another from these views. A plane replaces inherited `"surroundings"` reflections and leaves `ambient` alone. The view holds one layer of depth. A hidden object can disappear, particularly near a steep wave or the edge of the view. A miss keeps the sky. Use `"surroundings"` for curved objects or an orthographic shot.

### Flat mirrors

Use `.reflections("mirror")` for a sharp mirror at full strength. Like `"sky"` and `"surroundings"`, this setting can go on a single object, a group or a set of instances. The camera follows each flat surface at every shutter sample.

```ts
import { Space } from "corte-video"

export const floor = Space.tags.plane
  .geometry({ width: 20, height: 20 })
  .rotation([-90, 0, 0])
  .material({ color: "#192D41" })
  .reflections({ kind: "mirror", strength: 0.8, roughness: 0.2, blur: 12 })
```

Lower `strength` toward zero to reveal the base material, including its inherited lighting. At zero the mirror pass disappears. A mirror works over matte and unlit materials too. Where the reflection is transparent, the base stays visible. Raise `roughness` from zero to one to soften distant reflections more than contact points. Add `blur` for a uniform radius in raster pixels, zero by default. Only rough reflections request depth.

For a flat mesh with named surfaces, `h.mesh(sign).materials({ Glass: { reflections: "mirror" } })` leaves the frame alone. Use `exclude: [display]` with a layer from `Space.layer("Display")` to hide a monitor from the mirror. Surface mirrors omit one another. Coplanar copies with the same exclusions share a view. Each distinct plane needs another full-size view. `corte frame` reports the receivers, their settings and the views they request.

Automatic mirrors need an undeformed plane in local XY. For an offset, bent or imported surface, specify the reflection plane yourself in a camera pass. To customize the shader on a mirror, read a pass with `mirror: "surface"` in that shader.

### Camera passes

A monitor, a mirror and a depth-aware overlay can all use another view of the same world. `Space.pass` describes that view. Bind its outputs to a shader's `surface` or `composite` block. The GPU draws each requested view once per shutter sample, sharing the main view's posed meshes, lights and shadow maps. Removing the last binding removes the pass.

```ts
import { Space } from "corte-video"
import { Schema } from "effect"

const mirror = Space.pass("Floor", { mirror: "surface" })
const room = Space.input.pass("room", "color")
const Glass = Space.shader("Glass", {
  params: Schema.Struct({ strength: Schema.Finite }),
  surface: Space.wgsl`
    let reflected = ${room.sample}(input.screenUV);
    surface.color = mix(surface.color, reflected.rgb, reflected.a * params.strength);`,
})
export const stage = Space.tags.world
  .camera({ position: [2, 3, 6], projection: { kind: "perspective", fov: 40 } })
  .children(
    Space.tags.box.position([0, 0.5, 0]).material({ color: "orange" }),
    Space.tags.plane.geometry({ width: 10, height: 10 }).rotation([-90, 0, 0]).shadow(false)
      .material({ color: "#13253A", unlit: true })
      .material(Glass.with({ strength: 0.7, room: mirror.color })),
  )
```

The mirror reflects the main camera and clips the far side of the plane. A point on the plane has the same `input.screenUV` in both views. Use `mirror: "surface"` for the local XY plane of the reader. It follows the final placement even when you apply the material before moving the plane. For a plane independent of its reader, give `mirror` a world-space `{ point, normal }` or `{ placements: [parent, floor] }`, outermost first. Explicit mirrors omit their own readers and respect `exclude`, so you can direct which other mirrors they see.

For a monitor, pass `{ camera }` instead. It accepts the same camera as `h.world.camera`, including `studio.camera("Overhead")`. Sample at `input.uv` to fit the view to the monitor. With no camera or mirror the pass uses the main camera. An optional `clip` keeps the half-space its normal points toward. It accepts either explicit plane definition.

| Channel | Value | What the shader reads |
| --- | --- | --- |
| `"color"` | `shot.color` | Straight linear RGBA, including translucent surfaces, fog and background, before outlines, lens effects and tone mapping |
| `"depth"` | `shot.depth` | Red holds the distance along the camera's forward axis in world units, like `input.depth`. Alpha is zero on a miss |
| `"normal"` | `shot.normal` | Signed XYZ in view space, right, up and forward. Alpha is zero on a miss |
| `"mask"` | `shot.mask(product)` | One where the nearest solid belongs to the selected layer, zero elsewhere |

All outputs use the frame size. Use `input.screenSize`, a `vec2f` of raster width and height, to offset a sample by pixels. Screen coordinates start at the top left and run to one at the bottom right. Sampling clamps at the edges. Color uses linear filtering. Data uses the nearest pixel and the closest covered solid sample. Transparent surfaces contribute only to color. Make each read with `Space.input.pass(name, channel)`, as `Space.input.pass("room", "color")`, interpolate `${room.sample}(uv)` in a block, and give `.with` the pass's output under that name. The types refuse a camera read in vertex and cutout blocks, because shadows run before the cameras, and in `Space.compute` and `Space.simulation`, which run before any camera draws.

Create a selection with `const product = Space.layer("Product")` and assign it with `.material({ layer: product })`. An absent or fully hidden layer has an empty mask. Layers are identified by name within the world, up to 1,023 names per sample. A pass omits all surfaces that read it. To keep a second monitor out of a view, assign its surface a layer and list it in `exclude`. Exclusions affect visibility, while shadow maps are shared. Circular dependencies report the involved pass names. Give different views distinct names.

Run `corte frame examples/features/Passes.ts --at 2s --output glass.png --json`. The radio's reflection uses color and depth from a single mirrored camera. The `passes` array shows the planned order, camera directions, outputs, readers and exclusions for the first shutter sample.

### Effects on the main camera

Use `Space.post` to edit the whole view while its depth, normals and layer masks are still available. Here the first effect darkens distant objects. The second warms just the box, using the color left by the first.

```ts
import { Space } from "corte-video"
import { Schema } from "effect"

const h = Space.tags
const hero = Space.layer("Hero")
const Fade = Space.post("Fade", {
  params: Schema.Struct({ start: Schema.Finite }),
  wgsl: Space.wgsl`let z = depthAt(input.screenUV);
    if (z.hit) {
      let fade = smoothstep(params.start, params.start + 3.0, z.distance);
      pixel = vec4f(pixel.rgb * (1.0 - 0.7 * fade), pixel.a);
    }`,
})
const subject = Space.input.layer("subject")
const Warm = Space.post("Warm", {
  wgsl: Space.wgsl`let amount = ${subject.sample}(input.screenUV);
    pixel = vec4f(pixel.rgb * mix(vec3f(1), vec3f(1.4, 1, 0.7), amount), pixel.a);`,
})
export const shot = h.world
  .camera({ position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } })
  .post(Fade.with({ start: 4 }), Warm.with({ subject: hero }))
  .children(h.box.material({ layer: hero }), h.sphere.position([1.5, 0, -2]))
```

Each `.post(...effects)` appends in order. Arrays work too, and `false`, `null` and `undefined` skip an effect. The chain runs once per main camera shutter sample, after fog, outlines and translucent surfaces and before light rays, focus, bloom and tone mapping. Pass time in `params` to animate it.

Edit `pixel`, a straight linear RGBA value that can carry highlights above one. Use `input.screenUV` from the top left and `input.screenSize` in pixels. All camera reads clamp at the edges.

| Read | Result |
| --- | --- |
| `colorAt(uv)` | Previous color, filtered linearly in premultiplied form and returned as straight RGBA |
| `depthAt(uv)` | Check `.hit` before using `.distance` along the camera's forward axis in world units. An orthographic camera can see solids at zero or negative distances |
| `normalAt(uv)` | View-space XYZ, zero on a miss |
| `${subject.sample}(uv)` | For a `Space.input.layer` given a `Space.layer`, as above: one where the box is visible and zero elsewhere |

Depth, normals and masks use the nearest pixel and describe the original closest solid. Transparent surfaces contribute to color. Moving color in an earlier effect leaves those geometry reads in place.

You can also read grids, lists, pictures and `Space.pass` outputs as in a material shader. Only a named pass asks for another view. A mirror needs an explicit plane because a screen effect has no surface. Only an effect reads a layer of the main camera: a material is drawn in that camera, so it reads a `Space.pass` mask instead. Give each program a distinct name. Use `Space.Environment` for reusable lighting presets and attach effects with `.post`.

Look under `shaders` in `corte frame --json` for `post[0]`, `post[1]` and their parameters, camera reads and inputs.

### Lamps and the sky

```ts
import { Space } from "corte-video"

export const dusk = Space.tags.world.camera({ position: [0, 1, 6], projection: { kind: "perspective", fov: 40 } }).environment({
  sky: { kind: "gradient", zenith: "#3E6FD6", horizon: "#F7C99B", ground: "#5A4E58", sun: { size: 2.5, glow: 1.5 } },
  fog: { color: "#F2CDA8", near: 6, far: 40, height: { base: 0.2, falloff: 1.2 } },
  bloom: { strength: 0.9, threshold: 1, radius: 30 },
  rays: { strength: 0.5 },
}).children(
  Space.tags.box,
  Space.tags.pointLight.position([2.6, 0.8, 1.2]).style({ color: "#FF4FA8", intensity: 2.5, range: 4 }),
  Space.tags.spotLight.position([-3, 4, 2]).target({ world: [-1.6, 0, 0] })
    .style({ color: "#9FE8FF", intensity: 3, range: 9, angle: 35 }),
)
```

The sun sits in the sky where the `light` comes from.

A point light shines in every direction. A wall can block the bulb on one side and a table below it. A point light draws the casters six times, a spot once. To reuse a lamp as a fill that shines through objects, call `lamp.style({ shadow: false })`. The original lamp keeps its settings. Check `lights` in `corte frame --json` for world positions and which lights cast shadows.

### Rectangle lights

Use `h.rectAreaLight` for a softbox, an LED panel or a window. The rectangle measures `width` by `height` in world units, with its middle at `position` and its face toward `target`. Its `intensity` sets the brightness at the target with a clear path from the entire panel. A large or nearby panel wraps a soft, wide gradient around an object. A small or distant one gives a harder, narrower gradient. A shiny surface shows the panel's shape in the highlight, crisp on a smooth surface and spread out on a rough one.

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

| Field | Says |
|---|---|
| `width`, `height` | Its size in world units. The height runs as near to `up` as it can, the width across it. A larger panel gives softer light |
| `intensity` | At the default of 1, a white matte card at `target` facing the panel looks as bright as its `color` when nothing blocks the panel, regardless of its size and distance |
| `.target(...)` | What its face points at: `{ local }`, a point of its group, or `{ world }` |
| `.up(direction)` | Turns it round its aim, a direction in its group as its position is: `[0, 1, 0]` by default. A strip over a table running across it takes `.up([1, 0, 0])`. Aimed straight along `up`, as a top light aimed down is, its height runs along z, so give a top light an `up` |
| `shadow` | Whether objects block the panel. Defaults to `true`. Set it to `false` for an unobstructed fill |
| `scatter` | Its share of a fog that scatters, 1 by default, as a lamp's |

It shines from its front only, and is brightest straight ahead. In a group it's placed, turned and sized with the group: a group twice as big makes it twice as wide and tall, and a group stretched one way stretches its sides, though it stays a rectangle.

**Things block the panel by default.** Move a black card between the panel and a product. Its edge cuts across the reflection while the rest of the panel still lights the floor. Widen the panel to spread the penumbra along its width, turn it with `.up([1, 0, 0])` to turn that spread with it, or bring the card close to the floor to sharpen the edge. For fill that passes through things, use `.style({ width: 2, height: 1, color: "#FFFFFF", shadow: false })`. The usual mesh choices apply. Use `.shadow({ cast: false })` to keep an object from blocking light, or `.shadow({ receive: false })` to light it from the entire face.

- **Rigid objects.** Space traces segments to 32 positions across the panel where something could block it. It can add 16 near a grazing edge and 32 each for a narrow highlight and a narrow clear coat reflection. Each pixel keeps its pattern across frames. A thin bar or gap can fall between samples, and moving edges can show grain. Space uses GPU ray queries when available and a triangle hierarchy in the shader elsewhere.
- **Cutouts and moving vertices.** For a skinned mesh, a vertex shader or a surface whose alpha can cut holes, Space draws depth from 60 positions on the panel. Each sees six faces of 256 × 256 pixels, about 90 MiB per mapped panel before packing. A rigid mesh with a known opaque picture or a shader that only changes color can still use rays.
- **When both kinds cast shadows**, Space keeps the rays for the share of light that passes through every depth view. A fully clear mask leaves the rigid object's reflection pattern intact. For the rest, Space checks both kinds of blocker at the same fixed positions. If one view is fully blocked, only those fixed positions count. Check close contact and small highlights in motion. A cutout edge can move between depth samples and let light through even when it should block the whole panel.
- **Cost.** A mixed shot can pay for both the depth views and the full set of rays. If the shot exceeds the device's tracing limits, Space can move whole meshes to depth views when a caster already needs them or when a caster uses a known opaque picture for alpha testing or a color-only shader. Those meshes have the same limits on contact detail. With only plain rigid geometry, exceeding the limit gives an error. For a fill that needs no shadows, set `shadow: false`.
- **It isn't drawn.** The camera doesn't see the panel, only what it lights and its highlight in shiny things. To show it in the picture, put a plane there, `unlit`, in its color. A group that reflects its `surroundings` then shows that plane as well as the panel's own highlight, twice as bright where they meet: keep the plane out of what such a group sees, or leave it out.
- **It shows in a fog that scatters** in front of its face, as if all its light came from its middle, with visibility sampled along the path through the fog.

`corte frame` lists each panel's size, face direction, height direction, color, intensity and shadow setting. In `corte frame --json`, `lights[].shadowed` reports whether shadows are enabled for that panel at the first shutter sample. It doesn't tell you whether a particular pixel is in shadow. For example, a panel with `shadowed: true` can light the entire floor when the card moves out of the way.

For an unobstructed panel, Space integrates light over the rectangle using Lambert's formula for matte light and linearly transformed cosines (Heitz, Dupuy, Hill and Neubelt, 2016) fitted to Space's own GGX for glossy light. Against a sum over the panel's face, point by point, a matte or a glossy surface seen square on shows within one level of 255 everywhere, and at 30° too. Seen at 60°, a glossy highlight is within 10 levels, 4 on average, its edges least exact. A material's layers shape that light as they shape a lamp's. `anisotropy` stretches the highlight along the surface, a thin film colors it, and `sheen` adds the fibres' glow, worked out from the panel's middle.

### Shadow controls

The sun, point lights, spots and rectangle lights cast shadows by default. That includes the sun you get when you omit `light` without a panorama or imported lights. To keep that sun but remove its shadows, use `light: { direction: [-1, 2, 1.5], shadow: false }`. Use `light: false` to remove both sun and ambient light.

For the sun, a point light or a spot, omitting `shadow`, setting it to `true` and passing `{}` use the same automatic settings. Give one of these lights a `Space.Shadow` preset for a particular edge or resolution. A rectangle light takes only `true` or `false`, and its size shapes the edge. Maps share an array on the GPU. Each additional shadowed lamp costs memory and drawing time. For large light rigs use `shadow: false` on fills that need no shadows.

```ts
import { Space } from "corte-video"

const h = Space.tags
const edge: Space.Shadow = {
  resolution: 1024,
  softness: 0.12,
  intensity: 0.8,
  bias: -0.00001,
  normalBias: 0.01,
}

export const studio = h.group(
  h.pointLight.position([0, 3, 1]).style({ color: "#FFF1DE", range: 8, shadow: edge }),
  h.box.position([0, 1, 0]).shadow({ cast: true, receive: false }),
  h.plane.rotation([-90, 0, 0]).shadow({ cast: false, receive: true }),
)
```

- `resolution` is the number of texels per side of each view, an integer from 1 to 4096. A point defaults to 682 per face, a spot to 2048. The sun uses twice the longer side of the picture, between 1024 and 4096. Doubling the resolution quadruples the texels.
- `shadow.softness` is a filter radius in world units. Use 0 for a sharp edge. The sun defaults to 0.05 on surfaces. Point lights and spots use a small automatic filter. A spot's outer `softness` still controls the fade across the cone.
- `shadow.intensity` removes a share of the direct light blocked by the caster, in the air and on surfaces. It defaults to 1. At 0 the light skips its shadow maps entirely. The lamp's own `intensity` controls brightness.
- Leave the offsets automatic unless you see speckles or a gap at a contact. `bias` adds to the normalized comparison depth, between −1 and 1, default 0. A small negative adjustment can reduce speckles. `normalBias` replaces the automatic distance by which the receiver moves along its normal for the lookup, in world units. It applies only to surfaces.
- Each new `.style({ shadow: … })` replaces the light's whole shadow preset. On a mesh, repeated `.shadow({ cast, receive })` calls update just the fields you give. A boolean edits casting alone. Lit solids receive by default. Blended composites and transmissive surfaces default to casting off, other surfaces cast at opacity 0.5 or greater. Ambient occlusion is independent.

At the first shutter sample, `corte frame --json` reports the light settings in `lights` and effective choices in `shadowSurfaces`. An `auto` value depends on the picture or the receiver. Named surfaces appear under their mesh as `.materials.Glass`, for example. Unlit surfaces receive no shadows. Camera-facing sprites, ribbons and point clouds never cast. When visible copies of the same surface fall on both sides of the opacity threshold, `cast` reads `material`.

### Light in the fog

A lighthouse's beam in fog has a body: the light is seen in the air it crosses, not only where it lands. Give the fog a `scatter` and every lamp, every rectangle light and the sun light the fog they cross as they light things. Headlights in rain, a projector's cone over a cinema, a torch in a cave and sunbeams between trees are all this: a lamp and the fog, with nothing drawn for the beam. The lamp can be out of the frame.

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

The fog is as thick as it fades things: none before `near`, whole by `far`, thinner above its `height`'s base, so the air nearer the camera than `near` shows no light: keep `near` short of the beams. Its `color` is the light it has from all round, and a lamp adds to it where it reaches.

| Field | Says |
|---|---|
| `scatter.strength` | How bright the light shows: 1 by default, as bright as a white wall the light falls on square where the fog is whole. A narrow beam holds little fog, so raise it, or the lamp's `intensity` |
| `scatter.forward` | How much more light goes on ahead than aside, from 0 to 0.9: 0.2 by default. Higher, lamps facing the camera flare and beams seen across dim |
| a lamp's or the light's `scatter` | Its share, 1 by default. 0 keeps a fill light, or the sun whose haze the fog's color already is, out of the air |

What blocks a point light, a spot, a rectangle light or the sun shadows the fog behind it by default. Set `shadow: false` on a light to let it shine through. Lights imported from glTF still shine through objects. What stands between the camera and the beam hides the part behind it, and a clear thing veils it. Each frame is worked out from that frame alone, so a seek, a frame drawn alone and a frame drawn in sequence are the same.

`corte frame` lists the lights the fog shows under `fog`, with each one's share and whether it's shadowed in the fog, and says which light the fog through things. Transparent surfaces share a grid of scattered light at 64 depths, sampled about every eight pixels. A stack of panes can reuse the same lighting. Interpolation can soften narrow beams and shadow edges in the fog seen through them.

### A sky from a panorama

A product shot gets most of its look from the room round it: the softboxes that line a chrome edge, the window that falls soft across a matte bottle. A sky can be a picture of such a place, a panorama of all round, and light the world as the place was. Use an HDR or an EXR file named with `Assets.image`, as HDRI sites such as [Poly Haven](https://polyhaven.com/hdris) give them, or a `Space.Panorama` made in code. Pass the value to the sky.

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
| `strength` | How bright it is, its light and where it's drawn alike: 1 by default, as the picture holds it, 2 twice as bright |
| `rotation` | Turns it round, in degrees, as a thing's `rotation` does: `[0, 90, 0]` brings what was to the right of a camera on +z in front of it |
| `blur` | From 0 to 1, how blurred it's drawn behind the world, as a lens focused near would; its light stays as it was |
| `shown` | Drawn where nothing covers, on by default. `false` lights the world with it and leaves the `background`, or nothing, to lay the world over a picture of your own |

The panorama's middle is what a camera on +z looking at the origin sees past it. It lights at its own `strength`, so a world with a panorama sky refuses a light's `ambient`, `sky` and `ground`, and it has no sun unless it has a `light`: give it one, pointing at the panorama's sun or brightest lamp, for shadows, and turn the light with it when you turn the panorama. A matte surface takes the panorama's light from the whole half of it that it faces; a smooth one reflects it sharp, and a rough one as blurred as its roughness. To change the place as the film plays, pass a different panorama. A PNG or a JPEG works too, but holds nothing brighter than white, so a sun or a lamp in it lights no more than a white wall: for light, use an HDR or an EXR. A panorama that isn't twice as wide as it's high fails as its world gets ready. An HDR or an EXR is light for a sky: given to a material or drawn flat with `h.image`, it fails saying so.

A sky built outside the tree can use `Space.Environment["sky"]`.

### Light and color

Space lights in linear light, as Blender, three.js and glTF do: every color it's given, `#E8574A` or a texture's, is sRGB, decoded to light, lit, and encoded back as sRGB. So a color shows exactly as it's named wherever nothing changes its light, as the `background` and an `unlit` thing do, and light adds up as light does: with no `ambient`, a white surface the sun strikes at 60°, half the light it gets facing it, shows as `#BCBCBC`, not `#808080`. Shadows lit by `ambient` alone show brighter for it than the share's number suggests: the default 0.07 shows as about `#4B4B4B` on white, 0.1 as `#595959`, 0.2 as `#7C7C7C`. A bloom's `threshold` is light too: 1 is white, and `#808080` is 0.22.

Light brighter than white clips to white. A `tone` curve rolls it off instead, as a camera's film does:

```ts
import { Space } from "corte-video"

export const sunset: Pick<Space.World, "light" | "tone" | "exposure"> = {
  light: { direction: [1, 0.3, 0.5], color: "#FFB070", ambient: 0.1 },
  tone: "agx",
  exposure: 0.7,
}
```

`"agx"`, Blender's, desaturates the brightest light toward white and softens every color on the way, for a cinematic look: white shows as `#CACACA` under it and `#E8574A` as `#CD7465`, so raise the world's `exposure`, in stops as a camera's, to bring the picture back up: `exposure: 1` doubles the light before the curve, and white shows as `#E0E0E0`. `"neutral"`, Khronos's, keeps hues, for products and brands, rolls white off only a little, to `#F0F0F0`, and deepens the darks as print does: `#808080` shows as `#747474` and `#202020` as `#040404`. A curve shapes the whole picture, the background and `unlit` things too. To keep a background exact, draw the world clear over a layer that paints it.

A mesh's own `colors` and a glTF's colors are linear light already, as glTF says; an OBJ file's vertex colors are sRGB, as three.js reads them.

### Mix light from several cameras

For a dissolve or a second image adding a glint, put the images in one `h.layer` with `linear`. Space hands it light before clipping or applying a curve. SDR images and paints contribute their decoded sRGB colors. A white at eight times normal intensity faded to one eighth over black still reaches white.

```ts
import { Space, Video } from "corte-video"

const Glint = Space.view({
  name: "Glint",
  view: h => h.world.camera({ position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "perspective", fov: 42 } })
    .environment({ exposure: 1 })
    .children(h.sphere.material({ color: "#FFE4AC", unlit: true, emission: 3 })),
})

export const Product = Video.view({
  name: "Product",
  view: h => {
    const size = { width: 640, height: 480 }
    const image = h.layer.geometry(size)
      .style({ fill: "#102030", linear: { exposure: -1, tone: "agx" } })
      .children(
        h.rect.geometry(size).style({ fill: "#BD8142", opacity: 0.5 }),
        h.space(Glint(h, {})).geometry(size).style({ blend: "plus", opacity: 0.25 }),
      )
    return h.group(image, h.label.style({ fill: "#FFFFFF", fontSize: 32 }).children("Gold"))
  },
})
```

Each Space camera keeps its exposure per shutter sample. Its averaged image joins the other children in premultiplied linear Rec.709 light (D65). Normal draws over. `plus` adds light even above white and adds alpha up to one. Fade a child for a linear dissolve. The layer's own fill and stroke mix with the children. Its opacity, blend, blur, shadow and color adjustments apply to the finished sRGB image in the parent, where the title above keeps its white. For an exact background color, paint it behind the layer in the parent.

`linear: {}` uses zero stops and no curve. After mixing, `exposure` (−16 to 16 finite stops) scales light, then `tone` applies AgX or Neutral once to straight color. Neither changes alpha. The layer returns SDR, as do MP4 and MOV. Omit `linear` to keep ordinary composition. A later `.style({ linear: … })` replaces that entire setting, so repeat any exposure you want to keep.

Nested ordinary layers share the mix. Set `linear` only on the outer one and move any camera `tone` there. Put SDR filters on a surrounding layer. Inside the mix, a blur or shadow can clip even the original highlights on CPU. Keep these effects, color adjustments, deformation, other blend modes and `Video.shutter` outside. Transitions between finished shots still see SDR. A Space shutter still samples each camera separately. For moving coverage, mixing two averaged images can differ from averaging the composite.

### Textures and screens

Give a material a `texture`: a picture made in code with straight RGBA, an image file named with `Assets.image`, or a video drawing. White surfaces show the original colors. A `color` tints the image. Clear parts are holes, so a sprite on a card casts its own shadow. A PNG, a JPEG, a WebP or a GIF paints a surface. An SVG has no pixels of its own: draw it with `h.image` in a video drawing.

A picture is smooth between its texels. For pixel art, give it as `{ source: tiles, sampling: "pixelated" }` and its texels stay square on that surface.

A video drawing paints a screen. Size it with `Video.texture({ width, height }, drawing)` and give it to the material: it's drawn at that size every frame, whatever the screen covers on the frame. One drawing can paint several surfaces, and is drawn once.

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
            Space.tags.plane.geometry({width:20,height:20,repeat:[10,10]}).rotation([-90, 0, 0])
              .material({ texture: { source: tiles, sampling: "pixelated" } }),
            Space.tags.plane.geometry({width:3.2,height:1.8}).position([0, 1.2, 0]).material({ texture: program, unlit: true }),
          ),
      )
      .geometry({ width: "fill", height: "fill" })
  },
})
```

A spatial view takes what its screens show from its caller, through a slot. Size the slot with `Video.texture` and paint with that drawing. TypeScript checks the call: a slot the view paints with takes a video drawing, and a slot it places among its parts takes meshes, lights and groups. It reads which from the slot itself, alone or in a list. A slot inside another element of the drawing, as in `Video.texture(size, Video.tags.group(h.slots.program))`, isn't seen by the types, because an element doesn't say what its children are: content of the wrong kind there fails when the frame is drawn, with what the slot takes. A slot is placed once, so make one drawing of it and paint every surface that shows it.

```ts
import { Space, Video } from "corte-video"

const Showroom = Space.view({
  name: "Showroom",
  slots: ["program"],
  view: (h) => {
    const program = Video.texture({ width: 640, height: 360 }, h.slots.program)
    const set = (x: number) =>
      h.plane.geometry({ width: 1.6, height: 0.9 }).position([x, 1, 0]).material({ texture: program, unlit: true })
    return h.world
      .camera({ position: [0, 1, 6], target: [0, 1, 0], projection: { kind: "perspective", fov: 40 } })
      .children(set(-1.8), set(0), set(1.8))
  },
})

export const Evening = Video.view({
  name: "Evening",
  view: (h) =>
    h.space(Showroom(h, { slots: { program: h.label.style({ fontSize: 96, fill: "#DCFF47" }).children("ON AIR") } })),
})
```

A screen can be a view of its own and still show a drawing made above it. Make the drawing once, paint the screen with it, and give that part to the view through a slot it places: the view owns the casing, and its caller owns what the screen shows. The drawing is made by the view where it's written and drawn once per frame, however many views show it, however far down they are, and in repeated parts too.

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

A monitor that takes only an image file can take it as a prop instead, described by `Assets.ImageFile`, and paint its own screen.

A helper that takes a picture as an argument types it as `Space.Paint["texture"]`: `const set = (picture: Space.Paint["texture"]) => h.plane.material({ texture: picture })`. That takes any picture a frame can draw, so the world it's in asks for the frame's clock and fonts. Write the helper generic in its picture, `<const P extends Space.Paint<unknown>["texture"]>(picture: P)`, to keep what each picture reads: a still image then asks for nothing.

`corte frame Film.ts --at 0 --json` lists each drawing under `drawings`: its size, whether it paints the color (`"as": "texture"`) or the relief (`"as": "normalMap"`) of the surfaces in `on`, and how its pixels are scaled.

### Normal maps

A normal map gives a surface the fine relief its triangles don't have: the weave of a fabric, the grain of leather, scratches, brushed metal, letters pressed into a plate. Light falls on it as if the relief were there, and moves over it as the thing turns or the light does, but its outline and its shadows stay those of its triangles, so keep real shapes, a lid or a handle, in the mesh. Pass the picture as `normalMap`. It uses the same texture coordinates and repeat settings as the surface color.

```ts
import { Assets, Space } from "corte-video"

const leather = Assets.image("Leather", new URL("./leather.jpg", import.meta.url))
const grain = Assets.image("LeatherGrain", new URL("./leather-normal.png", import.meta.url))

export const bag = Space.tags.box.geometry({width:1.2,height:0.8,depth:0.4,radius:0.05}).material({
  texture: leather, normalMap: grain, roughness: 0.6, normalScale: 1.5,
})
```

Each pixel of a normal map is a direction, as glTF, three.js and Blender keep them: red tilts the surface toward the right of the picture, green toward its top, and blue is how much it still faces out, so the flat lilac-blue `#8080FF` leaves it as it is. The renderer reads the pixel values directly as directions. A map made the other way up, green toward the bottom as DirectX's are, shows its relief upside down along one direction, and nothing fails to say so: libraries such as Poly Haven and ambientCG offer both, so take the OpenGL one (`_NormalGL`), or flip a DirectX map's green with FFmpeg's `-vf lutrgb=g=negval`. `material.normalScale` says how much it tilts the light, 1 as the map was made. A clear coat lies smooth over the relief, as varnish over wood grain.

A normal map can also be made in code, as any texture: a `Space.Texture` whose pixels are the directions. Or it can be drawn every frame, for relief that moves, ripples on water or a flag's folds: give `normalMap` a drawing sized with `Video.texture`. One drawing can be a surface's colors and its normals. Colors and directions are read differently, so it's drawn once for each.

### Focus and motion blur

A camera's `focus` keeps what's at `distance` sharp (the target's distance by default) and blurs the rest. `blur` is how blurry something infinitely far away gets, as a share of the picture's height: 0.01 is soft, 0.03 a portrait, and 0 all sharp, so a depth of field can ease down to none. A curve such as `Easing.backOut` or a spring can take blur below 0 while it overshoots. Hold it at 0 with `Math.max(0, blur)`.

Put the motion inside a spatial component that reads `Video.Time`. The shutter samples that subtree between frames and combines the light before tone mapping. Each sample stays inside the current shot. What a surface shows is drawn at each sample's moment too, so a clock on a screen blurs as it runs, and a drawing that holds still is drawn once.

```ts
import { Space, Video } from "corte-video"

const Moving = Space.view({
  name: "Moving",
  reads: { time: Video.Time },
  view: h => {
    const seconds = h.reads.time.age
    return h.world.camera({
      position: [0, 2, 6], target: [0, 0.5, 0], projection: { kind: "perspective", fov: 35 }, focus: { blur: 0.02 },
    }).environment({
      light: { direction: [-0.5, 1, 0.7] },
      tone: "agx",
      exposure: seconds >= 1 && seconds < 1.02 ? 4 : 0,
    }).children(
      h.box.position([Math.sin(seconds * 4) * 2, 0.5, 0]).rotation([0, seconds * 180, 0])
        .material({ color: "#E8574A" }),
    )
  },
})
export const Spin = Video.view({
  name: "Spin",
  view: h => h.space(Moving(h, {})).shutter({ samples: 8, open: 0.5 }),
})
```

`open` is the share of a frame the shutter stays open. Each sample costs a full drawing. Zero opening or a single sample draws once.

For a flash, compute `exposure` from the spatial component's clock, just like the box's position above. Use `h.space(...).shutter(...)` for this. Each sample scales its linear light by `2 ** exposure` after bloom, leaving opacity alone. The shutter averages that light and applies one `tone` curve. Keep `tone` and `antialias` the same across samples. An enclosing `Video.shutter` averages finished pictures after tone mapping.

A flash that falls between samples can still be missed. `corte frame` shows the resulting picture but does not list the exposure of each sample.

The shutter opens around the frame's time. A flash that starts at that instant and lasts `"1 frame"` can therefore light parts of two pictures. To brighten exactly one picture, compute the exposure in the enclosing video view and pass it as a prop.

```ts
import { Space, Video } from "corte-video"
import { Schema } from "effect"

const Storm = Space.view({
  name: "Storm",
  props: Schema.Struct({ stops: Schema.Finite }),
  reads: { time: Video.Time },
  view: h => h.world
    .camera({ position: [0, 0, 5], projection: { kind: "perspective", fov: 35 } })
    .environment({ tone: "agx", exposure: h.props.stops })
    .children(h.box.rotation([0, h.reads.time.age * 180, 0])),
})
export const Strike = Video.view({
  name: "Strike",
  reads: { time: Video.Time },
  view: h => {
    const stops = Video.within(h.reads.time, { start: "1 second", length: "1 frame" }) ? 4 : 0
    return h.space(Storm(h, { props: { stops } })).shutter({ samples: 8 })
  },
})
```

### Models from files

`Assets.model` declares a local OBJ, glTF or GLB file. Pass it to `h.mesh` or `h.scene` to load it on first use, or to `Space.read` to inspect the geometry and scene yourself. Use `Assets.ModelFile` in a view's props schema.

Omit `size` to keep the file's coordinates. A positive, finite `size` scales the longest side to that many world units, centers the model on the y axis and rests it on the ground at y = 0.

A glTF model is drawn as its materials say, each part of it apart: its own picture, how metal and how rough it is, its glow, its clear coat, how its picture's alpha shows, which sides of it are drawn, or unlit. A car's tires show their own picture and its body its own. Where its file keeps metal and roughness in a texture, they're read from it pixel by pixel, so rust on a bumper stays rough and the chrome around it shines; its lights glow in their own colors, as its emissive texture paints them, as bright as its `emissive_strength` says; a coat in a texture covers only where it says; and its normal maps lay its seams, rivets and vents on its parts, as deep as the file's `scale` says, while a thing's `normalMap` lays its own instead. On a blended part, the base color's alpha sets coverage. A cutout part has holes where its alpha is below its cutoff. Its vertices' alpha, the fourth number of the file's `COLOR_0`, multiplies both, so a blended column of smoke fades up by its vertices and a leaf cut by them has its outline; `Space.read` keeps them in its mesh's `alphas`. A part cut out everywhere draws nothing and keeps its name. A glass part transmits light as its transmission factor and texture say, and splits it by its dispersion. Brushed metal stretches its highlights as its anisotropy says, a film colors its reflections as its iridescence says, and fabric glows at its edges as its sheen says, each with its textures. What a file says that Space doesn't draw, such as a picture laid by its second texture coordinates, a texture transform, an occlusion texture or `KHR_materials_specular`, `corte frame` lists under `unread`, and `Space.read` keeps in each surface's `unread`. A part is drawn on one side unless its material says both, as glTF has it, so a model whose faces point the wrong way shows holes it didn't in a viewer that ignores the rule: a thing's `material: { doubleSided: true }` draws every part of it on both sides, and `materials` just the parts of one name.

A thing's own `material` goes over the model's, field by field, so `{ metalness: 1 }` makes all of it metal and keeps each part's roughness, its roughness map included, and `{ matte: true }` takes a part back to matte clay. Its `materials` go over the parts of one name, as the file names its materials; a name the model doesn't have fails with an `InvalidPartError` that lists the names it has, and `Space.read` lists them before anything is drawn, in its mesh's `surfaces`:

```ts
import { Assets, Space } from "corte-video"

const model = Assets.model(new URL("./car.glb", import.meta.url), { size: 4 })

export const car = Space.tags.mesh(model)
  .material({ coat: { strength: 1 } })
  .materials({ Tires: { matte: true, coat: { strength: 0 } } })
```

To put live gauges on a dashboard with black glass, use `.materials({ Display: { color: "white", texture: Video.texture({ width: 640, height: 360 }, gauges), unlit: true } })`. White replaces the glass's black base color so the drawing shows through. `unlit` keeps the lamps from shading it. Changing only the texture keeps the glass black.

Each surface starts with its own base color, white by default. A part's `color` in `Space.combine` replaces it, then `.material({ color: "red" })` paints the whole model red and `.materials({ Body: { color: "blue" } })` paints just the body blue. Omit `color` to keep the current choice. To undo the blue while keeping the body's other edits, use `.materials({ Body: { color: undefined } })`. The body inherits red again.

The texture and vertex colors still multiply the chosen color in linear light. To tint a copy of a multicolored model, use the placement's `tint`. When reading a glTF with `Space.read`, look for the material's linear RGB in `surface.baseColor` and the vertex colors in `mesh.colors`.

The car is lacquered and its tires are rubber: what `material` says reaches every part, so the tires take the coat off again. A mesh you build yourself names its parts with `combine`, each part's `name` naming its surfaces, which keep their pictures and sides. OBJ files bring no materials.

### Cameras and lights from Blender

Export a glTF or GLB with cameras and punctual lights enabled. Pick the **node names** from `mesh.scene?.nodes` after `Space.read`. Each node can have a `camera` lens or a `light`. A file with just the studio works too.

```ts
import { Assets, Space, Video } from "corte-video"

const file = Assets.model(new URL("./studio.glb", import.meta.url))
export const Studio = Space.view({
  name: "Studio",
  reads: { time: Video.Time },
  view: h => {
    const time = h.reads.time.age
    const studio = h.scene(file).animation({ clip: "Intro", time, loop: false })
    return h.world
      .camera(studio.camera(time < 2 ? "Main" : "Overhead"))
      .children(studio, studio.lights(), h.sphere.material({ color: "tomato" }))
  },
})
```

Each selection uses the scene's placement and pose at that sample. Leave `studio` out of the children to use only the camera and lights. Use `studio.lights(["Key", "Rim"])` for a subset and `studio.lights([])` for none. A hidden subtree contributes no lights. Importing lights replaces the default sun and ambient light. Explicit lighting and panoramas still contribute. Use `.environment({ light: false })` to switch off the defaults in any world.

The camera looks down local −Z, with +Y up. Perspective and orthographic lenses keep their clipping planes. A fixed aspect fits inside the picture and reveals more on the extra axis. For a label, pass `Space.nodeCamera(mesh, "Main", pose)` through `Result.map` to `Space.project`. When nesting a scene, pass the enclosing placements outermost first to `studio.camera("Main", [platform])`. Put `studio` and `studio.lights()` in that group. The corresponding query takes the full chain, including the scene's own placement, as its fourth argument.

Directional lights use lux. Points and spots use candela, fade with the square of distance and reach indefinitely when the file omits a range. Fitting a model with `size` converts the lens, distances and intensity to the new units. A studio without geometry keeps the file's units. Inspect `importedCameras` and `importedLights` in `corte frame --json` for world positions, projections, directions and intensities at the first shutter sample.

### Directing a model

A glTF clip can move a whole object, a pivot with children or a skeleton. Sample it at `time` seconds. By default the clip loops. Give it `loop: false` to hold its first and last poses outside the clip, for example to leave a lid open.

Use `.animation` to sample a clip and `.nodes` to direct individual parts. Either works on its own.

```ts
import { Assets, Space } from "corte-video"

const laptop = Assets.model(new URL("./laptop.glb", import.meta.url))

export const open = (seconds: number) =>
  Space.tags.mesh(laptop)
    .animation({ clip: "Open", time: seconds, loop: false })
    .nodes({ Keyboard: { visible: false } })
```

A node edit replaces just the fields it names after the clip plays. Position is relative to the parent in the file's units, before sizing. Rotation is in degrees around x, then y, then z. Hiding a node hides its descendants too. Calling `.animation` again replaces the whole selection of clips and their settings. Repeated `.nodes` calls merge edits by name and field.

To let the clip control a joint again, use `.nodes({ Head: { rotation: undefined } })`. This clears the rotation and keeps any other edits. Use `.nodes({ Head: undefined })` to clear every edit on that node, or `.animation(undefined)` to remove the clip and keep node edits.

Use `.pose` to share these settings with a point query, for example to keep a label on the lid. It applies the same two methods for the fields you supply.

```ts
import { Space } from "corte-video"
import { Result } from "effect"

export const open = (model: Space.Mesh, seconds: number) => {
  const pose: Space.Pose = {
    animation: { clip: "Open", time: seconds, loop: false },
    nodes: { Keyboard: { visible: false } },
  }
  const laptop = Space.tags.mesh(model).pose(pose)
  const lid = Space.nodePlacement(model, "Lid", pose)
  return { laptop, hinge: Result.map(lid, place => place([0, 0, 0])) }
}
```

When the timeline needs the mesh itself, read the file in a layer before film time starts. Provide the layer with `Film.provide(laptopLayer)` and use `const mesh = yield* Laptop` in the timeline.

```ts
import { Assets, Space } from "corte-video"
import { Context, Layer } from "effect"

export class Laptop extends Context.Service<Laptop, Space.Mesh>()("film/Laptop") {}
const file = Assets.model(new URL("./laptop.glb", import.meta.url))
export const laptopLayer = Layer.effect(Laptop, Space.read(file))
```

Inspect `mesh.scene?.nodes` for names and parents and `mesh.scene?.clips` for clip names and durations. Unnamed nodes and duplicate names get distinct keys. A missing name gives an `InvalidPartError` with the available keys. The point returned above is in the fitted model. Use `Space.placement` for its enclosing transforms before projecting it into the frame.

For playback alone, give the file directly to the view.

```ts
import { Assets, Space, Video } from "corte-video"

const fox = Assets.model(new URL("./Fox.glb", import.meta.url), { size: 2 })

const Fox = Space.view({
  name: "Fox",
  reads: { time: Video.Time },
  view: h => {
    const seconds = h.reads.time.age
    return h.world.camera({ position: [0, 3, 8], target: [0, 1, 0], projection: { kind: "perspective", fov: 40 } })
      .environment({ light: { direction: [-0.4, 1, 0.5], shadow: { softness: 0.1 } } })
      .children(
        h.box.geometry({width:40,height:0.1,depth:40}).material({ color: "#7FA55A" }),
        h.mesh(fox).position([-4 + seconds, 0, 0]).rotation([0, 90, 0]).animation({ clip: "Walk", time: seconds }),
      )
  },
})
export const Walk = Video.view({ name: "Walk", view: h => h.space(Fox(h, {})) })
```

Base color textures and normal maps come with the model, and its tangents when the file has them; without them, Space makes them as MikkTSpace does, as Blender bakes its maps. A normal map or a metal and roughness texture laid by a second set of texture coordinates (`texCoord` above 0) isn't read. Meshes compressed with Draco or meshopt are read, and textures in PNG, JPEG or WebP, in the file or beside it; KTX2 textures aren't. A file that can't be read fails with a `SpaceError` that says what's wrong.

### Mixing clips and layering a gesture

A character speeds up from a walk to a run and waves without breaking stride. Give each clip its own time in seconds and a weight from 0 to 1. Put the wave on the arm so its tracks for the legs have no effect.

```ts
import { Space } from "corte-video"

export const performance = (model: Space.Mesh, time: number, run: number, waveTime: number) => {
  const pose: Space.Pose = {
    animation: [
      { clip: "Walk", time, weight: 1 - run },
      { clip: "Run", time, weight: run },
    ],
    nodes: {
      RightArm: { animation: { clip: "Wave", time: waveTime, loop: false } },
      Face: { morphs: { Smile: 0.8 } },
    },
  }
  return {
    actor: Space.tags.mesh(model).pose(pose),
    hand: Space.nodePlacement(model, "RightHand", pose),
  }
}
```

For the model alone, pass the list directly to `.animation([...])` and put the arm layer in `.nodes({ RightArm: { animation: { clip: "Wave", time } } })`. The clips can start at different times or sample the same action twice. Each loops unless you set `loop: false` to hold its endpoints. To line up footsteps in cycles of different lengths, multiply a shared fraction of the cycle by each clip's duration.

Space mixes translation, rotation, scale and morph weights separately for each node. Only clips with a track for that channel count. A missing weight means 1. If two clips each have weight 1, they contribute equally where both have a track. If only one has a track and its weight is 0.3, the underlying pose contributes 0.7. Rotations take the shortest arc in list order. Each new rotation takes its share of the weight so far, then the underlying rotation fills any remainder.

The whole model starts at rest. Each node layer uses the result so far as its underlying pose and affects that node and its descendants. A hand layer applies after an arm layer regardless of the order you wrote the edits. Explicit transforms and morph edits apply last. An empty list leaves the underlying pose unchanged. Release the arm layer on a builder with `.nodes({ RightArm: { animation: undefined } })`.

Check `animations` in `corte frame --json` or the corresponding layout entry in `Movie.inspect`. Each occurrence reports its clip, sampled time after looping or holding, requested weight, optional subtree root and number of matching tracks in the first shutter sample. Zero matches means the clip has no tracks in that subtree. Counts include tracks suppressed by zero weight or later edits. A misspelled clip name fails even at zero weight.

### Directing expressions and other shape keys

A glTF clip can change the shape of a mesh while its bones move. Play it with `.animation`. To direct just the mouth, set a weight under the node that owns the shape. A separate copy can keep the original performance.

```ts
import { Assets, Space } from "corte-video"

const actor = Assets.model(new URL("./actor.glb", import.meta.url))

export const performance = (seconds: number, opening: number) => {
  const walk = Space.tags.mesh(actor).animation({ clip: "Walk", time: seconds })
  const smiling = walk.nodes({ Face: { morphs: { Smile: 0.8 } } })
  const speaking = smiling.nodes({ Face: { morphs: { JawOpen: opening } } })
  return Space.tags.group(walk.position([-1, 0, 0]), speaking.position([1, 0, 0]))
}
```

The keys come from the model. Read each node's `morphs` in `mesh.scene?.nodes` for its target names and rest weights in file order. Missing or repeated names receive distinct keys based on their positions, so check them again after reordering targets in the source. Run `corte frame` to see the actual weights for each copy in the first shutter sample. The same list is in `morphs` on the corresponding layout entry from `Movie.inspect`.

Each weight starts at the node's default, falling back to the mesh's default and then zero. The clip sets the animated weights and your edits replace just the targets you name. A weight of 1 applies the full offset. Zero suppresses it. Negative weights and values above 1 extrapolate. On a builder, `.nodes({ Face: { morphs: { Smile: undefined } } })` releases the smile while keeping the jaw edit. Use `morphs: undefined` to release all shape edits on that node. A shared `Space.Pose` contains only numeric weights.

Space combines the shape offsets before applying a deformation field, the skeleton and placement. The same shape casts the shadow. `Space.nodePlacement` follows a node's pivot. A point on the moving lip may move relative to that pivot.

## Following a 3D point

`Space.project(camera, box, point)` says where a point in the world lands in the frame. Use it to pin a label or a leader line to a 3D thing, drawn as sharp 2D text even when the world is pixelated. It returns `undefined` for a point behind the camera.

```ts
import { Space, Video } from "corte-video"

const camera: Space.Camera = { position: [12, 10, 12], projection: { kind: "orthographic", height: 9 } }
const box = { x: 0, y: 0, width: 1920, height: 1080 }

export const Callout = Video.view({
  name: "Callout",
  view: (h) => {
    const top = Space.project(camera, box, [0.5, 1.2, 2.5])
    return top === undefined
      ? h.group()
      : h.label
          .geometry({ at: { x: top.x, y: top.y }, anchor: { x: "center", y: "baseline" } })
          .style({ fontSize: 28, fill: "#FFFFFF", textAlign: "center" })
          .children("PAWN TO E4")
  },
})
```

`Space.placement` turns a point on a thing's own mesh into world coordinates, through the groups around it, and `Space.read` loads a mesh file as the source would. Together they let you pin a label to a model's nose.
