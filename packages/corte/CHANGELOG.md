# corte

## 0.1.3

### Patch Changes

- e74319d: `corte check` validates each frame without writing SVG, including text in masks, layers and texture inputs.
- 4bce71a: `corte check` now accepts `--scene` and `--range` so a single shot or time range can be checked without laying out the whole film.
- 33c4b34: corte's site moved to corte.film: the npm pages of corte and its native packages link it, and the README points at its guides, API reference and llms.txt there.
- d4fc53b: The corte-director skill no longer gives agents times to hit or asks them to estimate how long a step takes: modes, pilots and review rounds are bounded by scope and counts (a pilot's length, fidelity and what it shows; render passes; rounds), and progress is reported as what ran.
- 3520766: Add `Video.shutter` for 2D motion blur. Wrap a moving part of a view to average its exposures in linear light, keeping its samples on the same side of a cut.
- 0778521: A shape with an `opacity` and only a fill, or only a stroke, is drawn without an offscreen layer, so frames with many faded shapes draw several times faster. Its antialiased edge can differ by a few levels from before.
- 70a414c: Fold the `Composition` module into `Film`: a film is made, provided, prepared and read under one name, and `corte-video/Composition` no longer exists. `Film.composition` is `Film.make`. `Composition.entry`, `provide`, `prepare`, `decodeInput`, `isEntry`, `Prepared`, `PrepareError`, `FrameIndex`, `Format`, `Spec`, `ShotSpan`, `Warning`, `NoProps`, `Entry`, `Provided`, `Error`, `Services`, `Props`, `FrameError` and its reasons are the same under `Film`, and `Composition.isComposition` is `Film.isFilm`. The film's type is `Film.Film<Props, E, R>` (was `Composition.Composition<E, R, Props>`), in the order and with the defaults Effect's types have: `Film.Film` alone is a film without props that can't fail and needs nothing, `Film.Film<unknown, unknown, unknown>` is any film, and `Film.Entry<Props, E, R>` follows it. Error tags are `corte/Film/…`, and the type error of a film that still needs a service reads `"Provide these with Film.provide"`. The command's argument is `<film>`; its help, its messages and the guides say film where they said composition, a missing asset "is not declared in the film's assets", `--measure` names the part `film`, and the guide is at `/docs/films`.

  A nest that can't be laid out fails with `Film.LayoutError`, as a film does, with the nest's name in its new `nest` field: `Film.NestError` is gone, so `Effect.catchTag("LayoutError", …)` catches both.

- 208f891: Use `Video.ref` with `h.path.moveTo` and `geometry({ at })` to draw curves, outlines and annotations from a node's laid-out box. Build paths with drawing methods or compose command lists with `Scene.PathCommand`. A shot's overlays can follow the same drawings throughout its transitions. `corte inspect --json` shows each named box's oriented corners and bounds, and the resolved path geometry.
- e9c17bf: Build asymmetric grids with `.geometry({ span: { columns: 2, rows: 2 } })`. Grid, row and column layouts accept `gap: { x, y }` and preserve the other axis when a layout call changes one. `corte check` names children whose spans exceed the grid or are used outside one.
- 3f96de1: A text is laid out once for what it depends on, and its glyph outlines are kept on the thread that draws, so frames drawn at the same time no longer wait on each other for every letter. The pixels are the same.
- f077b9c: Measure advance widths for all printable characters mapped by a font's `cmap` (such as Polish and other extended Latin, Greek, and Cyrillic scripts) instead of falling back to the mean advance outside Latin-1.
- 0222263: Measure and wrap text with the same shaping as the Skia renderer, so kerning, ligatures and combining marks contribute their rendered advance to layout and `Video.textWidth`.
  Read font names and vertical metrics with Skrifa in the native addon. Use the shaped glyphs' bounds for culling and the renderer's font selection for missing-glyph warnings.

  When passing `Video.Fonts` to `VideoUI.prerender` or `Video.textWidth`, use the loaded value from `Assets.fonts` or `Assets.load`.

- 48006f4: Measure SVG paths with `Path.length`, follow a curve with `Path.sample`, and take a reusable section with `Path.trim`. Draw measured paths directly with `h.path.source`, including as a brush in a mask or as a moving highlight along a contour.
- 71c6a07: A span inside a label takes `translate`, `transform` and `blur`, and moves, turns and blurs from where layout put it without moving the rest of its label: split a title into a span per letter or word to animate each on its own. A label is now shaped whole across its spans, so splitting it keeps the kerning between them, and a ligature never joins two spans. A span that moves, turns or blurs never wraps.
- e5af12c: Add optional `--encoder` (`libx264`, `h264_nvenc`, `h264_videotoolbox`) for MP4 output in `Movie.write`, `Movie.render`, and `corte render`, with encoder-aware `--incremental` segment cache keys, `--processes` forwarding, and `corte doctor` detection.
- aeb9509: **Breaking change:** `Animation.progress` now takes named frame endpoints, like `Moment.progress`. Replace `Animation.progress(frame, start, duration, easing)` with `Animation.progress(frame, { from: start, to: start + duration, easing })`. If the film already has an ending frame, pass it directly as `to`.
- fb68da5: Renders are faster: `Movie.render` and `corte render` describe each frame in TypeScript and draw, convert and encode it in the native module, several pieces of the film at once, each with an FFmpeg of its own, joined over the sound. A film of flat graphics renders up to twice as fast, and one with layers and effects up to 1.4 times; a film whose time goes to its sources, 3D or footage gains less.

  `Movie.streamRender` is the same render as a stream of what it does (`SoundMixed`, `Drawn`, `Written`), for a progress view. `Rasterizer.make` makes a rasterizer of your own from what draws a frame to pixels.

  Breaking: `Movie.sink` and `Movie.Encoder` are removed, with `SinkOptions`, `MixOptions`, `EncoderTimings` and the errors `UnexpectedFrameError` and `WrongTransparencyError`. Use `Movie.render`, or `Movie.streamRender` to watch a render, and drop `Movie.Encoder.layer` from what you provide. `Movie.write` stays for frames no film drew, needs no `Encoder`, and returns nothing. `Movie.render` returns `{ output, concurrency, wallMs, sceneMs, rasterMs, encoder: { cpuMs, wallMs } }`, where `encoder` was in seconds, and `Movie.Frame` loses `transparent`. A canvas now records too (`Canvas.record`): build a `Rasterizer` of your own with `Rasterizer.make((assets) => Effect.succeed({ rgba, png }))`.

- 9da8d9a: Keep recursive 2D/3D `Space` compositions and `h.texture` inputs GPU-resident inside the native render graph on Metal, and generate `Space` texture mipmaps on the GPU across all platforms.
- 65b9630: Declare native Effect UI slots on `Video.view` and place them with `h.slots`. The caller can fill each named slot with drawings or child components that read the caller's shared values.

  **Breaking change**

  Read a `Video.view`'s decoded props from `h.props`. Migrate `view: (h, { title }) => h.label.children(title)` to `view: (h) => h.label.children(h.props.title)`.

- 4607f3f: Make a film the only kind of composition, and call its named spans shots everywhere. `Composition.make`, which drew a composition frame by frame from the scene IR, is gone, with `Composition.Definition`, `SceneAt`, `FrameSizeError` and `UnknownSceneError`: a picture computed from the frame number is a view that reads `Video.Time` in a film of one shot, and frames no view drew are drawn with the `Rasterizer` and written with `Movie.write`. So every prepared film has its `layout`, and nothing checks for a composition without one. `--scene` is `--shot` on every command, `Movie`'s `scene` option is `shot`, and `prepared.scenes` is `prepared.shots`: each `Composition.ShotSpan` (was `SceneSpan`) has its `key` (was `name`), its `view`, its `start` and `end` in film time and its frames. `OutsideSceneError` is `OutsideShotError`, and one `UnknownShotError` says a film has no such shot, however it was asked for: `asked` holds the key, or the view and key, and `shots` lists each shot with its view. In JSON, `corte timeline` prints `shots` with `key` and `view`, `corte inspect` prints `shot`, and the error codes are `unknown_shot_error` and `outside_shot_error`. `Film.composition` refuses a `durationInFrames` with a type error that says to give a shot its length.
- 82cf8b3: `corte timeline --json` gives each shot an exclusive `endFrame`. Its last frame is `endFrame - 1`, even when the film ends partway through a frame.

  **Breaking change.** Use `Cut.Shot` in place of `Film.ShotSpan`. A prepared shot now keeps its exact timing, length, encoded props or shared value and the frames it occupies. Its transition keeps both its settings and its frames. Check `transition.durationInFrames` for a blend that lasts at least one frame. Build cuts with `Cut.fromTiming` or `Cut.fromLayout` to assign frames at the requested rate. Each nest now carries its frame rate.

  `Cut.at` returns the shot that owns the frame. `Cut.find` returns the same timing and transition with the view's decoded props. Pass the actual components to `Cut.is` and `Cut.isAnyOf`.

- c1e3c52: Read the typed commands of a vector outline with `Path.commands` and rebuild a measurable path from edited or generated commands with `Path.fromCommands`.
- f4f14e7: Measure tight path bounds, distribute points by distance on each contour, and warp an outline. Draw, mask or clip with filled `Path.Region` values made by combining, cutting, intersecting or offsetting shapes.
- f335585: Draw a path in its own layout box with `h.path.source(svgPathData)`. Existing `h.path.d(svgPathData)` calls use the same setter.
- b7498a1: Use pixel sources and filters directly in views. The first frame that uses one prepares it once for that film. Incremental rendering now checks SkSL filters and redraws frames that depend on JavaScript filters.

  **Breaking changes** Remove `assets.sources` from `Film.make` and `Pixels.Gpu.layer` from programmatic renders. Use `yield* Terrain.prepare` in the timeline when a source or filter has a `load`. Raw scenes still use `Assets.load` to resolve names.

  Replace `Pixels.shader(name, options)` with `Pixels.source(name, options)` and `Scene.Filter.Grain(params)` with `Filters.Grain.with(params)`, likewise for the other built-in filters. Both SkSL sources and filters now accept numbers, colors and vectors. The 3D error types belong to `Space`.

  Pass drawings directly to a source by name, for example `h.pixels.source(Melt.with(params), { picture: scene })`. Replace `h.texture.name("screen").geometry(size).children(view)` with `{ screen: Video.texture(size, view) }` for a screen with its own dimensions. A direct input follows the source box and resolution. Give repeated instances with the same source and inputs distinct keys. List fixed input names in `inputs` on JavaScript sources and 3D worlds to check them in TypeScript.

- 5fc5973: Add the `Transition` module (`corte-video/Transition`) with `Transition.make` for programmable Effect UI transitions (clips, transforms, masks, filtered layers, multi-slot splits, and `h.pixels` / WGSL shaders), the six classic transitions built on top of it (`Transition.fade`, `wipe`, `slide`, `iris`, `slice`, `zoom`), and the pipeable `Transition.easing` combinator.

  **Breaking changes:**

  - Replace `Film.shot`'s `enter: { kind, over }` option with `transition: Transition.Transition` (for example, `transition: Transition.fade("0.5 seconds")` or `transition: Transition.iris("0.6 seconds", { at: { x: "30%", y: "60%" } })`).
  - Rename `Composition.SceneTransition.kind` to `name`, `Film.Shot.enter` to `transition`, and move `Film.Edge` to `Transition.Edge`.

- 7c242a4: Ship Skia and the renderer for 3D and shaders together in one native package per platform. Corte still loads each renderer on demand.
- 2feff5a: **Breaking change:** `Animation.typewriter` and `Animation.graphemes` are removed: `Animation` keeps the math of motion over time, not splitting text. Split text with JavaScript's `Intl.Segmenter`, which keeps an accented letter or an emoji whole: `Array.from(new Intl.Segmenter().segment(text), (part) => part.segment)`, or with `{ granularity: "word" }` for words. To type text a character at a time, slice those parts: `.slice(0, Math.max(0, Math.floor((frame - start) * perFrame))).join("")`.
- 0e1d478: Remove `Rasterizer.Canvas.svg` and the internal SVG serializer now that Skia draws frames directly.
- bc21991: Remove remaining `resvg`/SVG-bridge leftovers: parse imported SVGs once directly into Skia pictures (`Assets.VectorImage` now carries `missingFonts` directly and drops `Assets.Drawing`), return decoded straight-RGBA `VideoFrame`s from `Assets.DecodedVideo.frameAt` without JPEG/PNG re-encoding, average motion blur exposures natively inside Skia, and drop `@resvg/resvg-js`.
- b56fd44: Add `corte-video/Easing` with presets, cubic Bézier curves, piecewise curves, regular steps, and curves sampled from functions. Use the same JSON-serializable curve for animation, transitions, and audio automation.

  **Breaking changes**

  - Replace easing strings such as `"easeOut"` with curve values such as `Easing.easeOut`. In JSON, a preset is written as `{ "_tag": "Preset", "name": "easeOut" }`.
  - Replace `Animation.Easing.easeOut(t)` with `Easing.evaluate(Easing.easeOut, t)` and the `Animation.EasingNames` schema with `Easing.Easing`.
  - Use `Easing.sample(fn)` to turn a custom function into a reusable curve. This approximates the function with straight segments. Use `Easing.piecewise` for explicit jumps or to join curves.
  - Sound fade-outs evaluate easing from the start of the fade toward silence, the same direction as keyframes and mix releases.

- 42a9dad: Add `Rig2D.make` and `Rig2D.pose` to reuse a joint hierarchy across scenes. Each pose provides named joint transforms, target reach, and deformed SVG path data.
- 0e8fc61: The corte skill's review page says how to check a drawing that has a reference, or a body with hands and joints: crop the parts you drew or changed at full size with `corte frame --focus` and set each beside the reference, instead of judging it from the whole frame.
- f766b04: Composite eligible Space frames directly in Skia on Metal, keeping the 3D texture on the GPU until the frame is composed. CPU and vector exports use the existing RGBA path.

  Ship Skia and Space in one native addon per platform. CPU-only rendering can still load the addon without a GPU.

- e2e7b7b: Skia is updated from 0.153 to 0.158. Frames are drawn the same; the newer Skia can hand a frame over as YUV converted on the GPU, which a faster render will use. On Linux the addon now carries its own FreeType instead of using the system's, so a font draws the same on every system, and it runs on glibc 2.28 or later (it was 2.30).
- 0a16f2f: Skia now draws every frame directly from laid-out scene geometry, including text, images, masks and filtered layers. Imported SVG artwork is prepared once per composition. Native filtered layers process the region their contents can affect, and video frames pass from FFmpeg to the compositor as raw pixels. Explicit SVG export remains available.
- 6ea68bf: Choose where Skia draws with `--raster-device auto|cpu|gpu`. Set `CORTE_RASTER_DEVICE` to supply a default across commands. When neither is set, `auto` uses Metal on macOS or Vulkan on Linux and Windows when usable hardware is available and falls back to CPU. Programs can provide `Skia.layerGpu` or `Skia.layerAuto`. All three Skia layers provide the `Rasterizer.Device` service so programs can inspect the selected device.
- 60233f8: Keep SkSL sources and layer filters on the GPU when their parent group is faded or clipped in a GPU render.
- 3449c6c: Write a custom layer filter in SkSL with `Pixels.filter`. Skia can apply a chain of these filters while the layer stays on the GPU, including layers containing Space textures on Metal.

  `Pixels.shader` now takes `sksl`. Port WGSL sources to `half4 main(float2 p)` with named uniforms and premultiplied RGBA output. Skia draws the shader and its named inputs on the same backend as the scene. The old WGSL fragment pipeline and `Pixels.Gpu.shader` have been removed.

- 7d5661d: Load what a `Pixels.source` or `Pixels.filter` needs once, as data, and draw every slow one on `corte render`'s threads. `prepare` is gone: a source that reads a file or a film's service first gives `load: Pixels.load(data, effect)`, where `effect` runs once on the render's own thread and returns data in the form the Schema `data` encodes to, and `draw` gets what `data` decoded last, `(canvas, params, inputs, data)` for a source and `(canvas, params, layer, data)` for a filter. A thread finds the source among the composition's `assets.sources`, is sent the data once and decodes it itself, so a decode can build what isn't data on each thread; it never builds the film's services. Typed arrays described with `SharedMemory.schema` reach every thread without a copy. Data that doesn't decode fails the preparation with an `InvalidDataError`. How a source gets ready is corte's own now, no longer a public `prepare` member. A source a thread can't draw is named, with a `reason` and a `message`, in `sourcesOnMainThread` and a `source_on_main_thread` finding.
- 77f9a47: `h.span.id(id)` names a span's box for `Video.ref`, where its line put it and as it moves: a path that underlines or circles a word follows it when the text around it changes or the span moves. A span with an id never wraps.
- 5c3f620: `Path.offset` moves curved boundaries smoothly from zero and can shrink thin shapes even when they span a large distance. `Path.subtract` handles touching and repeated circular cuts. Regions keep double-precision curves between operations.
- a6edee6: Text is laid out and drawn by one engine, Parley: where lines break, where each letter goes and what a label covers are measured exactly as they're drawn, right-to-left text, tracking and fallback fonts included. Lines break where Unicode allows, never at a no-break space nor inside a word two spans share. A ligature that joins letters of two spans is drawn with the first, as a browser draws it; to move each glyph on its own in a font with ligatures, split by `Text.layout`'s clusters. A scaled span's blur scales with it, a label drawn from `Text.layout` keeps the layout's lines and cut wherever it's placed, and rooms are measured with the fonts views read under `Video.Fonts`.
- 97f940d: A new `Text` module lays text out as a value a view reads: `Text.layout(text, { fonts, font, fontSize, width, … })` returns a `Result` of the text laid out as a label lays it out, with its lines and its clusters (each letter, ligature or emoji, with where it's drawn and its outline as a `Path.Region`), and `Text.find(layout, "word")` finds a word's clusters by its text. `h.label.layout(layout)` draws a label from it, so what a view draws from the layout stays on its letters; its spans split the layout's text to paint and move.

  **Breaking change:** `Video.textWidth` is removed. Use `Text.layout(text, { fonts: h.reads.fonts, fontSize, font })` and read its `width`.

- 42a9dad: Add `Kinematics.reach` for posing two linked parts of a 2D drawing, subject to joint limits. It returns the joint, actual endpoint, and headings of both parts so the same pose can drive artwork and attachments.
- b83b5cd: Report invalid 3D part references as `Pixels.InvalidPartError` with the field's path, and recursive nest frames as `Composition.NestInsideItselfError` with the repeated frame and its loop. Acyclic nest chains can exceed 32 levels in picture, audio, captions, and CLI reports.
- 443fcd7: `Video.room(h, (room) => …)` draws with the room layout gives it: the grid cell, column or frame it lands in, `room.width` by `room.height`. `Video.Size` read inside a room is the room, so a view sized by `Video.Size` fits a cell as it fits a frame; it can now be a fraction of a pixel, or 0. A room takes all the room it's offered and what it draws can't make it bigger; the frame is laid out with each room empty, then drawn again with what each one got. Two rooms in one view take a `key` each: `Video.room(h, { key }, draw)`.
- 0c7eb38: **Breaking change:** a view's time is in seconds, and a length of time is written in words. A frame is no longer a unit of time, so a motion lasts as long at 24 frames a second as at 60, and a number beside a moment is never taken for frames or milliseconds.

  - `Video.Now` is `{ age, remaining, fps, at }`: seconds since the stretch began and until it ends. `now.frame` and `now.durationInFrames` are gone. `Video.frame(now)` gives the frame number for what is a frame's own, a counter or grain; `Video.posterize(now, { frames: 2 })` holds a pose on twos.
  - `Video.since(now, mark)` gives seconds, not frames.
  - A window is said with moments of the film and lengths in words, in `Video.during`, `Video.at`, the new `Video.within` and `Animation.progress`: `{ start, end }`, `{ start, length: "0.4 seconds" }`, `{ end, length }` or `{ last: "2 seconds" }`. `from`, `until` and `durationInFrames` are gone, and `Video.at` takes `age` in seconds where it took `frame`. A range, such as a line the timeline returned, passes whole: `Video.during(h, line, draw)`. A window that ends on a moment now closes on the frame that moment falls in, so two windows that meet at a mark never draw on the same frame. One that leaves its end out stays open for as long as its shot is drawn: what was on at a shot's last frame is still on while a transition fades the shot out, where it used to vanish. A window with no length, a `length` or `last` of zero or less or an end at or before its start, is open nowhere.
  - `Animation.progress` and `Animation.interpolate` take the view's `now` for the film's time, `Animation.progress(now, { start: hit, length: "0.4 seconds" }, { easing: Easing.backOut })` and `Animation.interpolate(now, [["0 seconds", 1], [drop, 1.2]])`, or a number for anything else, `Animation.progress(level, { from: -60, to: 0 }, { easing })`. The easing moved to an option after the span or the track.
  - `Animation.spring` is removed, and `Easing.spring({ overshoot })` is new. What runs past its end and comes back is an easing over a window, whose length says how long it takes: `Animation.progress(now, { start: hit, length: "0.8 seconds" }, { easing: Easing.spring({ overshoot: 0.2 }) })` goes a fifth past its end, swings back and is at rest when the window closes. Where a spring was given `damping`, say how far past it went instead; `Easing.backOut` still goes a tenth past and comes back once.
  - `Moment.progress` and `Moment.Motion` are removed: `Animation.progress(now, { start: drop, end: land })`.
  - `Moment.add`, `Moment.subtract`, `Moment.make` and `Moment.makeUnsafe` take a `Moment.Span`, `"0.3 seconds"` or a `Duration`, and refuse a bare number, which was read as milliseconds. `Moment.Range` is the Schema of a `{ start, end }` a view takes in its props.
  - `Video.makeNow` takes `{ age, length, fps }`.

  To migrate a view, say the time each frame count meant: twelve frames at 30 a second are `"0.4 seconds"`, and `now.frame * 2` degrees are `now.age * 60`.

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
