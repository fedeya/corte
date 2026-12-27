# Where a feature belongs

In the [button shot](examples/features/Rig2D.ts), raise the button above the worker's
reach. The solver finds the nearest pose, the drawing still bends at the elbow and the film
chooses how the worker reacts. Those decisions belong in different places.

| Who owns the decision | What to put there | What it can depend on |
| --- | --- | --- |
| Runtime | Native addon loading, FFmpeg processes, time spans, cache location, trace names, color conversion, vector math, audio codecs, resampling, model downloads and ONNX sessions | Platform and Effect, with no dependency on other corte libraries |
| [Shapes](packages/shapes) | Shared path commands, curve math and mesh constraints | Effect Schema and SVG parsing |
| [Assets](packages/assets) | File references, font and image preparation, SVG and 3D model import, audio and video decoding, providers and catalog generation | Runtime, Effect and format readers |
| [Audio](packages/audio) | Synthesis, sample processing, loudness, spectra and onset detection | Runtime, Effect and fft.js |
| Core | What a shot means, what the renderer can draw or play, and how to prepare and sample it | Runtime, Shapes, Audio, Assets contracts, mesh geometry and lazy loaders, engine code, platform and format adapters |
| [Space](packages/space) | 3D components, world schemas, compilation, mesh composition, projection, posing, inspection and GPU rendering | Core view and shared 3D contracts, Geometry mesh builders, Assets, Runtime and Effect UI |
| A discipline | A reusable technique, such as solving a chain of joints for a target | Public Core modules and explicit, acyclic dependencies on other disciplines. Geometry also uses Shapes. Speech and Rigging also use Runtime. |
| [Kit](packages/kit) | An editable creative choice, such as a particular walk, radio sound or title reveal | Public Core and discipline modules |
| The film | The performance, content and timing of this shot | Any public module |
| Analysis, Director, Studio and [CLI](packages/cli) | Inspecting the result, choosing a direction, editing and running commands | The film and engine. The engine runs without them. |

A discipline can start as a module. Give it a workspace package when it can own its
dependencies and use public contracts across the boundary. Keep the single install and
version of `corte-video`. Consider separate distribution for an independently versioned
integration or a runtime that would otherwise make every install large. A new GitHub
`package: …` label describes responsibility, even if its code shares a directory today.
Use several when a change needs both a new capability and a use of it.

## Public modules

The links point to the implementation today. The last column says where to put new work.
Some modules contain both a contract and uses of it. Recipe catalogs share one entry point,
`import { Foley, Futz, Gesture, Look, Material, Typography } from "corte-video/kit"`.

| Area | Modules | Boundary |
| --- | --- | --- |
| Composition | [Film](packages/core/src/film.ts), [Cut](packages/core/src/cut.ts), [Moment](packages/core/src/moment.ts), [Tempo](packages/core/src/tempo.ts) | Core owns occurrences, exact film time, beats and sampling. Music owns scoring, instruments and beat detection. |
| Views | [Video](packages/core/src/effect-ui/vocabulary.ts), [VideoUI](packages/core/src/effect-ui/video-ui.ts), [Replay](packages/core/src/effect-ui/replay.ts) | Core builds and captures views and replays messages. Studio records edits. |
| Drawing | [Scene](packages/core/src/scene.ts), [Space](packages/geometry/src/space.ts), [Space](packages/space/src/space.ts), [Deform](packages/core/src/deform.ts) | Core describes scenes and deformation fields. Space poses and renders 3D worlds, samples signed distances to closed meshes, reconstructs density from particles, adds scalar fields from shapes and grids and extracts isosurfaces on the GPU. Geometry computes shapes and fields. Materials builds reusable finishes. |
| Motion | [Animation](packages/core/src/animation.ts), [Easing](packages/core/src/easing.ts), [Camera](packages/motion/src/camera.ts), [Physics](packages/physics/src/physics.ts) | Core samples tracks, curves, seeded variation and lifetimes, and steps and samples any simulation at a fixed rate. Motion owns trajectories and framing. Particles owns emitter shapes and forces. Physics owns the solver and what it simulates: bodies, shapes, joints, contacts. |
| Geometry | [Path](packages/geometry/src/path.ts), [Points](packages/geometry/src/points.ts) | Core draws paths, finds their bounds and works with native regions. Geometry owns length, sampling, edits and point distribution. |
| Rigging | [Kinematics](packages/rigging/src/kinematics.ts), [Rig2D](packages/rigging/src/rig-2d.ts) | Rigging owns joint constraints, pose evaluation, holding a chain on a contact and skinning a drawing. Space says where a part's surface is. Kit times a press or a step. |
| Effects | [Pixels](packages/core/src/pixels.ts), [Filters](packages/core/src/filters.ts), [Transition](packages/effects/src/transition.ts) | Core runs shaders, decodes layer filters and schedules shot overlaps. Effects implements the filters and transitions. Kit combines them into a look. |
| Typography | [Text](packages/core/src/text.ts), [Captions](packages/core/src/captions.ts) | Core shapes and lays out text and times cues. Typography moves the resulting clusters, words or lines. Kit chooses a title treatment. |
| Audio | [Sound](packages/core/src/sound.ts), [Mix](packages/core/src/mix.ts) | Core schedules, routes and mixes samples. Audio synthesizes, filters and measures samples. Kit chooses a particular sound or chain. |
| Speech | [Speech](packages/speech/src/speech.ts), [ElevenLabs](packages/speech/src/eleven-labs.ts) | Core measures, retimes and places takes. Speech owns model preparation, transcription and provider adapters. |
| Media | [Assets](packages/core/src/assets/assets.ts), [Footage](packages/core/src/footage.ts), [GoogleFonts](packages/assets/src/google-fonts.ts) | Core binds resources and samples clips. Assets owns format and provider integrations. Vision derives data such as masks or tracks from media. |
| Rendering | [Movie](packages/core/src/render/movie.ts), [Rasterizer](packages/core/src/render/rasterizer.ts), [Skia](packages/skia/src/index.ts) | Core exports a film and defines the rasterizer contract. Skia implements it. Rendering never starts the CLI. |
| Kit | [Foley](packages/kit/src/foley.ts), [Futz](packages/kit/src/futz.ts), [Gesture](packages/kit/src/gesture.ts), [Look](packages/kit/src/look.ts), [Material](packages/kit/src/material.ts), [Typography](packages/kit/src/typography.ts) | A film can write each recipe with the same public modules. Gesture records secondary motion with Animation.simulate and times touches. |

## Inside Core

Start from the public module above, then follow the decision that needs to change.
For example, the [audio placements](packages/core/src/audio/placements.ts) determine
when a caption appears. The [text layout](packages/core/src/layout/text-lines.ts)
determines where its lines land. Inspection and drawing use the same layout.

| In [packages/core/src](packages/core/src) | What belongs here |
| --- | --- |
| [time](packages/core/src/time) | Frame rates, clocks, beat grids and conversion between moments and frames. |
| [film](packages/core/src/film) | Running a timeline, placing shots and nests, selecting clips and drawing a cut. |
| [effect-ui](packages/core/src/effect-ui) | Builders, providers and replay. The [renderer](packages/core/src/effect-ui/renderer.ts) runs components for export and preview. Both pass their trees to the [scene compiler](packages/core/src/effect-ui/compiler/scene.ts). |
| [effect-ui/compiler](packages/core/src/effect-ui/compiler) | [Pixels](packages/core/src/effect-ui/compiler/pixels.ts) collects drawing inputs. The [world binding](packages/core/src/effect-ui/world.ts) lets Video mount a spatial tree and ask its compiler for a pixel source and its inputs. |
| [scene](packages/core/src/scene) | Scene data and operations on paths, paint, instances and deformations. |
| [text](packages/core/src/text) | Font metrics, glyph shaping and measurement. |
| [layout](packages/core/src/layout) | Sizing, placement, text lines, camera framing, visibility and inspection of the placed nodes. |
| [assets](packages/core/src/assets) | Asset binding, font registration and mapping film time to video frames. |
| [space](packages/core/src/space) | Camera, pose, [sampled grids and compute columns](packages/core/src/space/columns.ts) and shader data shared with inspection, asset bindings, GPU errors and frame bindings. |
| [pixels](packages/core/src/pixels) | Pixel sources, filters, SkSL programs and the workers that draw individual sources. Space shares the template linker and numeric grid and list values through the private shader contract. |
| [audio](packages/core/src/audio) | Translating placements into a soundtrack, routing strips, mixing and aligning readings to film time. |
| [speech](packages/core/src/speech) | Casting a voice, placing its lines and comparing the transcript to the script. Providers live in [Speech](packages/speech). |
| [render](packages/core/src/render) | Rasterizing frames, reusing them, splitting a render across processes and encoding the result. |

Keep [internal](packages/core/src/internal) for shared helpers that can stand alone.
The boundary test checks that these files import no
Core domain, even for types. An `@corte/core/internal/…` import in another package
is a private workspace entry point. Its target in [package.json](packages/core/package.json)
lives with the domain that implements it.

### Following a film through Core

[Film](packages/core/src/film.ts) lists the public exports. To trace a shot,
start with the stage that owns the decision.

- [make](packages/core/src/film/make.ts) defines the film from its inputs.
  [record](packages/core/src/film/record.ts) registers shots and overlays on the
  current [timeline](packages/core/src/film/timeline.ts).
- [playback](packages/core/src/audio/playback.ts) starts and stops sounds, clips
  and lines. [routing](packages/core/src/audio/routing.ts) checks their levels,
  filters and paths through the mix.
- [layout](packages/core/src/film/layout.ts) runs the timeline and its nested cuts.
  [settle](packages/core/src/film/settle.ts) closes placements and checks the result.
  [timing](packages/core/src/film/timing.ts) defines the data that Cut, the mix and
  the renderer can read independently of the recorder.
- [prepare](packages/core/src/film/prepare.ts) assembles a prepared film for each cut.
  [resources](packages/core/src/film/resources.ts) handles file requests during replay
  and font requests while drawing.
- [transition-fit](packages/core/src/film/transition-fit.ts) checks transitions in
  film time and again on the frames they occupy.
  [picture](packages/core/src/film/picture.ts) combines shots, transitions and overlays.
  [still](packages/core/src/film/still.ts) selects a single shot. Both paths use
  [draw-nests](packages/core/src/film/draw-nests.ts) to place nested frames.
- [errors](packages/core/src/film/errors.ts) describes why layout or preparation
  failed. [warnings](packages/core/src/film/warnings.ts) uses the timing of each
  cut to locate problems on the frames of a film that can still play.

### Following a frame through layout

[Layout](packages/core/src/layout/layout.ts) caches a frame by its fonts and picture sizes.
Within the frame it reuses each node's measurement in the same room and at the same
position in the tree. [Diagnostics](packages/core/src/layout/diagnostics.ts) keeps errors
and findings with those measurements so only the placements that survive are reported.

- [Sizing](packages/core/src/layout/sizing.ts) resolves constraints and aspect ratios.
  [Measurement](packages/core/src/layout/measurement.ts) lets a group measure a
  child by its content before the parent knows how much space it can offer.
- [Groups](packages/core/src/layout/groups.ts) compute their
  [inner space](packages/core/src/layout/group-room.ts) and
  [set aside attachments](packages/core/src/layout/arrangement.ts) before placing
  children by [overlap](packages/core/src/layout/overlap.ts),
  [grid](packages/core/src/layout/grid.ts) or [row and column](packages/core/src/layout/flow.ts).
  Each placement carries its own line alignment so a label can appear in several groups.
- A row breaks into lines before [sharing space](packages/core/src/layout/line-shares.ts)
  among the children on each line. Rows, columns and grids use the same
  [distribution rules](packages/core/src/layout/distribution.ts) when content needs to shrink.
- [Text](packages/core/src/layout/text.ts) fits lines to the available space and records
  their baselines. [Leaves](packages/core/src/layout/leaves.ts) sizes shapes and media.
  [Paint](packages/core/src/layout/paint.ts) resolves styles against the placed boxes.
- [Anchors](packages/core/src/layout/anchors.ts) resolves references once the boxes
  are known. Drawing and inspection share the [laid tree](packages/core/src/layout/drawn.ts).

## How the packages fit together

Only the published package combines contributions to [Path](packages/corte/src/Path.ts),
[Space](packages/corte/src/Space.ts), [Speech](packages/corte/src/Speech.ts) and [Transition](packages/corte/src/Transition.ts).
Each direct import and the root namespace use the same entry point. Inside the workspace,
import each symbol from the package that implements it.

- **Assets** owns [file references](packages/assets/src/files.ts),
  [font descriptors, equality and errors](packages/assets/src/fonts.ts),
  [family constructors](packages/assets/src/google-family.ts) and the
  [default face, download and cache policy](packages/assets/src/provider.ts).
  Its [loader](packages/assets/src/loader.ts) reads font files and opens the remote
  provider only on demand. [Font preparation](packages/assets/src/font-files.ts)
  unwraps WOFF and WOFF2, selects a face from TTC and OTC collections and caches
  the resulting single-face files. Only a WOFF2 cache miss loads the WOFF2 codec.
  Core supplies [Skrifa name lookup](packages/core/src/text/metrics.ts),
  chooses fallback order, shapes and measures text.
  Assets also owns [image files, identity and errors](packages/assets/src/images.ts).
  The loader checks the file signature before loading either the raster size reader
  or the [SVG reader](packages/assets/src/svg.ts). The latter handles SVGZ, embedded
  pictures and font aliases and prepares a reusable Skia picture. Core binds names
  and supplies the film's font stack. Skia draws the prepared picture directly.
  The [SVG path parser](packages/shapes/src/svg-path.ts) in Shapes reads path data
  for geometry, independently of image import.
  Assets owns [sound and video files and their errors](packages/assets/src/media-files.ts).
  Its [media reader](packages/assets/src/media.ts) probes streams, reads audio samples
  and decodes textures. The [video decoder](packages/assets/src/video.ts) seeks and
  caches frames and opens the soundtrack on first use. Core supplies the exact frame
  rate and turns a film time into a frame index. Space interprets the decoded pixels
  as a texture or panorama. The CLI reads stream metadata directly from Assets.
  A video whose file is a Lottie JSON or a dotLottie archive goes to the
  [Lottie reader](packages/assets/src/lottie.ts) instead. It opens the archive, checks the file for
  what velato would leave out, and prepares it in the native addon, where Skia draws it at each
  frame's time ([lottie.rs](packages/skia/native/src/lottie.rs)).
  The [mesh loader](packages/assets/src/mesh-files.ts) selects the [OBJ](packages/assets/src/obj.ts)
  or [glTF and GLB](packages/assets/src/gltf.ts) reader by extension. It resolves companion files and
  fits the result to the requested size. The glTF reader loads Draco and Meshopt only when declared.
  [`Assets.model`](packages/assets/src/meshes.ts) declares an `Assets.ModelFile` for `h.mesh` and `h.scene`.
  [`Space.read`](packages/space/src/meshes.ts) returns the geometry and scene, wrapping read failures in `SpaceError`.
  Space poses and draws the resulting mesh. Import and posing share
  [normal generation, tangent checks and morph blending](packages/assets/src/mesh-geometry.ts).
  Run `bun run google-fonts` from the root or `packages/assets` to
  [generate](packages/assets/scripts/google-fonts.ts) the
  [typed families](packages/assets/src/google-fonts.ts) and
  [reference data](packages/assets/google-fonts.jsonl) together. Only the documentation
  build reads the reference data.
- **Audio** works on samples independently of a film. [Synth](packages/audio/src/synth.ts)
  renders seeded sounds. [Inserts](packages/audio/src/inserts.ts) translates control
  values for the [processors](packages/audio/src/dsp). [Analysis](packages/audio/src/analysis.ts)
  measures levels, spectra, waveforms and onsets. Core supplies the sample boundaries
  for each frame and converts onset times to film moments. The CLI uses the same onset
  detector and [loudness meter](packages/audio/src/loudness.ts) as the mix.
  [Native](packages/audio/src/native.ts) supplies optional convolution, mixing and PCM routines.
- **Shapes** is private to Core and Geometry. Both need the same
  [commands](packages/shapes/src/commands.ts), [SVG parser](packages/shapes/src/svg-path.ts)
  and [curve math](packages/shapes/src/curves.ts) for drawing and measurement.
  [Grid](packages/shapes/src/grid.ts) and [Solids](packages/shapes/src/solids.ts) keep
  vertex limits and subdivision defaults together. Shapes knows nothing about the
  scene, the renderer or the component tree.
- **Physics** owns Rapier, in the build that gives the same numbers on every machine, and what it
  [simulates](packages/physics/src/physics.ts): bodies, their shapes, the joints that hold them
  together and their stops, contacts and when a pile settles. Space owns
  [the rigid body tree](packages/space/src/rigid.ts) and its `h.joint` parts, infers collision
  shapes from its children, puts each joint's anchor in its body's simulated units and puts the
  recorded poses back in each parent's coordinates. Physics
  reads this contract without making Space depend on Rapier. It steps through Core's [fixed-rate simulation](packages/core/src/time/simulation.ts),
  which keeps every step for a frame to read, and reads turns back with Runtime's vector math as
  Space places them. Its engine is a service a Layer builds before film time starts.
- **Motion** owns the camera plan, its moves, their order and their timing curves.
  The [camera element](packages/core/src/effect-ui/elements.ts) asks for a framing
  at the current time. [Layout](packages/core/src/layout/framing.ts) resolves
  the targets and applies the transform once, including to attached drawings.
- **Rigging** owns OpenBone, the solvers and [binding a drawing to a
  skeleton](packages/rigging/src/internal/rig-2d-path.ts). A chain in 3D reaches a point or a
  contact that `Space.surfacePoint` places with the renderer's transforms, and comes back as
  placements turned by the [Runtime's turns](packages/runtime/src/vector.ts), the ones Space
  draws with, so a part on a link lands where the solver put it. The binding uses
  `Path.cubicContours` to turn a drawing into editable cubic curves, including the
  closing edges that bend with the joints. A drawing can have zero length. Measuring
  it as a `Path.Path` requires positive length.
- **Space** owns [the 3D vocabulary](packages/space/src/vocabulary.ts), including
  `Space.view`, `Space.tags`, slots and spatial helpers. A world carries its compiler
  into `h.space`. [World schemas](packages/space/src/world.ts) describe meshes in a scene,
  groups and copies, lights, skies, the fog and the light it scatters, and a shutter's
  sequence of worlds. The [renderer](packages/space/native/src/frame/scatter/mod.rs) marches
  that light through the fog from the lamps and shadow maps the surfaces are lit with. The
  [compiler](packages/space/src/compiler/world.ts) builds each sample and the
  [pixel source](packages/space/src/engine/source.ts) decodes it with the same schemas.
  [Video](packages/core/src/effect-ui/world.ts) pairs them by parameter type and forwards
  the resulting data unchanged.
  [Materials](packages/space/src/compiler/materials.ts) resolves surface overrides,
  [shaders](packages/space/src/shader.ts), [compute runs](packages/space/src/compute.ts),
  [simulations](packages/space/src/simulation.ts) with [spatial queries](packages/space/src/step-neighbors.ts)
  and [particle-grid transfers](packages/space/src/transfer.ts)
  (planned into each frame by [computes](packages/space/src/engine/computes.ts), and stepped
  once a process by the [renderer's simulations](packages/space/native/src/frame/simulate/mod.rs)) and
  [camera passes](packages/space/src/pass.ts),
  and [Resources](packages/space/src/compiler/resources.ts) shares files and drawings
  across samples. Space assigns [stable resource keys](packages/space/src/engine/resources.ts)
  to rebuilt meshes and textures. [Mesh composition](packages/space/src/meshes.ts) and
  [projection](packages/space/src/projection.ts) use the same [transforms](packages/space/src/engine/math.ts)
  as rendering. Combining a mesh and staging it for the GPU both follow its
  [surface runs](packages/space/src/engine/surfaces.ts). The [volume shader](packages/space/native/src/frame/scene/density.wgsl) integrates scalar density along the refracted ray in each occupied span.
  [Surface queries](packages/space/src/query/query.ts) read the same parts a view draws, place them
  by those transforms, poses and deformations, and index each mesh's triangles with three-mesh-bvh.
  The [renderer](packages/space/src/engine/renderer.ts) and
  [inspection](packages/space/src/engine/inspect.ts) share [model poses](packages/space/src/engine/pose.ts),
  [animation sampling](packages/space/src/engine/animation.ts), camera passes and
  [flat mirror bindings](packages/space/src/engine/mirror.ts).
  Each compiled world supplies its own inspection function for the first shutter sample.
  Core provides the prepared models and the decoded drawing inputs when inspecting a frame.
  The [GPU adapter](packages/space/src/engine/gpu.ts) opens the [Rust renderer](packages/space/native)
  through Runtime. The crate checks its [TypeScript bindings](packages/space/src/internal/generated/space-native.ts)
  in its tests. Video owns the clock, layout and mounting of video drawings. Core shares its
  [view helpers](packages/core/src/effect-ui/view.ts) and [shared 3D contracts](packages/core/src/space/engine.ts)
  through private entry points. Importing Video or Movie leaves the spatial engine unloaded.
- **Geometry** builds boxes, planes, solids of revolution, extrusions, tubes and
  sweeps. It owns polygon triangulation and supplies the mesh builders for
  `Space.view` and `Space.tags`. Core's [Space](packages/core/src/space.ts)
  defines the mesh, material and shape contracts shared with Geometry. Space resolves solid
  text with the film's fonts. Geometry also measures, samples, trims and warps paths and
  distributes points. Core's [Path](packages/core/src/path.ts) owns command constructors,
  schemas and operations on filled regions. Boolean operations and offsets retain
  the native curves between calls. Both `Points.inside` and `Points.scatter` use
  `Path.membership` to test a batch of points in one call. [Drawing](packages/core/src/effect-ui/elements.ts)
  uses the SVG data directly and [text](packages/core/src/text.ts) uses regions.
- **Effects** builds the six classic transitions with Core's
  [Transition](packages/core/src/transition.ts) factory. Its [native crate](packages/effects/native/src/lib.rs)
  implements the six built-in layer filters and calculates how far a chain can move pixels.
  Skia calls it for a whole chain. The addon calls it between custom passes in a mixed chain.
  Core keeps the [names, schemas and defaults](packages/core/src/pixels/filters.ts) so it can
  decode saved scenes without loading a creative package. Filters built with public pixel
  operations belong in Effects. Kit chooses the settings for a look such as [Look.grain](packages/kit/src/look.ts).
- **Core** contributes three contracts to [Speech](packages/core/src/speech/speech.ts). A
  [Voice](packages/core/src/speech/voice.ts) prepares [takes](packages/core/src/speech/take.ts) and places lines in film time. Its
  [pronunciations](packages/core/src/speech/pronunciation.ts), the film's lexicon and a line's
  words, decide what each line is given to say. A `Speech.Sound` is the audio that
  `Movie.listen` sends for transcription. Core measures and trims takes and
  reports the voice, lines and original cause when a cast fails. Speech owns
  [SpeechError](packages/speech/src/error.ts), [wav](packages/speech/src/wav.ts), local
  voices, ElevenLabs, the take cache, transcription and model installation. A direct
  ElevenLabs import can reuse the cache without loading the local model registry.
- **Runtime** runs [FFmpeg and ffprobe](packages/runtime/src/ffmpeg.ts) and drains
  their pipes. Assets chooses what to decode and Core chooses how to encode a movie.
  Assets and Space share [vector math](packages/runtime/src/vector.ts) and
  [sRGB conversion](packages/runtime/src/color.ts) for imported and authored geometry.
  [Span parsing](packages/runtime/src/span.ts) gives sound cues and film timelines
  the same duration syntax. Runtime opens the [native addon](packages/runtime/src/native.ts) once per process
  for Assets, Audio, Core, Skia, Space and the CLI. Runtime and the published package declare the
  optional platform binaries. Runtime also shares the [cache location](packages/runtime/src/cache.ts),
  [trace names](packages/runtime/src/measure.ts), [WAV codec](packages/runtime/src/wav.ts)
  and [resampler](packages/runtime/src/resample.ts). Speech and the CLI's
  [printed text reader](packages/cli/src/reading/reader.ts) share
  [model downloads and ONNX sessions](packages/runtime/src/model.ts). Each reports its
  own errors. Runtime has no film-facing namespace.

## Where to take new work

- **Particles.** `Animation.emit` gives the view live births. Space samples
  [launches and trajectories](packages/space/src/particles.ts) and projects each sprite's
  travel per camera. The [wheel spray](examples/6.3-astra/Spray.ts) chooses the emitters
  and paints the drops. [Point clouds](packages/space/src/engine/points.ts) draw the same
  samples, or any arrays, as one buffer a frame. Reusable looks belong in Kit.
- **Providers.** Add a new voice provider in Speech using `Speech.Voice.Implementation`.
  Keep integrations with their respective disciplines.

## What to verify

- Import a module directly when checking its dependencies. The root loads OpenBone
  and leaves the recipe catalogs to `corte-video/kit`. Direct Film and Assets imports
  leave the SVG reader, raster size reader, Google Fonts catalog and speech models unloaded. Even a root import should
  defer the optional speech runtimes and mesh file decoders until requested.
  Read an OBJ without loading glTF Transform and an uncompressed GLB without loading Draco or Meshopt.
- Prepare model outputs, media and simulations before drawing. For stateful motion, key
  prepared data by inputs, seed and timing. A revision invalidates affected data. A frame
  reads that data or replays from a known state so a seek never depends on the last frame drawn.
  `Animation.simulate` and `Physics.simulate` step again each time the timeline runs and keep
  every step, so nothing is cached between runs for an edit to leave stale.
- Check the [rig](examples/features/Rig2D.ts), [particles](examples/features/Particles.ts),
  [toppled crates](examples/features/Topple.ts), [wrecking ball on a chain](examples/features/Wrecker.ts),
  [headlights in fog](examples/features/Headlights.ts),
  [3D board with a filtered layer and projected text](examples/features/Board.ts) and
  [station jingle](examples/kit/Station.ts). Draw a later frame, the first, then the
  later one again. Compare the two later frames and listen to the mix after a revision.
- Run `bun run test tests/package-boundaries.test.ts tests/kit.test.ts` for public
  ownership, imports and dependency direction. Run `bun run build` and `bun run pack:check`
  when moving an entry point. Keep each namespace and its direct import on the same implementation.
