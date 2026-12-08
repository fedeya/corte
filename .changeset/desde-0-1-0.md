---
"corte-video": patch
---

Everything else since 0.1.0:

- **Breaking:** every frame is drawn by Skia. resvg is gone as a second rasterizer, and with it the `Resvg` module, `Rasterizer.Backend`, `OutOfReachError` and `--backend`; `BackendNotInstalledError` and `BackendLoadError` are now `SkiaNotInstalledError` and `SkiaLoadError`. SVG files are read by the usvg inside Skia's addon, so `@resvg/resvg-js` is no longer a dependency.
- **Breaking:** a Space world's sky says its `kind`: a drawn sky is `{ kind: "gradient", zenith, … }`, and `{ kind: "panorama", panorama, … }` lights the world with an HDR panorama of its surroundings.
- `corte new` starts a project: dependencies, a film to begin from, and the corte skill for the coding agent.
- Voices act: a voice can declare its lines are acted with an `intensity`, and the type checker casts it only with an engine that acts it. `Speech.model("chatterbox")` acts a line from flat to a shout, in 19 languages, in a voice copied from a recording. `ElevenLabs.voice` casts an ElevenLabs voice in one line, and `Speech.cached` keeps an engine of your own's takes on disk, so a cloud voice bills each line once.
- `corte rhythm` reads a film's pacing, its cuts against its beats, from the film itself.
- `Scene.Filter.Displace` and `Scene.Filter.Holes` waver and wear a layer with noise, and `Look` names chains of filters (`Look.chalk()`, `Look.boil(…)`, `Look.sepia()`, …) for a layer's `filters`, which also takes a filter or a hole (`false`, `null`, `undefined`) in place.
- Space reads the glTF files exporters write (Draco and meshopt meshes, sparse accessors, textures beside the file), fills extruded faces and tube caps whole, and CSS colors, SVG paths and spoken numbers are read with maintained libraries.
- The corte skill and its film template are up to date with the library.
- corte's npm page shows the repository's README, with what corte needs (Bun and FFmpeg), its modules and commands, and the voices' licenses.
