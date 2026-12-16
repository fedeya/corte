---
title: Models from files
summary: Load OBJ, glTF and GLB models, repaint them part by part, and use the cameras and lights a Blender scene brings.
order: 8
---

A car, a laptop or a whole studio made in Blender comes into a world as a file. This guide loads one, repaints it, and shoots it with the cameras and lights it was exported with. [Animating models](/docs/3d/animating-models) plays its clips.

## Loading and repainting a model

`Assets.model` declares a local OBJ, glTF or GLB file. Give it to `h.mesh` and it loads on first use:

```ts
import { Assets, Space } from "corte-video"

const model = Assets.model(new URL("./car.glb", import.meta.url), { size: 4 })

export const car = Space.tags.mesh(model)
  .material({ coat: { strength: 1 } })
  .materials({ Tires: { matte: true, coat: { strength: 0 } } })
```

`size` scales the model so its longest side is that many units, centers it on the y axis and stands it on y = 0. Leave it out to keep the file's coordinates. Use `Assets.ModelFile` for a model in a view's props schema.

A glTF model is drawn as its materials say, part by part: base color, metal and roughness, glow, clear coat, normal maps, cutouts, glass, sheen and the rest, each from its textures. `.material(...)` goes over every part, field by field: here the whole car is lacquered and keeps each part's roughness map. `.materials(...)` goes over the parts with one material name, so the tires take the coat off again. A name the model doesn't have fails with an `InvalidPartError` listing the names it has. `{ matte: true }` takes a part back to matte clay.

Colors stack the same way. `.material({ color: "red" })` paints the whole model and `.materials({ Body: { color: "blue" } })` just the body. `.materials({ Body: { color: undefined } })` undoes the blue and keeps the body's other edits. The model's textures and vertex colors still multiply the color. To tint one copy, use its placement's `tint`.

A screen in a model takes a drawing. On a dashboard of black glass, `.materials({ Display: { color: "white", texture: Video.texture({ width: 640, height: 360 }, gauges), unlit: true } })` shows live gauges: white lets the drawing through, and `unlit` keeps the lamps off it. See [Materials](/docs/3d/materials) for textures and screens.

A part is drawn on one side unless its material says both, as glTF has it. A model with faces the wrong way shows holes: give it `material: { doubleSided: true }`, or set that in `materials` for one part. OBJ files bring no materials. In a mesh you build with `Space.combine`, each part's `name` is a material name and its `color` its base color.

## Reading a model before the film

`Space.read` reads the file into a `Space.Mesh`, to look up its names or to use it in the timeline. Read it in a layer before film time starts:

```ts
import { Assets, Space } from "corte-video"
import { Context, Layer } from "effect"

export class Laptop extends Context.Service<Laptop, Space.Mesh>()("film/Laptop") {}
const file = Assets.model(new URL("./laptop.glb", import.meta.url))
export const laptopLayer = Layer.effect(Laptop, Space.read(file))
```

Provide it with `Film.provide(laptopLayer)` and write `const mesh = yield* Laptop` in the timeline.

| In the mesh | Holds |
|---|---|
| `surfaces` | The model's material names, for `.materials(...)`. Each surface's `baseColor` in linear RGB, and its `unread` |
| `scene?.nodes` | Each node's name, parent, `camera`, `light` and `morphs` |
| `scene?.clips` | Each clip's name and duration |
| `colors`, `alphas` | Vertex colors and their alpha |

## Cameras and lights from Blender

Export a glTF or GLB with cameras and punctual lights on. `h.scene` draws the file and gives you its cameras and lights by node name:

```ts
import { Assets, Space, Video } from "corte-video"

const file = Assets.model(new URL("./studio.glb", import.meta.url))

export const Studio = Space.view({
  name: "Studio",
  reads: { time: Video.Time },
  view: (h) => {
    const time = h.reads.time.age
    const studio = h.scene(file).animation({ clip: "Intro", time, loop: false })
    return h.world
      .camera(studio.camera(time < 2 ? "Main" : "Overhead"))
      .children(studio, studio.lights(), h.sphere.material({ color: "tomato" }))
  },
})
```

Each camera and light is placed as the scene is posed at that moment, so an animated camera move plays. Leave `studio` out of the children to use only its cameras and lights. `studio.lights(["Key", "Rim"])` takes some, `studio.lights([])` none, and a hidden subtree brings none.

Lights from the file replace the default sun and ambient. Lights you add and panoramas still count. `.environment({ light: false })` switches the defaults off in any world.

A camera looks down its node's −z with +y up, and keeps its lens and clipping planes. A fixed aspect fits inside the picture and shows more on the other axis. When the scene sits in a group, put `studio` and `studio.lights()` in it and give the camera the groups outermost first: `studio.camera("Main", [platform])`. To pin a label to what the file's camera sees, pass `Space.nodeCamera(mesh, "Main", pose)` through `Result.map` to `Space.project`, with the full chain of groups, the scene's own placement included, as its fourth argument.

Directional lights are in lux. Points and spots are in candela, fade with the square of distance, and reach without end when the file gives no range. `size` converts lenses, distances and intensities to the new units.

## Limits

- Draco and meshopt meshes are read. PNG, JPEG and WebP textures are read, in the file or beside it. KTX2 isn't.
- A second set of texture coordinates, texture transforms, occlusion textures and `KHR_materials_specular` aren't drawn. Without tangents in the file, Space makes them as Blender does.
- A file that can't be read fails with a `SpaceError` that says what's wrong.

## Checking it

`corte frame` lists what a model's materials say that Space didn't draw under `unread`. With `--json`, it lists `importedCameras` and `importedLights` at the first shutter sample: world positions, projections, directions and intensities.
