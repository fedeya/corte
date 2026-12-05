---
title: Pixels and 3D
summary: Sources that draw pixels from code, and 3D worlds drawn by one of them on the GPU: meshes, text, animated models, materials, lights and shadows, the sky, glass, toon looks, textures that show scenes, focus, bloom and motion blur.
order: 3.5
---

Everything in a frame is shapes, text and pictures, until you need pixels no shape makes: noise, a plot of a million points, a 3D world. A source of pixels draws them from code, and a frame shows it like an image.

## Sources of pixels

A source has a name, a Schema for its params, and a function that fills a canvas: straight RGBA, as many pixels across as the frame shows the box with, clear to start with. Declare it in the composition's assets, and show it with `h.pixels`:

```ts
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

// In the view: the params are typed by the source's Schema, and go into the frame as data.
h.pixels.source(Rings.with({ phase: frame / 10 })).geometry({ x: 0, y: 0, width: 1920, height: 1080 })

// In the composition.
assets: { fonts: { Inter }, sources: [Rings] }
```

`draw` must be a pure function of the canvas and the params, so a frame draws the same on every render: give it the frame number as a param for pixels that move. Params that don't fit the Schema, or a `draw` that throws, fail the frame with a `SourceError` that names the source, its reason `InvalidParamsError` or `DrawFailedError`; a name no source has fails it with a `MissingAsset`.

A source that needs files, a model or a table of data, gives `prepare` instead of `draw`: an Effect that reads them with the platform's `FileSystem` and returns the `draw` function. It runs once, when the composition's assets load, so a file that's missing fails the render before its first frame. `prepare` may fail with errors of its own, and loading the composition's assets fails with them unchanged: they're in the composition's error type. It may also need a service of the film's own, a model loaded once or a palette: the composition then needs it too, `Pixels.Services<typeof Hero>`, and gets it with `Composition.provide`. What it opens with `Effect.acquireRelease` stays open until the preparation closes. Sources that need different services go in one list, `sources: [Rings, Hero]`, and the same source listed twice gets ready once.

A source is drawn as finely as the frame shows its box, no finer: shown at half size, it draws half the pixels. `resolution` asks for a share of them, and `sampling: "pixelated"` scales them back up as squares, as a layer's do. Inside a layer, a source draws at the layer's resolution, and the layer's filters work on its pixels: a 3D world in one bit is a source inside a dithered layer.

## Shaders

`Pixels.shader` is a source whose drawing is a fragment shader in WGSL, run on the GPU: a pixel at a time, every pixel at once. Its code defines `fn shade(uv: vec2f) -> vec4f`, where `uv` runs from 0 to 1 across the canvas from its top left, and returns straight RGBA from 0 to 1:

```ts
const Melt = Pixels.shader("Melt", {
  params: Schema.Struct({ t: Schema.Finite, drip: Schema.Finite, tint: Scene.Color }),
  inputs: ["picture"],
  wgsl: `fn shade(uv: vec2f) -> vec4f {
    let fall = params.drip * (0.5 + 0.5 * sin(uv.x * 40.0 + params.t)) * uv.y;
    let seen = sample(picture, vec2f(uv.x, uv.y - fall));
    return vec4f(seen.rgb * params.tint, seen.a);
  }`,
})

// In the view: the scene to melt is the input, drawn first to a texture of its own.
h.pixels.source(Melt.with({ t: frame / 30, drip: 0.2, tint: "#FFD0F0" }))
  .geometry({ x: 0, y: 0, width: 1920, height: 1080 })
  .children(h.texture.name("picture").geometry({ width: 1920, height: 1080 }).children(scene))
```

The params' Schema is the shader's uniform struct: a number is `params.<name>` as an `f32`, a tuple of two to four numbers a `vec2f` to `vec4f`, and a color a `vec3f` of red, green and blue from 0 to 1. `with` takes the params as the Schema's `make` does, so a field with a constructor default may be left out, `zoom: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(1)))`, and an optional field left out is 0 in the shader. `canvas.size` is the canvas in pixels.

Each input is a `texture_2d<f32>` under its own name, of straight RGBA as it was drawn. `sample(picture, uv)` reads one smoothly anywhere in the code, even inside an `if`; `bilinear` and `nearest` are samplers for WGSL's own `textureSampleLevel`, and `textureLoad` reads a texel exactly. Colors are as stored, not linear light, as everywhere in corte.

A shader that doesn't compile fails the source before the first frame, with the compiler's report pointing at the line of `wgsl` it's on. Shaders draw through the same renderer as 3D, so they run where it does: macOS on Apple silicon today. A 1080p frame takes about 3 ms, its trip to the GPU and back included. Both need `Pixels.Gpu`, and say so in their type: a composition that declares one is a `Composition<E, Pixels.Gpu>`. `corte` provides it; a program of your own provides `Pixels.Gpu.layer`, corte's renderer, which opens only when a source first asks for it.

A shader is still a pure function of its params, like any source: no state carries from one frame to the next, so frames render in any order, on any number of processes. Work that isn't a pixel at a time, such as sorting a column of pixels, or that needs more precision than a GPU's 32-bit floats, such as a deep zoom into a fractal, stays in a `Pixels.source` on the CPU.

## 3D

`Space.source` is a source that draws a world of meshes, with a depth buffer and light worked out at every pixel: sunlight that things shadow, light from the sky and the ground, darker corners, fog, focus and motion blur. It draws on the GPU, through a renderer corte ships for each platform: a 1080p world with everything on takes a few dozen milliseconds.

The renderer is a native package, such as `corte-space-darwin-arm64`, that corte lists as an optional dependency, so installing corte installs the one that fits the machine; there's nothing to set up. It's built for macOS on Apple silicon, which draws through Metal. Where corte has no build, or the package wasn't installed, a 3D source fails with a `SourceError` that says so, before the first frame: its reason is `GpuFailedError`, holding a `GpuError` whose reason is `GpuNotInstalledError`. A machine with no GPU at all, such as a Linux server, can draw through a Vulkan driver that runs on the CPU, such as Mesa's lavapipe.

```ts
const pawn = Space.lathe({ profile: [[0, 0], [0.34, 0], [0.3, 0.12], [0.12, 0.52], [0.2, 0.58], [0.12, 0.86], [0, 0.9]] })
const Board = Space.source("Board", { meshes: { square: Space.box(), pawn } })

h.pixels.source(Board.with({
  camera: { position: [12, 10, 12], projection: { kind: "orthographic", height: 9 } },
  light: { direction: [-0.6, 1.4, 0.8], ambient: 0.35 },
  things: [
    { mesh: "square", position: [0, 0, 0], scale: [8, 0.2, 8], color: "#CBBFA9" },
    { mesh: "pawn", position: [0.5, 0.1, 2.5], color: "#FFFFFF" },
  ],
}))
  .geometry({ x: 0, y: 0, width: 1920, height: 1080 })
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
| `Space.text(text, { font, depth, spacing })` | Text made solid from a font file's outlines, a unit an em, its baseline at y = 0, centered across: titles that stand in the world, shine and cast shadows |

Meshes are made once, when the source is ready. A thing names its mesh by the source's own keys, so a misspelled mesh doesn't compile: `Board.with` takes `"square"` and `"pawn"`. A world or a thing built apart from `with` says whose meshes it names in its type, `Space.Thing<Space.MeshName<typeof Board>>`, or only the ones it uses, `Space.Thing<"pawn">`, which fits every source with a pawn; a plain `Space.Thing`, or a helper left to infer `mesh: string`, names any mesh, which `Board.with` doesn't take. A helper for any 3D source is generic over the names, `<N extends string>(source: Pixels.Source<Space.World<N> | Space.Exposures<N>, Pixels.Gpu>)`. Meshes made in a loop go in a record typed by its keys, `Record<"c" | "o", Space.Mesh>`: spread into `meshes`, a `Record<string, Space.Mesh>` loses its names, and no thing can name them. Textures and animation clips are named by strings, checked when a frame draws. Each frame says the rest as data, the `World`:

| Field | Says |
|---|---|
| `camera` | Its `position`, the `target` it looks at, which way is `up`, a `projection`: `orthographic` with the `height` in world units the picture shows, or `perspective` with a field of view `fov` in degrees, and a `focus` |
| `light` | The `direction` sunlight comes from and its `color`, the `ambient` share every surface gets anyway, colored by the `sky` above and the `ground` below, and a `shadow` |
| `things` | Each a `mesh` by name, with a `position`, a `rotation` in degrees around x, then y, then z, a `scale`, one factor or one an axis, a `color`, a `texture`, a `material`, an `animation` for a skinned mesh, and whether it casts a `shadow`; or a group of things |
| `lights` | Lamps besides the sun: `point`s and `spot`s, each its own color, spots with shadows |
| `sky` | A sky drawn where nothing covers, with the sun in it, that also lights and shines in things |
| `background` | Paints what no thing covers; clear without it |
| `samples` | Draws each pixel from this many samples a side, for smooth edges |
| `fog` | Things fade into a `color` with distance, from `near` to `far`, and thin out above a `height` |
| `occlusion` | Surfaces darken where other things crowd them, within a `radius` |
| `bloom` | What's brighter than a `threshold` glows round itself |
| `outline` | Lines where things end and where surfaces turn: a drawn look |
| `rays` | Rays of sunlight through the gaps between things |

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

## Materials

Without a `material`, a thing is matte, as chalk or clay. With one, it shines: the sun and the lamps glint off it, and it reflects what's round it, the drawn sky or the light's sky and ground, sharp when it's smooth and soft when it's rough.

```ts
{ mesh: "ball", color: "#E6E9EE", material: { roughness: 0.15, metalness: 1 } }   // chrome
{ mesh: "box", color: "#E8574A", material: { roughness: 0.45 } }                  // plastic
{ mesh: "ball", color: "#BFE6FF", material: { roughness: 0.05, opacity: 0.2 } }   // glass
{ mesh: "bar", color: "#4AF2FF", material: { emission: 4 } }                       // neon
{ mesh: "fox", color: "#FFFFFF", material: { toon: 3 } }                           // cel shading
{ mesh: "screen", color: "#FFFFFF", texture: "show", material: { unlit: true } }   // a screen, as it is
```

| Field | Says |
|---|---|
| `roughness` | From 0, a mirror, to 1, chalk: 0.5 by default |
| `metalness` | From 0 to 1: metal reflects in its own color |
| `emission` | How much it glows in its own color, lit or not; above 1 it blooms, with `bloom` |
| `opacity` | Below 1 it's glass: drawn over what's behind it, farthest first, and more opaque at a glancing angle, as glass and water are. A clear thing casts no shadow unless it says so |
| `toon` | Light in this many bands instead of smoothly, with hard highlights; with `outline`, a drawn look |
| `unlit` | Shows its color and texture as they are, whatever the light: no sun, lamps, shading, reflections or darker corners, though fog still veils it. A screen that shows a scene pixel for pixel, a sign, a sprite. `emission` makes it glow on top |

## Lamps and the sky

`lights` are lamps besides the sun. A `point` shines every way from where it is, as far as its `range`; a `spot` shines toward its `target` in a cone `angle` degrees wide, its edge as soft as `softness`, and casts shadows when `shadow` says. Each has a `color` and an `intensity`.

```ts
lights: [
  { kind: "point", position: [2.6, 0.8, 1.2], color: "#FF4FA8", intensity: 2.5, range: 4 },
  { kind: "spot", position: [-3, 4, 2], target: [-1.6, 0, 0], color: "#9FE8FF", intensity: 3, range: 9, angle: 35, shadow: true },
],
sky: { zenith: "#3E6FD6", horizon: "#F7C99B", ground: "#5A4E58", sun: { size: 2.5, glow: 1.5 } },
fog: { color: "#F2CDA8", near: 6, far: 40, height: { base: 0.2, falloff: 1.2 } },
bloom: { strength: 0.9, threshold: 1, radius: 30 },
rays: { strength: 0.5 },
```

A `sky` is drawn where nothing covers: its `zenith` overhead, its `horizon`, its `ground` below the horizon, and the sun, where the light comes from, `size` degrees across with a `glow` round it. It also lights things from everywhere, in place of the light's `sky` and `ground`, and shines in what has a material. Fog with a `height` lies low: whole up to `base`, thinning above it. `bloom` lets what's brighter than its `threshold` glow `radius` pixels round, and `rays` send the sun's light through the gaps between things in front of it.

`outline` draws lines `width` pixels wide where things end, where depth jumps by more than a share `depth` of itself, and where surfaces turn by more than `normal`.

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
const Stage = Space.source("Stage", {
  meshes: { floor: Space.plane({ width: 20, height: 20, repeat: [10, 10] }), card: Space.plane() },
  textures: {
    tiles: { width: 64, height: 64, rgba: checker },
    hero: Space.image(new URL("./hero.png", import.meta.url), { sampling: "pixelated" }),
  },
})
```

A texture is straight RGBA made in code, or an image file that `Space.image` names and FFmpeg decodes when the composition's assets load. `sampling: "pixelated"` keeps its texels square, for pixel art. Its clear parts are holes, in the picture and in the shadow, so a sprite on a card stands in the world as a cutout and casts its own shape.

## Screens

A thing can show a scene: any frame of corte, drawn first as a texture of its own, every frame. Inside the `h.pixels` that shows a world, an `h.texture` has a `.name(...)`, a `.geometry({ width, height })` in pixels, and children like any group's: shapes, text, images, videos, even another 3D world. A thing whose `texture` names it shows them.

```ts
const screen = { mesh: "screen", color: "#FFFFFF", texture: "screen", material: { emission: 0.9 } }
h.pixels.source(Stage.with({ ...world, things: [screen] })).geometry(box).children(
  h.texture.name("screen").geometry({ width: 960, height: 540 }).children(
    h.rect.geometry({ x: 0, y: 0, width: 960, height: 540 }).style({ fill: "#151020" }),
    h.label.geometry({ x: 480, y: 300 }).style({ fontSize: 120, fill: "#DCFF47", anchor: "middle" }).children(`frame ${frame}`),
  ),
)
```

Any source of pixels gets its inputs this way: `draw` is handed them by name, as straight RGBA, after its params. A phone in a product video showing the app's animation, a television in a living room, a billboard over a street.

## Focus and motion blur

A camera's `focus` makes what's `distance` in front of it sharp, the target's distance by default, and blurs the rest the farther it is from there. `blur` is how wide the blur of something infinitely far away is, as a share of the picture's height: 0.01 is a soft background, 0.03 a portrait's.

```ts
camera: { position: [0, 1.2, 4], target: [0, 0.8, 0], projection: { kind: "perspective", fov: 30 }, focus: { blur: 0.02 } }
```

Motion blur is the world seen with the shutter open for a while: `Space.shutter` asks for the world at several moments around the frame's own and the source averages them, so what moves blurs along its path, and what turns blurs round its turn. Make the world a function of time, and give it to the shutter:

```ts
h.pixels.source(Stage.with(Space.shutter({ samples: 8, open: 0.5 }, (offset) => worldAt(frame + offset)))).geometry(box)
```

`open` is the share of a frame the shutter stays open, half by default, and each sample is a whole drawing, so eight samples cost eight frames' drawing. With several samples a drawing needs fewer of its own: `samples: 1` in each world is often enough.

## Models from files

Meshes made elsewhere come in as files: `Space.file` names an `.obj`, `.gltf` or `.glb` file, which the source reads when the composition's assets load.

```ts
const Stage = Space.source("Stage", {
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
| glTF, GLB | Every mesh of the default scene, placed by its nodes; positions, normals, `TEXCOORD_0`, `COLOR_0`, `JOINTS_0`, `WEIGHTS_0` and indices; each material's base color and base color texture; skins and animations. Buffers embedded as data URIs, beside a `.gltf`, or inside a `.glb` |

A model's base color texture comes with it, embedded in a GLB or as a data URI, and paints it unless the thing names a `texture` of its own. Other materials' textures, morph targets and compressed meshes are left out.

A model with a skin brings its skeleton and its animations. A thing plays one with `animation`: the `clip` by name, and the `time` into it, in seconds; it loops. A walk is a clip at the frame's time; a pose held is a clip at one time.

```ts
const Stage = Space.source("Stage", { meshes: { fox: Space.file(new URL("./Fox.glb", import.meta.url), { size: 2 }) } })
{ mesh: "fox", color: "#FFFFFF", position: [x, 0, 0], rotation: [0, 90, 0], animation: { clip: "Walk", time: frame / 30 } }
```

The skeleton bends the mesh on the GPU; `Space.fit` sizes a skinned model after it's bent, so its bones still fit it. Imported meshes are drawn on both sides, since models made elsewhere don't always turn their triangles the same way. To read a model's bytes yourself, `Space.obj`, `Space.gltf` and `Space.glb` make a mesh from them; a file they can't read fails with a `SpaceError` whose reason, such as `InvalidObjError` or `InvalidGltfError`, says what's wrong. `Space.gltf`'s `buffer`, which reads the buffers a glTF names, may fail with errors of its own.

## Following a 3D point

`Space.project(camera, box, point)` says where a point of the world lands in the box the world is drawn in: x and y in the box's own coordinates, and its depth. Labels, leader lines and captions drawn with shapes and text follow 3D things with it, and stay sharp outside the layer that dithers the world:

```ts
const top = Space.project(camera, box, [x, y + 1, z])
if (top !== undefined) h.label.geometry({ x: top.x, y: top.y }).style({ fontSize: 28, fill: "#FFFFFF" }).children("PAWN TO E4")
```

A point behind a perspective camera has no place in the picture, so it's `undefined`.

A point of a thing's own mesh gets into the world the way the source puts it there: `Space.placement` takes the groups round the thing and the thing itself, outermost first, and returns a function from the mesh's points to the world's. With `Space.fit`, which sizes a mesh as `Space.file` does, a model's own vertices land exactly on it, to draw its triangles over it, or a label on its nose:

```ts
const mesh = Space.fit(yield* Space.obj(text), { size: 1.75 })
const toWorld = Space.placement([herd, cow])
const nose = Space.project(camera, box, toWorld([0, 1.1, -0.8]))
```
