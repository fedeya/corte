---
title: From your own program
summary: Render, check and inspect a film from an Effect program or a test, with the same options as the command.
order: 4
---

What the `corte` command does, `Movie` does from a program: render a film inside a service, show a render's progress, or check a film in a test.

## Render a film

```ts
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { FetchHttpClient } from "effect/http"
import { Film, Movie, Skia, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.label.geometry({ align: "center" }).style({ fontSize: 96, fill: "#FFFFFF" }).children("Hola"),
})

const film = Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () => Film.shot(Title, Effect.void, { length: "2 seconds" }),
})

const program = Effect.gen(function* () {
  const prepared = yield* Film.prepare(film)
  yield* Movie.render(prepared, { output: "title.mp4" })
}).pipe(
  Effect.scoped,
  Effect.provide(Skia.layer),
  Effect.provide([BunServices.layer, FetchHttpClient.layer]),
)

BunRuntime.runMain(program)
```

`Film.prepare` loads a film's assets and lays out its timeline. `Movie.render` draws it with a `Rasterizer`, here `Skia.layer`, and runs FFmpeg through the platform's services. 3D and voices need nothing more. It takes the command's options (`shot` or `span`, `loudness`, `audio: false` for no sound, `encoder`, `crf`, `maxBitrate`, `concurrency`) and returns a report of the render, `Written`.

Your program describes each frame, and the drawing and encoding happen outside it: the film is cut into pieces a few seconds long, several are drawn and encoded at once, each by an FFmpeg of its own, and they're joined over the sound, mixed once.

## Render a film file in processes

```ts
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Movie, Skia } from "corte-video"

const services = Skia.layer.pipe(
  Layer.provideMerge(Layer.merge(BunServices.layer, FetchHttpClient.layer)),
)

const program = Effect.gen(function* () {
  const prepared = yield* Movie.open("./Title.ts", { input: { title: "Hola" } })
  return yield* Movie.render(prepared, {
    output: "title.mp4",
    incremental: true,
    processes: 4,
  })
}).pipe(Effect.scoped, Effect.provide(services))

BunRuntime.runMain(program)
```

`Movie.open` loads a local module whose default export is a `Film.entry`, and decodes `input` as `--input` does; `Film.nestOf` picks one of its nests. Each process can open the file again and build its own frames, so `processes` splits the drawing as well as the encoding, as in [Faster renders](/docs/rendering/faster-renders#more-threads-and-processes). Keep the file, its imports and its assets unchanged until the render ends. A film prepared in memory with `Film.prepare` keeps its code in your process, and the processes split only the encoding.

By default the processes share up to 16 cores, fewer for big frames or low memory, and `concurrency` sets the frames each draws at once. `incremental` uses the command's cache. A rasterizer of your own needs a `Rasterizer.Device` whose cache key identifies what it draws.

## Follow a render

```ts
import { Console, Effect, Stream } from "effect"
import { Film, Movie } from "corte-video"

export const render = <E>(prepared: Film.Prepared<E>) =>
  Movie.streamRender(prepared, { output: "trailer.mp4" }).pipe(
    Stream.runForEach((said) =>
      said._tag === "Drawn" && said.done % 100 === 0 ? Console.log(`${said.done} of ${said.count}`) : Effect.void,
    ),
  )
```

`Movie.streamRender` is the same render as a `Stream` of what it does. `SoundMixed` comes first. Then a `Drawn` for each frame, in no particular order, with how many are done, its average color and now and then a thumbnail; its `origin` is `"drawn"`, `"frame"` for pixels from the cache or `"segment"` for a reused stretch. `Written` comes last, and is what `Movie.render` returns.

## Pixels in, pixels out

`Movie.frames` gives a film's frames as pixels, in order, for a program that wants to look at them or send them elsewhere. `Movie.write` writes a movie from frames of pixels a program has, whatever drew them.

To draw one frame, ask the `Rasterizer` for a canvas and draw the scene at that frame:

```ts
import { Effect } from "effect"
import { Film, Rasterizer } from "corte-video"

export const png = Effect.fn(function* <E>(prepared: Film.Prepared<E>, frame: number) {
  const rasterizer = yield* Rasterizer.Rasterizer
  const canvas = yield* rasterizer.prepare(prepared.assets)
  return yield* canvas.png(yield* prepared.sceneAt(Film.FrameIndex.make(frame)))
})
```

The rest of the command is here too:

- `Movie.soundtrack` writes the mix alone as a WAV, as `corte render --output mix.wav` does.
- `Movie.join` joins parts rendered separately, without encoding them again, over a soundtrack. It's what `--processes` does.
- `Movie.listen` is `corte listen`.

## Check a film in a test

```ts
import { Effect } from "effect"
import { Film, Movie } from "corte-video"

export const checkIntro = Effect.fn(function* <E>(prepared: Film.Prepared<E>) {
  const report = yield* Movie.check(prepared, { shot: "Intro", safeArea: 0.05 })
  const title = report.errors.find((error) => error.code === "text_overflow")
  const frame = title === undefined ? undefined : yield* Movie.inspect(prepared, title.firstFrame)
  return { report, frame }
})
```

`Movie.check` runs [corte check](/docs/rendering/command-line#corte-check). A title might overflow for only a few frames, so check the whole shot, then inspect the first frame where it happened. `Movie.check(prepared)` checks the whole film, and a `span` counts from the start of the `shot`, or of the film.

A test can expect `report.errors` to be empty and look at `report.warnings` on its own. A frame that fails to build is one of the `errors`, and the check goes on; a selection or margin that makes no sense fails the Effect. Each finding gives its first and last frames, both included, in film frames. For footage in a nest, read `warning.local.firstFrame` against the nest's own film, `yield* Film.nestOf(prepared, warning.nest)`, since the outer film may play that clip more than once.

## Inspect a frame in a test

```ts
import { Effect } from "effect"
import { Film, Movie } from "corte-video"

export const checkTitle = Effect.fn(function* <E>(prepared: Film.Prepared<E>) {
  const frame = yield* Movie.inspect(prepared, Film.FrameIndex.make(30))
  const title = frame.layout.find((node) => node.id === "title" && node.texture === undefined)
  return {
    errors: frame.errors,
    fitsWidth: title?.text?.fits === true,
    cut: frame.findings.some((finding) => finding.node === title?.node && finding.kind === "cut"),
  }
})
```

`Movie.inspect` lays out one frame without drawing it. Give a label an id with `h.label.id("title")` to find it wherever it sits in the tree. A line can fit its width while `maxLines` cut the next one, and text on a path has no width to check. For a clipped drawing, `place` is where layout put it and `box` what it covers after its transforms and clips. `frame.views` holds the painted bounds of each view, strokes and shadows included. Boxes inside a texture are in the texture's coordinates.

A frame outside the film, or a scene that fails to build, fails the Effect. Layout errors come back with the frame and every node that could be laid out.

## Imports

Each root namespace has an entry point of its own: `import { Movie } from "corte-video"` and `import * as Movie from "corte-video/Movie"` give you the same module. Recipe catalogs come from the kit: `import { Foley, Futz, Look, Typography } from "corte-video/kit"`.
