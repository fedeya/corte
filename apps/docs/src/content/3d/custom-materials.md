---
title: Programmable materials
summary: Write a material's finish in WGSL, feed it parameters, pictures, grids and values per vertex or copy, and share functions between programs.
order: 4
---

When no mix of material fields gives the finish you want, write it as a small GPU program with `Space.shader`: a rim glow that follows the camera, a dissolve, grass that sways. For an effect over the whole 3D view, use `Space.post` (see [Effects on the main camera](/docs/3d/cameras#effects-on-the-main-camera)); for one on the finished picture, `Pixels.filter` (see [Filters of your own](/docs/pixels/filters)).

## A program for a surface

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

A program has a distinct name and up to four blocks of WGSL, each written with `Space.wgsl`. `.with(values)` gives it its values, and `.material(...)` applies it over the usual fields. One program can paint many meshes, each with its own values. Pass time as a parameter, as `gain` does here, so seeking backward gives the same frame. On a model, `.materials({ Glass: { shader: null } })` clears a shader from one part.

## Parameters

`params` is a schema. Each field arrives as `params.NAME`, in the WGSL type its schema says:

| Schema | WGSL |
|---|---|
| A number | `f32` |
| `Schema.Int` | `i32`. `Schema.Natural` stays `i32` |
| A number checked by `Schema.isUint32()` | `u32`, all 32 bits |
| A boolean | `bool` |
| An opaque CSS color | `vec3f`, in linear light |
| A tuple of two to four of those | A vector: `vec2f`, `vec3i`, `vec4<bool>` |
| Two to four tuples of two to four numbers | A matrix, each tuple a column, so a matrix printed in rows is written turned |

`Space.Matrix` declares a `mat4x4f`. `Space.matrix(placements)` makes one that places a point as `Space.placement` does, `(params.place * vec4f(p, 1.0)).xyz`, and `Space.matrix([], { in: [placement] })` takes world points into a part's own coordinates.

## The four blocks

| Block | Runs | Edits |
|---|---|---|
| `vertex` | On each vertex, after morphs, bends and joints, before placement | `vertex.position`, `normal`, `tangent` in the mesh's own space; `vertex.uv`; the RGB of `vertex.tint` |
| `cutout` | On each pixel, in the camera and every shadow | `discard` cuts a hole |
| `surface` | On each pixel, before lighting | Linear `surface.color` and `emission`, world-space `normal`, `metalness`, `roughness` |
| `composite` | On each pixel, after lighting and before fog | `pixel` |

Every pixel block reads `input.localPosition`, `input.worldPosition`, `input.worldNormal`, `input.uv` and `input.tint`. `surface` and `composite` also read `input.viewDirection` toward the camera, `input.screenUV` from the top left, `input.screenSize` in pixels and `input.depth`.

Write `vertex` as `{ wgsl, maxDisplacement }`. `maxDisplacement` returns how far a vertex can move at most, in the mesh's units, so the camera and the shadows fit what moves. When you bend a surface, update its normal and tangent too, and give the mesh enough vertices to bend. The tint's alpha is the copy's opacity: to fade a thing, set opacity on its material or placement rather than in a block, so transparent things sort.

`surface.normal` already has the normal map applied. On an `unlit` material, the color and emission the block leaves show as they are.

Write `composite` as `{ alpha, wgsl }`. With `alpha: "preserve"`, `pixel` is linear RGB, and coverage, depth and shadows stay as the material says: ``{ alpha: "preserve", wgsl: Space.wgsl`pixel *= vec3f(1.0, 0.8, 0.6);` }`` warms a surface. With `alpha: "blend"`, `pixel` is straight linear RGBA starting at alpha 1. Its alpha sets the coverage, and it's blended back to front, casting a shadow only with `.shadow(true)`. On glass, the composite edits the surface's own light before the view through it is added.

## Grids, lists and pictures a program reads

A program can read a whole picture, grid or list. Make each input once with a name, interpolate its reads in a block, and give `.with` a value for it by that name.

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

The box burns away where the noise is below `progress`, with a hot edge. Inputs work the same in `Space.post`, `Space.compute` and `Space.simulation` (see [Computing on the GPU](/docs/3d/gpu)).

A grid places a field in the world, and a list holds entries in order. Here a height map picks one of three colors for the ground:

```ts
import { Space } from "corte-video"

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

| Input | Make it | Give it | Read it |
|---|---|---|---|
| A grid | `Space.input.grid("field", { dimensions: 3 })` | `Space.grid(values, { cells, low, high })` | `${field.sample}(point)`, `${field.load}(cell)`, `${field.cells}()` |
| Many grids | `Space.input.grids("obstacles", { dimensions: 3 })` | `Space.grids([...])` | `${obstacles.sample}(i, point)`, `${obstacles.count}()` |
| A picture | `Space.input.picture("photo", { read: "color" })` | An `Assets.image`, pixels or a `Video.texture` drawing | `${photo.sample}(uv)` |
| A list | `Space.input.list("colors", { size: 3 })` | `Space.list(values, { size })` | `${colors.load}(i)`, `${colors.count}()` |

- A grid's numbers run x fastest, then y, then z, `size` numbers a cell (1 by default). Each holds at its cell's middle; `at: "corners"` puts them on a lattice from `low` to `high`, as a color lookup table's are.
- `edge` says what's read past a grid or a picture: `"clamp"` (the default), `"repeat"` or `"zero"`.
- A picture's `v` is 0 at the top, as `input.uv`'s. `read: "color"` gives linear light, `read: "data"` raw channels.
- Values can be an array, a `Float32Array` or a `Space.compute` output, which stays on the GPU.
- Reading past the last entry of a list, or of many grids, fails the frame and names the input.

The types refuse an input that's read but not given, and two inputs of one name, even of one shape: make each input once and use it wherever it's read. A vertex block can't read a list or a camera, and reads a picture only at full size. A compute run or a simulation reads no pictures, and keeps the names `count`, `rate` and `length` for itself.

## Values per vertex and per copy

A field of grass can share one mesh and one material. Give each blade a phase and each vertex a flexibility: the top corners sway while the bottom ones stay planted.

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

Declare up to four attributes, `size` 1 to 4 (`f32` to `vec4f`). Give each as a flat array or `Float32Array`, rows in order, beside the parameters. Read it as `attributes.NAME` in any block and in `maxDisplacement`.

- `step: "instance"`: one row per placement in the nearest batch of copies, hidden ones and other variants included. A nested batch numbers its own; outside a batch, give one row. Build the placements and the rows from the same list, so sorting or filtering keeps them together.
- `step: "vertex"`: one row per vertex of the original mesh's `positions`, even when the program paints one part. The rows blend across each triangle.

## Functions shared between programs

Write a function once with `Space.declare` and interpolate it where code calls it. Here a material and a camera effect share one seeded noise, each at its own scale.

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

Each `Space.declare` holds one `fn`, `struct`, `const` or `alias`. Code reaches only what it interpolates: a block that calls `hash(...)` by name doesn't compile, even though `noise` calls it. Names never collide, and a program gets each declaration once.

What a declaration interpolates, the program that uses it reads and `.with` asks for. For a function over whichever grid it's given, write a TypeScript function that makes a declaration for each: ``const height = (ground: typeof terrain) => Space.declare`fn height(p: vec3f) -> f32 { return ${ground.sample}(p.xz); }` ``. Pass `params`, `input` and positions as arguments. A function takes the limits of the block that calls it: `discard` only in a cutout, `dpdx` and `fwidth` only in pixel blocks.

Procedural detail isn't filtered, so a fine pattern swims as the camera moves. Fade it out where a pixel spans more than a cell, using `dpdx` and `dpdy` of its coordinates, as [`examples/features/Fields.ts`](https://github.com/fedeya/corte/blob/main/examples/features/Fields.ts) does.

Integer arithmetic, as in `hash`, gives the same values on every GPU. A 2D `Pixels.source` has no unsigned integers or bit operators, so it needs a float hash and won't match WGSL pixel for pixel.

## Checking it

`corte frame Film.ts --at 2s --json` lists each program under `shaders`: its parameters, displacement bound, inputs, `attributes` (step, size, rows and the first row) and `declarations`, dependencies first. A compile error names the declaration and its line. `corte frame examples/features/Shaders.ts --at 8s --output wind.png --json`, in the repository, shows swaying grass, a hologram and a dissolving sculpture.

A program reads up to eight inputs. A surface program samples up to six pictures; glass leaves four to six, depending on the GPU.
