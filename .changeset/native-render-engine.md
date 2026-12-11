---
"corte-video": patch
---

Renders are faster: `Movie.render` and `corte render` describe each frame in TypeScript and draw, convert and encode it in the native module, several pieces of the film at once, each with an FFmpeg of its own, joined over the sound. A film of flat graphics renders up to twice as fast, and one with layers and effects up to 1.4 times; a film whose time goes to its sources, 3D or footage gains less.

`Movie.streamRender` is the same render as a stream of what it does (`SoundMixed`, `Drawn`, `Written`), for a progress view. `Rasterizer.make` makes a rasterizer of your own from what draws a frame to pixels.

Breaking: `Movie.sink` and `Movie.Encoder` are removed, with `SinkOptions`, `MixOptions`, `EncoderTimings` and the errors `UnexpectedFrameError` and `WrongTransparencyError`. Use `Movie.render`, or `Movie.streamRender` to watch a render, and drop `Movie.Encoder.layer` from what you provide. `Movie.write` stays for frames no film drew, needs no `Encoder`, and returns nothing. `Movie.render` returns `{ output, concurrency, wallMs, sceneMs, rasterMs, encoder: { cpuMs, wallMs } }`, where `encoder` was in seconds, and `Movie.Frame` loses `transparent`. A canvas now records too (`Canvas.record`): build a `Rasterizer` of your own with `Rasterizer.make((assets) => Effect.succeed({ rgba, png }))`.
