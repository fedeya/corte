# Where a feature belongs

In the [button shot](examples/features/Rig2D.ts), raise the button above the worker's
reach. The solver finds the nearest pose, the drawing still bends at the elbow and the film
chooses how the worker reacts. Those decisions belong in different places.

| Who owns the decision | What to put there | What it can depend on |
| --- | --- | --- |
| Core | What a shot means, what the renderer can draw or play, and how to prepare and sample it | Engine code, platform and format adapters |
| A discipline | A reusable technique, such as solving a chain of joints for a target | Public Core modules and explicit, acyclic dependencies on other disciplines |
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
Some modules contain both a contract and uses of it.

| Area | Modules | Boundary |
| --- | --- | --- |
| Composition | [Film](packages/core/src/film.ts), [Cut](packages/core/src/cut.ts), [Moment](packages/core/src/moment.ts), [Tempo](packages/core/src/tempo.ts) | Core owns occurrences, exact film time, beats and sampling. Music owns scoring, instruments and beat detection. |
| Views | [Video](packages/core/src/effect-ui/vocabulary.ts), [VideoUI](packages/core/src/effect-ui/video-ui.ts), [Replay](packages/core/src/effect-ui/replay.ts) | Core builds and captures views and replays messages. Studio records edits. |
| Drawing | [Scene](packages/core/src/scene.ts), [Space](packages/core/src/space.ts), [Deform](packages/core/src/deform.ts) | Core draws and deforms geometry and evaluates materials. Geometry computes shapes and fields. Materials builds reusable finishes. |
| Motion | [Animation](packages/core/src/animation.ts), [Easing](packages/core/src/easing.ts), [Camera](packages/core/src/camera.ts) | Core samples tracks, curves, seeded variation and lifetimes. Motion owns trajectories and framing. Particles owns emitter shapes and forces. Physics owns simulations. |
| Geometry | [Path](packages/core/src/path.ts), [Points](packages/core/src/points.ts) | Core needs drawable paths, contour data and native region operations. Geometry owns sampling, measurement, edits and point distribution. |
| Rigging | [Kinematics](packages/core/src/kinematics.ts), [Rig2D](packages/core/src/rig-2d.ts) | Rigging owns joint constraints, pose evaluation and skinning a drawing. Kit can use them for a gesture. |
| Effects | [Pixels](packages/core/src/pixels.ts), [Filters](packages/core/src/filters.ts), [Transition](packages/core/src/transition.ts) | Core runs shaders, native filters and shot overlaps. Effects builds reusable image operations and transitions. Kit combines them into a look. |
| Typography | [Text](packages/core/src/text.ts), [Captions](packages/core/src/captions.ts) | Core shapes and lays out text and times cues. Typography moves the resulting clusters, words or lines. Kit chooses a title treatment. |
| Audio | [Sound](packages/core/src/sound.ts), [Mix](packages/core/src/mix.ts) | Core schedules, routes and mixes samples. Audio builds synthesis and processing tools. Kit chooses a particular sound or chain. |
| Speech | [Speech](packages/core/src/speech/speech.ts), [ElevenLabs](packages/core/src/eleven-labs.ts) | Core places lines and consumes takes. Speech owns model preparation, transcription and provider adapters. |
| Media | [Assets](packages/core/src/render/assets.ts), [Footage](packages/core/src/footage.ts), [GoogleFonts](packages/core/src/google-fonts.ts) | Core binds resources and samples clips. Assets owns format and provider integrations. Vision derives data such as masks or tracks from media. |
| Rendering | [Movie](packages/core/src/render/movie.ts), [Rasterizer](packages/core/src/render/rasterizer.ts), [Skia](packages/skia/src/index.ts) | Core exports a film and defines the rasterizer contract. Skia implements it. Rendering never starts the CLI. |
| Kit | [Foley](packages/kit/src/foley.ts), [Futz](packages/kit/src/futz.ts), [Look](packages/kit/src/look.ts) | A film can write each recipe with the same public modules. |

## What can move together

- **Rigging first.** Only `Rig2D` needs OpenBone. Keep it with `Kinematics`, which only
  needs Effect. The [binding code](packages/core/src/internal/rig-2d-path.ts) reads SVG through a
  private parser and converts arcs to cubics. `Path.commands` preserves arcs. A shared
  conversion to cubic contours would also serve morphing and export. Preserve separate
  contours, closing edges and the distinction between drawable segments and paths long
  enough to measure. Test the sleeve and stitching in the button shot at both heights.
- **Geometry.** [The drawing vocabulary](packages/core/src/effect-ui/elements.ts) and text use
  `Path` directly. Moving the whole module would make Core depend on Geometry.
  `Points.inside` and `Points.scatter` both use a private [batch test for points in a
  region](packages/core/src/internal/path-region.ts). Make that operation available to films for
  hit testing and distribution before moving those algorithms. Keep one native call per batch.
- **Particles.** In the [trail](examples/features/Particles.ts), `Animation.emit` tells
  the view which births are still alive. It knows nothing about space. A particle library
  can combine those lifetimes with `Points.along` and a force to place each spark. Kit can
  choose the colors and glow. The film picks the path and when the trail starts.
- **Effects.** The six classic transitions use `Transition.make`. Keep the factory with
  shot composition and assemble the public namespace at the package boundary if the
  implementations move. The six [native filters](packages/core/src/internal/filters.ts) also
  participate in asset preparation and layer rendering. Moving only their names would
  leave that dependency in place.
- **Providers.** ElevenLabs already uses public speech operations. Google Fonts relies
  on the [family adapter](packages/core/src/internal/google-family.ts) to construct font inputs.
  Keep integrations with their respective disciplines. Extract the local speech models
  together with their registry once the provider contract covers selection and preparation.

## What to verify

- Import a module directly when checking its dependencies. The root namespace aggregates
  all modules, including Kit and OpenBone. `corte-video/Film` needs the speech error for an
  invalid take. It can load without the local model registry. Even a root import should
  defer the optional speech runtimes and mesh file decoders until requested.
- Prepare model outputs, media and simulations before drawing. For stateful motion, key
  prepared data by inputs, seed and timing. A revision invalidates affected data. A frame
  reads that data or replays from a known state so a seek never depends on the last frame drawn.
- Check the [rig](examples/features/Rig2D.ts), [particles](examples/features/Particles.ts),
  [3D board with a filtered layer and projected text](examples/features/Board.ts) and
  [station jingle](examples/kit/Station.ts). Draw a later frame, the first, then the
  later one again. Compare the two later frames and listen to the mix after a revision.
- Run `bun run test tests/package-boundaries.test.ts tests/kit.test.ts` for public
  ownership, imports and dependency direction. Run `bun run build` and `bun run pack:check`
  when moving an entry point. Keep each namespace and its direct import on the same implementation.
