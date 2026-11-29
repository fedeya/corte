---
title: Pixels and 3D
summary: Sources that draw pixels from code, and 3D worlds drawn by one of them: meshes, a camera, a light, and labels that follow them.
order: 3.5
---

Everything in a frame is shapes, text and pictures, until you need pixels no shape makes: noise, a plot of a million points, a 3D world. A source of pixels draws them from code, and a frame shows it like an image.

## Sources of pixels

A source has a name, a Schema for its params, and a function that fills a canvas: straight RGBA, as many pixels across as the frame shows the box with, clear to start with. Declare it in the composition's assets, and show it with `h.pixels`:

```ts
const Rings = Pixels.source("rings", {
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

// In the view: the params are typed by the source's Schema, and go into the frame as data.
h.pixels.paint(Rings.paint({ phase: frame / 10 }, { x: 0, y: 0, width: 1920, height: 1080 }))

// In the composition.
assets: { fonts: { Inter }, sources: [Rings] }
```

`draw` must be a pure function of the canvas and the params, so a frame draws the same on every render: give it the frame number as a param for pixels that move. Params that don't fit the Schema, or a `draw` that throws, fail the frame with a `SourceFailed` that names the source; a name no source has fails it with a `MissingAsset`.

A source that needs files, a model or a table of data, gives `prepare` instead of `draw`: an Effect that reads them with the platform's `FileSystem` and returns the `draw` function. It runs once, when the composition's assets load, so a file that's missing fails the render before its first frame, with a `SourceFailed`.

A source is drawn as finely as the frame shows its box, no finer: shown at half size, it draws half the pixels. `resolution` asks for a share of them, and `sampling: "pixelated"` scales them back up as squares, as a layer's do. Inside a layer, a source draws at the layer's resolution, and the layer's filters work on its pixels: a 3D world in one bit is a source inside a dithered layer.

## 3D

`Space.source` is a source that draws a world of meshes, with a depth buffer and light worked out at every pixel. It runs in TypeScript, on any machine, with no GPU.

```ts
const pawn = Space.lathe({ profile: [[0, 0], [0.34, 0], [0.3, 0.12], [0.12, 0.52], [0.2, 0.58], [0.12, 0.86], [0, 0.9]] })
const Board = Space.source("board", { meshes: { square: Space.box(), pawn } })

h.pixels.paint(Board.paint({
  camera: { position: [12, 10, 12], projection: { kind: "orthographic", height: 9 } },
  light: { direction: [-0.6, 1.4, 0.8], ambient: 0.35 },
  things: [
    { mesh: "square", position: [0, 0, 0], scale: [8, 0.2, 8], color: "#CBBFA9" },
    { mesh: "pawn", position: [0.5, 0.1, 2.5], color: "#FFFFFF" },
  ],
}, { x: 0, y: 0, width: 1920, height: 1080 }))
```

| Mesh | Makes |
|---|---|
| `Space.box({ width, height, depth })` | A box with flat faces |
| `Space.sphere({ radius })` | A sphere |
| `Space.cylinder({ radius, height })` | A cylinder with sharp rims |
| `Space.lathe({ profile })` | An outline of `[radius, height]` points turned round the y axis, smooth: pieces, vases, columns. Start and end at radius 0 to close it, and repeat a point to keep an edge |
| `Space.extrude({ shape, depth })` | A flat polygon of `[x, y]` points made solid: arrows, logos, slabs |

Meshes are made once, when the source is ready. Each frame says the rest as data, the `World`:

| Field | Says |
|---|---|
| `camera` | Its `position`, the `target` it looks at, which way is `up`, and a `projection`: `orthographic` with the `height` in world units the picture shows, or `perspective` with a field of view `fov` in degrees |
| `light` | The `direction` light comes from, and the `ambient` share every surface gets anyway |
| `things` | Each a `mesh` by name, with a `position`, a `rotation` in degrees around x, then y, then z, a `scale`, one factor or one an axis, and a `color` |
| `background` | Paints what no thing covers; clear without it |
| `samples` | Draws each pixel from this many samples a side, for smooth edges |

Orbiting the camera turns the whole world, a board included, and nothing in the world has to know.

## Models from files

Meshes made elsewhere come in as files: `Space.file` names an `.obj`, `.gltf` or `.glb` file, which the source reads when the composition's assets load.

```ts
const Set = Space.source("set", {
  meshes: {
    square: Space.box(),
    cow: Space.file(new URL("./assets/spot.obj", import.meta.url), { size: 0.95 }),
    robot: Space.file("models/robot.glb"),
  },
})
```

Models come in any size and stand anywhere, so `size` fits one: its longest side that many units, centered on the y axis, standing on the ground at y = 0. `Space.fit(mesh, { size })` does the same to a mesh in code.

| Format | What's read |
|---|---|
| OBJ | Vertices, with their colors when they have them (`v x y z r g b`); faces of any number of corners, split into triangles; normals, or smooth ones worked out when there are none |
| glTF, GLB | Every mesh of the default scene, placed by its nodes; positions, normals, `COLOR_0` and indices; each material's base color. Buffers embedded as data URIs, beside a `.gltf`, or inside a `.glb` |

Textures, materials beyond a base color, animations, skins and compressed meshes are left out: a model is drawn in its colors, times the thing's `color`, under the world's light. Imported meshes are drawn on both sides, since models made elsewhere don't always turn their triangles the same way. To read a model's bytes yourself, `Space.obj`, `Space.gltf` and `Space.glb` make a mesh from them; a file they can't read fails with a `MeshError` that says what's wrong.

## Following a 3D point

`Space.project(camera, box, point)` says where a point of the world lands in the box the world is drawn in: x and y in the box's own coordinates, and its depth. Labels, leader lines and captions drawn with shapes and text follow 3D things with it, and stay sharp outside the layer that dithers the world:

```ts
const top = Space.project(camera, box, [x, y + 1, z])
if (top !== undefined) h.label.paint({ x: top.x, y: top.y, fontSize: 28, fill: "#FFFFFF" }).children("PAWN TO E4")
```

A point behind a perspective camera has no place in the picture, so it's `undefined`.
