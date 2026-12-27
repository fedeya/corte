# corte

## 0.2.1

### Patch Changes

- bfa091c: Animate numbers, colors and choices and the structs of them, and act a character in overlays. `Animation.interpolate(t, keys, { as: schema })` eases numbers, whole numbers (rounded), and the structs, tuples and records by name of what animates, takes `Scene.Color` through OKLab, and holds literals, booleans and strings from their key; any other schema fails saying where, unless `Animation.overrideToInterpolator` gives it its own way. `Animation.overlay(t, keys, { as: Struct, fadeIn, fadeOut, end, weight })` lays keys of some of a struct's fields over the pose under it, as gestures stacked with `pipe` over a rest pose. `Animation.toInterpolator` mixes two values by a weight, and `Animation.overrideToInterpolator` gives a schema its own way between keys.

  BREAKING CHANGE: `Animation.Track` is now a function of the values' schema, as `Schema.Array(item)` is: decode a track of numbers with `Animation.Track(Schema.Finite)` where you decoded with `Animation.Track`.

- 84591c5: Compose `Space.compute` calls in a `Space.simulation` update. Each calculation reads the complete results it depends on while the simulation advances a single step. Return columns alongside `Space.wgsl` expressions to calculate values such as velocity in the final state write.

  **Breaking change.** Replace `input.seconds` with `input.deltaTime` in simulation WGSL. The `update` callback uses `deltaTime` too. It measures seconds per physical step, while `time` measures seconds since the simulation started.

- cb11e49: An image declares the points other drawings meet, once, in its own pixels: `Assets.image(name, file, { points: { crown: { x, y, angle } } })`, where `angle` is the way the point faces, in degrees clockwise from the picture's right. `Video.ref(id, image).point("crown")` reads one wherever the image is drawn, through its fit, transforms and cameras, and a name the image doesn't declare is a type error. `anchor` takes pixels and shares of the drawing's own box, `{ x: 12, y: 40 }`, and a `Video.ref` point of the drawing itself or of a part inside it, so a glove is pinned by its wrist and a puppet by its hand. `geometry({ inherit: { rotation, scale } })` hangs a drawing on the point it's pinned at: it turns so its anchor faces the way that point faces, and with `scale` its size is in that point's pixels, each from 0 to 1 so a weight can take it on and let it go. `corte frame` and `Movie.inspect` list each declared point where it lands and the way it faces (`namedPoints`, `node.named`), and each pinned drawing's joint: the point, where its anchor landed, the gap between them and how much it turned and scaled (`joints`, `node.joint`).

  A drawing now turns and scales about its `anchor` when it has one, so the anchor stays where it's pinned; before, it turned about its middle. Give its transform `origin: "center"` to keep the old pivot. Handle the `MissingPoint` and `AnchorOutside` problems in exhaustive matches on `FrameLayoutError.problem`.

- 29ad039: Keep the light above white in an EXR panorama. A 16-bit EXR, one with an alpha or one of a single channel was clipped to white as it was read, so its lamps and suns lit and reflected no more than a white wall. Films lit by such a file get brighter: lower the sky's `strength` or the world's `exposure` to taste. A value too bright for a 16-bit EXR, which stores it as an infinity, now lights as the most 16 bits hold instead of black.
- fd1ae1e: Breaking change for raster footage. `RasterVideo.frameAt` now returns the original picture on screen at the requested source time, including at variable frame rates. `frames` counts pictures in the file and `VideoFrame.index` counts from zero in presentation order. Replace `index / filmFps` with `VideoFrame.start`, the presentation time as a `Duration` from file start, and use `seconds` for duration. Use `Assets.PictureIndex` for the new index and keep a separate `Film.FrameIndex` for film frames. Invalidate saved frame numbers and caches made on the film grid. `Footage.play` and `h.video.clip` keep their syntax. A held trim excludes the picture starting at its out point.

  `Footage.Playing` and the JSON of a placed `Footage.Clip` require the original exclusive `to` as a `Duration`, including for nests. Regenerate saved clips and shot props from the edit or supply the original out point. The rounded film end cannot recover it. Test `"loop" in clip` instead of `"to" in clip` for loops.

  `corte find` reports source times with up to nine decimal places. Copy text such as `"2.183333333 seconds"` into a trim. Update text parsers expecting the short unit `s` or exactly three decimals. JSON keeps numeric seconds. Use `Duration.seconds` without first rounding to milliseconds. For `--changes` and the nested `video` of a change in `--footage`, move reads of the former `end` to `lastStart`. The new `end` is exclusive like a text occurrence's and is omitted when unknown. Check for it before using it as `to`. Both indices in `frames` remain inclusive. Text occurrences also omit `end` when the picture track has no known end. Still images have neither `start` nor `end`.

  Saved clips now fail at `end` if the placed duration contradicts the source interval and rate. Reapply edits through `Footage.play` and regenerate the clip. Loops cannot also carry a placed end. Clip duration, cues and shared sound ranges use the same time conversion, including slow-motion cuts copied from `find`.

- 1843bb3: Move a point by pixels with `Video.offset(point, { space, x, y })`. `space: "picture"` keeps a label or a path's end a fixed number of pixels from a drawing on screen, through cameras, transforms and deformations. `space: "drawing"` moves a `Video.ref(id).point(…)` in the drawing's own pixels, so it turns and scales with it. Read where points land as numbers with `Video.measure(h, { points: { grip } }, (points) => …)`, for a calculation such as `Kinematics.reach`. It takes no room in its group's layout. `corte frame` and `Movie.inspect` list each point read, in its group's axes and in the picture's pixels.

  `ref.point(point, { offset })` is gone: write `Video.offset(ref.point(point), { space: "drawing", x, y })`. Handle `FrameLayoutError` in exhaustive matches on `VideoUI.SceneTreeError.reason`.

- 3549aa2: Draw smoke with `h.volume(grid).medium({ absorption, scattering })` in a Space view or with `Space.tags`. The sampled grid sets the bounds. A camera can enter the medium without crossing a visible surface.
- 21d34db: A Lottie animation is a video: `Assets.video` takes a Lottie JSON file or a dotLottie archive,
  read with velato and drawn as vectors at each frame's time, placed with `Footage.play` and drawn
  with `h.video`. Its image layers show the pictures it holds or keeps beside it, and Gaussian blur,
  drop shadow, fill and tint effects are drawn. What corte doesn't draw yet, such as text layers and
  expressions, fails to load with `Assets.UnsupportedLottieError`, naming each feature and the layers
  that use it; a file velato can't read fails with `Assets.UnreadableLottieError`. `corte frame`
  lists the layers each Lottie shows. `Footage.loop(video, { from, to, rate })` goes round a part of
  any video, its sound with it, until its shot ends, as `Sound.loop` does. `Assets.DecodedVideo` is
  now `Assets.RasterVideo | Assets.VectorVideo`, told apart by `kind`, and `Footage.Clip` is a placed
  clip or a looping one, which has no `end`.
- 36bcb0d: Fill a Space material with a `volume`, as water, wine, milk or blood fill what holds them. Its `absorption` takes light, turning it a `color` after a `distance`, and its `scattering` turns light aside every `distance`, so it glows where the sun, points, spots and the sky light it. Each is said on its own: wine only absorbs, milk only scatters, the sea does both. The scattering's `tint`, white by default, says how much of each color it scatters beside the others, and its `distance` how much in all. `absorption: false` or `scattering: false` turns off either one a model or an earlier `.material` gave, and leaves the other and the bending. How much of it each pixel sees through is measured, to its far side or to what's solid behind it, and the view through it bends to land on what it meets. glTF models' volume attenuation is drawn as an absorption. `corte frame --json` lists both with their coefficients, `false` where one is off, and `transmissionVariesBy` says what varies a transmission it reports as `"per pixel"`.

  Light shafts in world fog show through a closed volume. The material dims and colors the light behind it, while the fog in front keeps its own light. Partly covered pixels at antialiased edges keep the beam and the tint of the glass. Thin lines behind a flat volume stay continuous across the diagonal between its triangles.

  Space counts the temporary textures used to trace refracted rays when deciding how many frames to draw at once. Cameras and shutter samples share those textures within a frame. A frame that exceeds the budget can still render on its own.

- b27f4f8: `corte motion` reads a view's drawings: what it draws, held over the frames that show it, as an animator holds a drawing on twos. Each path lists its drawings, how many frames each is held and how far each moves from the one before (`on twos, each moving 64, 62, 66 px`), and `--output` draws them one over another, the later the stronger, as an onion skin, in place of the boxes it drew before. A jump is now told between drawings, so a walk on twos, or a puppet moved on twos by what holds it, no longer reads as a jump on every drawing; a drawing that pops still does. Its `--json` answer gives each path a `drawings` list.
- a3c9691: Bake closed 3D parts with `Space.distanceField` and read distance, normal and obstacle velocity in a GPU simulation with `Space.input.distance`.
- 8445f91: Gradients and `Filters.GradientMap` mix their colors in OKLab with alpha premultiplied, as CSS does by default, so red to blue passes `#8C53A2` instead of `#800080`. Choose another way with `interpolation` (`"oklch"`, `"oklch longer hue"`, `"srgb"`, `"srgb-linear"` and more, as `Scene.ColorInterpolation` lists them), and mix two colors the same way with `Scene.colorInterpolator`. To keep a gradient as it looked before, write `interpolation: "srgb"`.
- d70fd87: Rectangular lights now cast shadows by default. Move a card across a panel to cut the highlight on metal while the rest of the panel still lights the floor. Rigid objects can keep their contact shadows alongside cutouts and skinned meshes. These scenes can cost more to render, and very close cutout edges can still leak light.

  BREAKING CHANGE: To keep the previous lighting and skip the shadow work, set `shadow: false` in `h.rectAreaLight.style` or on `Space.RectAreaLight`. In `Movie.inspect` and `corte frame --json`, read the panel’s `shadowed` as a boolean instead of the literal `false`. It reports the setting at the first shutter sample.

- 82a64a8: Use `.reflections("planar")` on a plane in perspective to reflect the scene in moving water or a wet floor. The material's normal, viewing angle, roughness and coat control the reflection. Code that switches exhaustively on inspected reflections should handle `reflects: "planar"`. For a helper that passes a reflection choice to a group, use `NonNullable<Space.Group["reflections"]>` to accept only the choices a group can share.
- 428c342: Search `corte docs` by the effect you want. Alternate terms such as `god rays` and `karaoke` lead to matching fields and recipes. Results link to examples and recipes that use the matching API. In a checkout, the first search builds the index automatically and picks up local films under `examples/`.
- aa5b16d: Let a Space world vary its `exposure` during a shutter. Each sample now contributes its own exposed light to the average before the shared `tone` curve. Fixed exposures and single samples keep their previous rendering.
- 2b11a0a: Use `Gesture.chain` from `corte-video/kit` to carry a gust or the movement of a pin down a scarf, ribbon or lock of hair. Read the points at any frame to draw the chain and its decorations together. After the recording ends, the chain keeps its final shape and follows the pin.
- 6007b4e: **Breaking change.** The sun, spotlights and point lights in Space now cast shadows by default on surfaces and in scattering fog. Explicit shadow presets and mesh `.shadow({ cast, receive })` settings still work as before.

  To keep the previous look, set `shadow: false` on each light that omitted `shadow`. For a spot or point light, use `lamp.style({ shadow: false })`. For an explicit sun, add `shadow: false` to its existing `light` settings. If the scene used the implicit sun, use `.environment({ light: { direction: [-1, 2, 1.5], shadow: false } })` to keep its direction and ambient light. A panorama or imported lights still replace the implicit sun.

  When reading `corte frame --json` or `Movie.inspect`, expect the implicit sun in `lights` and effective choices for each surface in `shadowSurfaces`, including surfaces without overrides. Named surfaces use paths such as `things[0].materials.Glass`. If copies of a surface differ in whether they cast, `cast` reads `"material"`.

- 0424d2c: Add `Space.density` to turn particle positions into a scalar grid on the GPU. Read it in a shader or compute program, or draw its surface with `Space.isosurface`.
- 27e89cb: Compose balls, rotated ellipsoids, planes and scalar grids with `Space.field.sum`
  or `sumAll`. Sample them with `Space.field.toGrid` and pipe the result into
  `Space.isosurface`. A grid from `Space.density` can supply both values and the
  sampling box. Read one cell of a selected grid with `Space.input.grids`
  and its `load` operation.

  Stored options with an explicit `size` retain their component count in
  `Space.grid`, `Space.input.grid` and `Space.input.grids`.

- 7976edb: Give a row of `h.instances.placements` a `key` in a Space view, as in `cars.map((car) => ({ key: car.id, position: car.position }))`, and it stays the same copy when the rows change order or others come and go. Without a key, a copy is known by its row's index, as before. Two rows of one batch with the same key, whichever variant they show, fail the frame and the query, naming both rows. A shader's instance attributes still go by index: make them from the same sorted list as the rows.

  **Breaking change.** `Space.Hit`'s `rows` now holds `{ index, key? }` for each `h.instances` round the part, outermost first, where it held the index alone. Read `hit.rows[0]?.index` where you read `hit.rows[0]`, and `hit.rows.map((row) => row.index)` for the list of numbers. To know which copy was hit when rows are sorted, compare `hit.rows[0]?.key` with your own ids. `hit.keys` still has the keys of elements alone.

- ec0f57a: Draw the surface of a scalar 3D grid with `Space.isosurface`. Give the result to `h.mesh` to place and paint it, including grids computed on the GPU and signed distances from `Space.distanceField`.
- 4130f5c: Use `Space.input.neighbors` inside a simulation step to visit other particles within a radius of a 3D position. Bind state or intermediate positions with `.with`. The GPU preserves row indices and shares each spatial index across calculations that read the same positions and radius.
- bedbf50: Use `Space.transfer` in a simulation update to distribute particle values to a 3D grid, process cells with `Space.compute` and sample the results back on particles. Both directions share quadratic weights. Frame errors identify particles missing the grid margin.
- ad5deda: Keep a narrow spotlight visible as it sweeps through a free Space volume. Smoke between the camera and the beam still dims the light.
- 0452fb3: Keep thin wires and small highlights steady during a Space focus pull. A bright point in front of the focal plane now spreads its light across the whole blur disc, including where it crosses a tile boundary. A sharp foreground edge still blocks light from behind.
- f241981: In a Space view, give `volume.density` on a paint or combined part a scalar grid from `Space.field.toGrid` or `Space.density` to vary absorption and scattering inside the mesh. Named edits keep the part's coordinates. A grid painted over the combination spans the whole mesh. Inspect its source, local bounds and transform into the object with `Movie.inspect` or `corte frame`.

## 0.2.0

Write `length: "0.4 seconds"` for a title animation and it lands on the same beat at 24, 30 or 60 fps. In corte 0.2, you can use the same timing for a camera move, a transition or a fade in the mix.

**This release has breaking changes.** The [migration guide from 0.1.2](https://corte.film/docs/upgrading-to-0-2) starts with the three edits to the starter film.

### What’s new

- **Motion and type.** Pan across a drawing with `h.camera`, pose a character with `Rig2D`, or animate a title one word, line or letter at a time.
- **3D and physics.** Build a reusable world with `Space.view`. Shine a light through fog, extrude text, and use `Physics` to make objects fall, collide or swing from joints.
- **Audio.** `corte listen` flags dialogue that gets buried in the mix, even when a voice runs through a compressor or limiter.
- **Rendering.** `corte render --incremental` reuses unchanged 3D frames and encoded segments. `corte benchmark` times repeated renders and checks whether the pictures changed.
- **Local API reference.** Run `corte docs Film.make` to see the signature and examples for the version installed in your project.

### Upgrading from 0.1.2

| In 0.1.2                                   | In 0.2.0                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------- |
| `Film.composition` and `Composition.entry` | `Film.make` and `Film.entry`                                            |
| `now.frame / fps`                          | `now.age` in seconds                                                    |
| `--scene`                                  | `--shot`                                                                |
| Music automatically dips under dialogue    | Use `Futz.underDialogue()` from `corte-video/kit` to keep that behavior |

Keep both Effect packages at 4.2.0 for this release.

```sh
bun add --exact corte-video@0.2.0 effect@4.2.0 @effect/platform-bun@4.2.0
bunx corte install skill
bun run check
```

[Start a new film](https://corte.film/docs/getting-started) · [Compare 0.1.2 and 0.2.0](https://github.com/fedeya/corte/compare/v0.1.2...v0.2.0)

[Detailed notes for all 194 changes](https://github.com/fedeya/corte/blob/v0.2.0/packages/corte/CHANGELOG.md#020)

## 0.1.2

### Patch Changes

- 5250a33: `corte --version` says the version installed, instead of 0.0.0.

## 0.1.1

### Patch Changes

- 333f729: corte is installed and imported by the name npm has it under: `bun add corte-video`, and `import { Movie } from "corte-video"`. Its command is still `corte`. A project that installed it with the alias `corte@npm:corte-video` keeps working as it is, importing from `corte`.
- b991cc1: Everything else since 0.1.0:

  - **Breaking:** every frame is drawn by Skia. resvg is gone as a second rasterizer, and with it the `Resvg` module, `Rasterizer.Backend`, `OutOfReachError` and `--backend`; `BackendNotInstalledError` and `BackendLoadError` are now `SkiaNotInstalledError` and `SkiaLoadError`. SVG files are read by the usvg inside Skia's addon, so `@resvg/resvg-js` is no longer a dependency.
  - **Breaking:** a Space world's sky says its `kind`: a drawn sky is `{ kind: "gradient", zenith, … }`, and `{ kind: "panorama", panorama, … }` lights the world with an HDR panorama of its surroundings.
  - `corte new` starts a project: dependencies, a film to begin from, and the corte skill for the coding agent.
  - Voices act: a voice can declare its lines are acted with an `intensity`, and the type checker casts it only with an engine that acts it. `Speech.model("chatterbox")` acts a line from flat to a shout, in 19 languages, in a voice copied from a recording. `ElevenLabs.voice` casts an ElevenLabs voice in one line, and `Speech.cached` keeps an engine of your own's takes on disk, so a cloud voice bills each line once.
  - `corte rhythm` reads a film's pacing, its cuts against its beats, from the film itself.
  - `Scene.Filter.Displace` and `Scene.Filter.Holes` waver and wear a layer with noise, and `Look` names chains of filters (`Look.chalk()`, `Look.boil(…)`, `Look.sepia()`, …) for a layer's `filters`, which also takes a filter or a hole (`false`, `null`, `undefined`) in place.
  - Space reads the glTF files exporters write (Draco and meshopt meshes, sparse accessors, textures beside the file), fills extruded faces and tube caps whole, and CSS colors, SVG paths and spoken numbers are read with maintained libraries.
  - The corte skill and its film template are up to date with the library.
  - corte's npm page shows the repository's README, with what corte needs (Bun and FFmpeg), its modules and commands, and the voices' licenses.

- d8fdab9: corte's npm page links its site, corte.fedeya.sh, and its issues, and says it runs on Bun 1.4.3 or later rather than Node; its README points at the guides and at llms.txt. Each native package links the same and names its own folder in the repository, can be opened under Yarn's Plug'n'Play, and, like corte, lets tools import its `package.json`.
- 65a5751: corte runs on Linux and Windows as well as macOS, on x64 and ARM64: its 3D renderer and its Skia rasterizer come built for macOS (Apple silicon and Intel), Linux with glibc 2.30 or later, and Windows, each in a package your package manager installs only where it runs. 3D draws with Metal on macOS, Vulkan on Linux, and Direct3D 12 or Vulkan on Windows. `corte doctor` gives install hints for each system.
- 4dd1947: Mark corte as a public alpha and let users know to expect breaking API changes as the design takes shape.

## 0.1.0

### Minor Changes

- The first early-access release. corte is on npm as `corte-video` until the name `corte` is handed over: install it with `bun add corte@npm:corte-video`, which keeps `corte` as the name films import and the command.
