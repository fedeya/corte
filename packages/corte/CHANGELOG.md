# corte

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

| In 0.1.2 | In 0.2.0 |
| --- | --- |
| `Film.composition` and `Composition.entry` | `Film.make` and `Film.entry` |
| `now.frame / fps` | `now.age` in seconds |
| `--scene` | `--shot` |
| Music automatically dips under dialogue | Use `Futz.underDialogue()` from `corte-video/kit` to keep that behavior |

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
