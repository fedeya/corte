---
title: Pixels and 3D
summary: Sources that draw pixels from code, and 3D worlds drawn by one of them: meshes, a camera, light and shadows, textures, focus and motion blur, and labels that follow them.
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

`Space.source` is a source that draws a world of meshes, with a depth buffer and light worked out at every pixel: sunlight that things shadow, light from the sky and the ground, darker corners, fog, focus and motion blur. It draws on the GPU, through a renderer corte ships for each platform: a 1080p world with everything on takes a few dozen milliseconds.

The renderer is a native package, such as `corte-space-darwin-arm64`, that corte lists as an optional dependency, so installing corte installs the one that fits the machine; there's nothing to set up. It's built for macOS on Apple silicon, which draws through Metal. Where corte has no build, or the package wasn't installed, a 3D source fails with a `SourceFailed` that says so, before the first frame. A machine with no GPU at all, such as a Linux server, can draw through a Vulkan driver that runs on the CPU, such as Mesa's lavapipe.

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
| `Space.box({ width, height, depth, radius })` | A box with flat faces, its edges sharp or rounded to `radius`, smooth: toys, bricks, soft characters |
| `Space.plane({ width, height, repeat })` | A flat rectangle facing +z, drawn on both sides: a card, a poster, a floor laid down, a sprite stood up |
| `Space.sphere({ radius })` | A sphere |
| `Space.cylinder({ radius, height })` | A cylinder with sharp rims |
| `Space.lathe({ profile })` | An outline of `[radius, height]` points turned round the y axis, smooth: pieces, vases, columns. Start and end at radius 0 to close it, and repeat a point to keep an edge |
| `Space.extrude({ shape, depth })` | A flat polygon of `[x, y]` points made solid: arrows, logos, slabs |
| `Space.combine(parts)` | Meshes put together into one, each part placed, turned, sized and colored: a character of boxes that a crowd repeats as one thing each |

Meshes are made once, when the source is ready. Each frame says the rest as data, the `World`:

| Field | Says |
|---|---|
| `camera` | Its `position`, the `target` it looks at, which way is `up`, a `projection`: `orthographic` with the `height` in world units the picture shows, or `perspective` with a field of view `fov` in degrees, and a `focus` |
| `light` | The `direction` sunlight comes from and its `color`, the `ambient` share every surface gets anyway, colored by the `sky` above and the `ground` below, and a `shadow` |
| `things` | Each a `mesh` by name, with a `position`, a `rotation` in degrees around x, then y, then z, a `scale`, one factor or one an axis, a `color`, a `texture`, and whether it casts a `shadow`; or a group of things |
| `background` | Paints what no thing covers; clear without it |
| `samples` | Draws each pixel from this many samples a side, for smooth edges |
| `fog` | Things fade into a `color` with distance, from `near` to `far` |
| `occlusion` | Surfaces darken where other things crowd them, within a `radius` |

Orbiting the camera turns the whole world, a board included, and nothing in the world has to know.

## Light and shadow

The sun lights what faces it, and with `shadow` set, things block it: each frame draws a map of depths from the light, and every point the camera sees looks it up. `softness` is how far a shadow's edge spreads, in world units; 0 is a hard edge. A floor that nothing stands under needn't cast one: `shadow: false` on it keeps the map for what does.

```ts
light: {
  direction: [-0.8, 1.6, 0.6],
  color: "#FFF1DC",
  ambient: 0.4, sky: "#BFD8FF", ground: "#C9A27A",
  shadow: { softness: 0.08 },
},
occlusion: { radius: 0.35 },
fog: { color: "#D8E6F5", near: 6, far: 25 },
background: "#D8E6F5",
```

Ambient light comes from everywhere, but not equally: surfaces that face up take the `sky`'s color, those that face down the `ground`'s, so a warm floor tints the underside of everything on it. `occlusion` darkens what's crowded within `radius` world units, the corners and creases and where a thing stands on the ground, by its `strength`, from the depths the picture already has. With `fog`, things fade into its color between `near` and `far`; a background of the same color makes the world go on into a haze.

## Groups

A thing with `things` instead of a `mesh` is a group: moved, turned and sized as one, each thing inside it placed relative to it. Groups nest, so an arm can swing from a shoulder that turns with a body that walks:

```ts
{ position: [x, 0, z], rotation: [0, heading, 0], things: [
  { mesh: "body", position: [0, 0.6, 0], color: "#E8574A" },
  { position: [0.5, 0.8, 0], rotation: [0, 0, swing], things: [{ mesh: "arm", position: [0, -0.2, 0], color: "#E8574A" }] },
] }
```

To draw many copies of a model made of parts, `Space.combine` puts the parts together into one mesh, colors and all, once: a crowd of a thousand is then a thousand things, not a thousand times its parts.

## Textures

A thing's `texture` names a picture the source holds, painted over the mesh by its texture coordinates, and tinted by the thing's `color`, so white shows it as it is. Every mesh Space makes has coordinates: a box shows the whole picture on each face, upright seen from outside, a plane once or `repeat` times, a lathe wraps it round once. OBJ files bring theirs from `vt` lines, and glTF from `TEXCOORD_0`.

```ts
const Set = Space.source("set", {
  meshes: { floor: Space.plane({ width: 20, height: 20, repeat: [10, 10] }), card: Space.plane() },
  textures: {
    tiles: { width: 64, height: 64, rgba: checker },
    hero: Space.image(new URL("./hero.png", import.meta.url), { sampling: "pixelated" }),
  },
})
```

A texture is straight RGBA made in code, or an image file that `Space.image` names and FFmpeg decodes when the composition's assets load. `sampling: "pixelated"` keeps its texels square, for pixel art. Its clear parts are holes, in the picture and in the shadow, so a sprite on a card stands in the world as a cutout and casts its own shape.

## Focus and motion blur

A camera's `focus` makes what's `distance` in front of it sharp, the target's distance by default, and blurs the rest the farther it is from there. `blur` is how wide the blur of something infinitely far away is, as a share of the picture's height: 0.01 is a soft background, 0.03 a portrait's.

```ts
camera: { position: [0, 1.2, 4], target: [0, 0.8, 0], projection: { kind: "perspective", fov: 30 }, focus: { blur: 0.02 } }
```

Motion blur is the world seen with the shutter open for a while: `Space.shutter` asks for the world at several moments around the frame's own and the source averages them, so what moves blurs along its path, and what turns blurs round its turn. Make the world a function of time, and give it to the shutter:

```ts
h.pixels.paint(Set.paint(Space.shutter({ samples: 8, open: 0.5 }, (offset) => worldAt(frame + offset)), box))
```

`open` is the share of a frame the shutter stays open, half by default, and each sample is a whole drawing, so eight samples cost eight frames' drawing. With several samples a drawing needs fewer of its own: `samples: 1` in each world is often enough.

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
| OBJ | Vertices, with their colors when they have them (`v x y z r g b`); faces of any number of corners, split into triangles; texture coordinates; normals, or smooth ones worked out when there are none |
| glTF, GLB | Every mesh of the default scene, placed by its nodes; positions, normals, `TEXCOORD_0`, `COLOR_0` and indices; each material's base color. Buffers embedded as data URIs, beside a `.gltf`, or inside a `.glb` |

Materials beyond a base color, embedded textures, animations, skins and compressed meshes are left out: a model is drawn in its colors, times the thing's `color` and a `texture` the thing names, under the world's light. Imported meshes are drawn on both sides, since models made elsewhere don't always turn their triangles the same way. To read a model's bytes yourself, `Space.obj`, `Space.gltf` and `Space.glb` make a mesh from them; a file they can't read fails with a `MeshError` that says what's wrong.

## Following a 3D point

`Space.project(camera, box, point)` says where a point of the world lands in the box the world is drawn in: x and y in the box's own coordinates, and its depth. Labels, leader lines and captions drawn with shapes and text follow 3D things with it, and stay sharp outside the layer that dithers the world:

```ts
const top = Space.project(camera, box, [x, y + 1, z])
if (top !== undefined) h.label.paint({ x: top.x, y: top.y, fontSize: 28, fill: "#FFFFFF" }).children("PAWN TO E4")
```

A point behind a perspective camera has no place in the picture, so it's `undefined`.
