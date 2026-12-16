---
title: Cameras
summary: Give a 3D shot depth of field and motion blur, pin 2D labels to 3D points, add effects over the whole view, and draw extra views for monitors and mirrors.
order: 7
---

The world's camera says where the shot is taken from (see [The world](/docs/3d/world)). This guide covers what you do with it next: focus and motion blur, 2D text that follows a 3D point, effects over the whole view, and other views for monitors and mirrors.

## Focus and motion blur

```ts
import { Space, Video } from "corte-video"

const Moving = Space.view({
  name: "Moving",
  reads: { time: Video.Time },
  view: h => {
    const seconds = h.reads.time.age
    return h.world.camera({
      position: [0, 2, 6], target: [0, 0.5, 0], projection: { kind: "perspective", fov: 35 }, focus: { blur: 0.02 },
    }).environment({ light: { direction: [-0.5, 1, 0.7] } }).children(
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

`focus` keeps what's at its `distance` sharp, the target's distance by default. `blur` is how blurry something infinitely far away gets, as a share of the picture's height: 0.01 is soft, 0.03 a portrait, 0 all sharp.

:::Callout{tone="warning"}
A curve such as `Easing.backOut` or a spring can take `blur` below 0 while it overshoots. Hold it with `Math.max(0, blur)`.
:::

`.shutter({ samples, open })` on `h.space` blurs what moves. It draws the world `samples` times while the shutter is open, `open` being the share of a frame, and blends them. Each sample costs a whole drawing. The moving parts must read `Video.Time` inside a 3D component, as `Moving` does, for the shutter to see them move. Samples stay inside the current shot, and screens are drawn at each sample's moment, so a clock on a screen blurs as it runs.

## Following a 3D point

`Space.project(camera, box, point)` says where a point of the world lands in the frame. Use it to pin a label or a leader line to a 3D thing, in sharp 2D text even when the world is pixelated.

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

Pass the camera the world uses and the box it's drawn in. It returns `undefined` for a point behind the camera or outside its clipping planes. To pin a label to a model's nose, `Space.placement` turns a point on a thing's mesh into world coordinates, and `Space.read` loads the mesh file as the world does.

## Effects on the main camera

`Space.post` edits the whole view while its depth, normals and layers are still known. Here the first effect darkens what's far away, and the second warms only the box.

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

Edit `pixel`, straight linear RGBA that can be brighter than white. `input.screenUV` runs from the top left, and `input.screenSize` is in pixels.

| Read | Gives |
|---|---|
| `colorAt(uv)` | The color so far |
| `depthAt(uv)` | `.hit`, then `.distance` along the camera's forward axis. Check `.hit` first |
| `normalAt(uv)` | The surface's direction in view space, zero where nothing was hit |
| `${subject.sample}(uv)` | 1 where a `Space.input.layer`'s layer is visible, 0 elsewhere |

Mark things for a layer with `.material({ layer })`. Depth, normals and layers describe the nearest solid; glass counts only in the color.

Effects run in order, at each shutter sample, after fog and glass and before light rays, focus, bloom and the tone curve. `.post(...)` takes arrays too, and skips `false`, `null` and `undefined`, so a condition can switch an effect off. Pass time as a parameter to animate one. An effect reads grids, lists, pictures and shared functions as a material does (see [Programmable materials](/docs/3d/custom-materials)).

## Views for a shader

A monitor, a mirror and an overlay that knows depth can show another view of the same world. `Space.pass` describes the view, and a shader's `surface` or `composite` block reads it.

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

Make the read with `Space.input.pass(name, channel)`, interpolate it in a block, and give `.with` the pass's output under that name. Each view is drawn once per shutter sample, sharing the main view's lights and shadows, and goes when nothing reads it.

- **`mirror: "surface"`** mirrors the main camera in the reading surface's own XY plane, wherever it ends up, and clips the far side. A point on the plane has the same `input.screenUV` in both views. For another plane, give `mirror` a world-space `{ point, normal }` or `{ placements: [parent, floor] }`, outermost first.
- **`{ camera }`**, for a monitor, takes any camera `h.world.camera` takes, `studio.camera("Overhead")` from a model included. Sample at `input.uv` to fit the view to the screen.
- **Neither** uses the main camera.

`clip` keeps only the side of a plane its normal points to. `exclude` lists layers the view leaves out, such as a second monitor; they still cast shadows. A view always leaves out the surfaces that read it.

| Channel | Output | Reads |
|---|---|---|
| `"color"` | `shot.color` | Straight linear RGBA, glass, fog and background included, before outlines, lens effects and the tone curve |
| `"depth"` | `shot.depth` | Red is the forward distance, as `input.depth`. Alpha is 0 where nothing was hit |
| `"normal"` | `shot.normal` | The direction in view space: right, up, forward. Alpha is 0 where nothing was hit |
| `"mask"` | `shot.mask(product)` | 1 where the nearest solid is on the layer `Space.layer("Product")`, 0 elsewhere |

Outputs are the frame's size and clamp at the edges. Vertex and cutout blocks can't read a view, since shadows are drawn first, and neither can `Space.compute` or `Space.simulation`. A material can't read the main camera's layers, since it's drawn in that camera: read a `Space.pass` mask. In `Space.post`, a mirror needs an explicit plane.

## Checking it

`corte frame Film.ts --at 2s --json` reports, at the first shutter sample:

- `shaders`: each `post[0]`, `post[1]` and so on, with its parameters, camera reads and inputs.
- `passes`: the views in the order they're drawn, each with its camera direction, outputs, readers and exclusions.

A loop between views fails and names the passes in it, so give each view a distinct name. A world tells up to 1,023 layers apart by name. In the repository, `corte frame examples/features/Passes.ts --at 2s --output glass.png --json` shows a radio reflected with color and depth from one mirrored camera.
