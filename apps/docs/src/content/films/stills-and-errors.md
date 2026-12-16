---
title: Stills, inspection and errors
summary: Look inside a laid-out film, draw one shot or frames that no film made, and handle a film that fails to lay out.
order: 8
---

When a film doesn't look or time the way you meant, inspect it: list its edit, print a frame's scene, or draw one shot alone. This guide also covers frames drawn without a film, and the errors a film can fail with.

## Inspecting a film

```sh
corte timeline Trailer.ts
corte inspect Trailer.ts --at 120 --json
```

`timeline` lists every shot, sound and line with its frames and seconds. It warns of likely mistakes, such as a line that runs past the end of the film. `inspect` prints the scene IR of one frame.

## One shot alone

`Film.still(prepared, View, { at })` draws one shot alone from your own program, as the film draws it, without its transitions or captions:

```ts
import { Effect, Schema } from "effect"
import { Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  props: Schema.Struct({ text: Schema.String }),
  view: (h) => h.label.children(h.props.text),
})

const film = Film.make({
  video: { width: 320, height: 80, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      yield* Film.shot(Title, Effect.as(Effect.sleep("1 second"), { text: "Day" }))
      yield* Film.shot(Title, Effect.as(Effect.sleep("1 second"), { text: "Night" }), { key: "night" })
    }),
})

// The night shot half a second in.
export const check = Effect.gen(function* () {
  const prepared = yield* Film.prepare(film)
  return yield* Film.still(prepared, Title, { key: "night", at: "0.5 seconds" })
})
```

`at` counts from the shot's start, as `corte frame Film.ts --shot night --at 0.5s` does. `key` picks the shot, by default the one keyed with the view's name. A shot in a nest is drawn from the nest that `Film.nestOf` opens.

## Frames outside a film

`corte frame`, `check` and `render` take a film, what `Film.make` makes. A picture computed from the frame number is a view that reads `Video.Time`, in a film of one shot, and every command reads it.

Frames that don't come from a view need no film: scene IR you build yourself, or that another program wrote as JSON (see [The scene IR](/docs/drawing/scene-ir)). Your program draws them with the `Rasterizer` and writes them with `Movie.write`. The `corte` commands don't read them.

```ts
import { Effect, Stream } from "effect"
import { Assets, Movie, Rasterizer, Scene } from "corte-video"

const video = { width: 1080, height: 1080, fps: 30, durationInFrames: 90 }

// A frame of the scene IR, built by hand: a ground whose hue turns with the frame.
const hue = (frame: number) =>
  Scene.Frame({
    width: video.width,
    height: video.height,
    root: Scene.Group({ fill: `hsl(${frame * 4} 60% 20%)`, children: [] }),
  })

// Run it with `Skia.layer`, which draws, an HTTP client and your platform's services.
export const write = Effect.gen(function* () {
  const rasterizer = yield* Rasterizer.Rasterizer
  const canvas = yield* rasterizer.prepare(yield* Assets.load({}, video))
  yield* Movie.write({
    video,
    output: "out/hues.mp4",
    frames: Stream.range(0, video.durationInFrames - 1).pipe(
      // `Scene.decode` checks a frame that no view drew, as corte checks every frame of a film.
      Stream.mapEffect((frame) => Effect.flatMap(Scene.decode(hue(frame)), (scene) => canvas.rgba(scene))),
    ),
  })
}).pipe(Effect.scoped)
```

To draw a single view outside a film, `VideoUI.prerender` gives a `Scene.Frame`, and `VideoUI.mount` keeps one mounted for a live preview. `Replay.prepare` replays the messages a live preview sent a component, to rebuild its Model at any frame. The API reference covers each.

## Errors

A film that can't be laid out fails with a `LayoutError`. Its `reason` says why, such as `DuplicateShotError`, `ShotOverrunError` or `TransitionTooLongError`. Match one with `Effect.catchReason`:

```ts
import { Console, Effect } from "effect"
import { Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  view: (h) => h.label.geometry({ align: "center" }).style({ fontSize: 72, fill: "#FFFFFF" }).children("Title"),
})

const film = Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () => Effect.andThen(Film.shot(Title, Effect.sleep("1 second")), Film.shot(Title, Effect.sleep("1 second"))),
})

export const program = Film.prepare(film).pipe(
  Effect.catchReason("LayoutError", "DuplicateShotError", ({ key }) => Console.error(`Two shots have the key "${key}"`)),
)
```

Whatever your timeline or a frame fails with stays in the film's error type. A view that throws fails with a `SceneTreeError` that names the view.
