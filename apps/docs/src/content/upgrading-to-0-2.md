---
title: Upgrading to 0.2
summary: What's new in corte 0.2.0, and how to move a film written for 0.1.2 to it.
order: 8
---

Start by updating your dependencies. If you built your film with `corte new`, follow the starter diff below. Then run `bun run check` and use the sections on films, time, drawing and sound to update the rest. Render a short clip to check the timing and mix, especially if your film has dialogue.

## What's new

- **Films in seconds.** A motion lasts as long at 24 frames a second as at 60. Windows are written in words, `{ start: hit, length: "0.4 seconds" }`, and `Easing` holds curves you can reuse for motion, transitions and the mix, `Easing.spring({ overshoot })` included. See [Animation](/docs/animation).
- **Transitions you can program.** `Transition.make` builds a transition from clips, masks, filtered layers or a shader, and fade, wipe, slide, iris, slice and zoom are built with it. See [Films](/docs/films).
- **3D components.** `Space.view` builds a world from solid text, shapes, models, lamps and slots, drawn with `h.space`. Glass, layered materials, softboxes, light in the fog, local reflections, levels of detail, copies placed on the GPU, solid booleans, lofts and walls, GPU compute and simulations are new. Bodies fall, collide and hang from joints with `Physics`. See [Pixels and 3D](/docs/pixels-and-3d).
- **Text as a value.** `Text.layout` lays text out as a label does and gives its lines and letters, with their outlines. Spans move, turn and blur on their own, and `Typography` in `corte-video/kit` animates titles by word, letter or line. See [Text and layout](/docs/text-and-layout).
- **Drawing.** Gradient and pattern strokes, path regions you combine, cut and offset, `Deform` for drawings and meshes alike, `h.camera` for pans and zooms over a drawing, `h.instances` for copies, and `Video.shutter` for motion blur in 2D. See [Drawing](/docs/drawing).
- **The mix.** Sidechain compression on any strip, `Mix.stop` to cut a group and its tails, and 4 ms fades wherever a cut would click. See [Audio and captions](/docs/audio-and-captions).
- **Rendering.** One native package per platform handles drawing and frame conversion. Skia draws on the GPU where it can (`--raster-device`). FFmpeg can use a hardware encoder for MP4 (`--encoder`), and `--crf` and `--max-bitrate` set the quality. See [Rendering](/docs/rendering).
- **Checks.** `corte docs` reads the installed API, `Movie.check` and `Movie.inspect` check a film in a test without drawing it, and `corte strip` crops round a view with `--focus` or a region with `--region`.

## Update the project

```sh
bun add --exact corte-video@0.2.0 effect@4.2.0 @effect/platform-bun@4.2.0
bunx corte install skill
bun run check
```

Use Bun 1.4.3 or later. Keep both Effect packages at 4.2.0. Effect UI changed its shared state API in 4.2.1, which breaks `Video.room` and drawings used as shader inputs at render time. `corte install skill` refreshes the project's instructions for coding agents.

## The starter

A project made with `corte new` in 0.1.2 changes in three places. Its spring becomes an easing over a window, and `Composition` becomes `Film`.

```diff
-import { Animation, Composition, Film, Video } from "corte-video"
+import { Animation, Easing, Film, Video } from "corte-video"

-    const { frame, fps } = h.reads.time
-    const slide = Animation.spring({ frame, fps, damping: 14 })
+    const slide = Animation.progress(h.reads.time, { length: "0.6 seconds" }, { easing: Easing.backOut })

-export default Composition.entry(
-  Film.composition({
+export default Film.entry(
+  Film.make({
```

The whole file after the change reads as follows.

```ts
import { Animation, Easing, Film, Video } from "corte-video"

const Roll = Video.view({
  name: "Roll",
  reads: { time: Video.Time },
  view: (h) => {
    // The ball rolls across in the shot's first 0.6 seconds, a little past its place and back.
    const slide = Animation.progress(h.reads.time, { length: "0.6 seconds" }, { easing: Easing.backOut })
    return h.group
      .overlap({ align: "center" })
      .style({ fill: "#20354D" })
      .children(
        h.rect.geometry({ width: 596, height: 8 }).style({ fill: "#688399" }),
        h.ellipse
          .geometry({ width: 144, height: 144 })
          .style({ fill: "#F5B85F", translate: { x: 210 * (2 * slide - 1), y: 0 } }),
      )
  },
})

export default Film.entry(
  Film.make({ video: { width: 1280, height: 720, fps: 30 }, timeline: () => Film.shot(Roll, { length: "3 seconds" }) }),
)
```

A project made with `corte new --template film` changes in the same ways, and in the ones below for assets, captions, transitions, kit imports and the mix. `corte new my-film --template film` writes the 0.2 version to compare against.

## Films

The `Composition` module is now part of `Film`, and `corte-video/Composition` is gone.

| 0.1.2 | 0.2.0 |
|---|---|
| `Film.composition({ … })` | `Film.make` |
| `Composition.entry(film)` | `Film.entry` |
| `Composition.provide(layers)` | `Film.provide` |
| `Composition.prepare(film)` | `Film.prepare` |
| `Composition.isComposition(value)` | `Film.isFilm` |
| `Composition.Composition<E, R, Props>` | `Film.Film<Props, E, R>`, props first |
| `prepared.scenes` | `prepared.shots`, each a `Cut.Shot` with its `key` |
| `film.video` in a program | `yield* Film.format(film, props)` |

The other names, `Prepared`, `PrepareError`, `FrameIndex` and the rest, keep their name under `Film`. Error tags read `corte/Film/…`.

A film no longer lists its files.

- Delete `assets` from `Film.make`. Pass an image, a video, a sound or a font straight to what uses it, such as `h.image.source`, `Sound.play` or a label's `font`, and the film loads it the first time a frame or the timeline needs it.
- The first face in `assets.fonts` was the default. Set it as `defaultFont`, and list faces for characters it lacks in `fallbackFonts`.
- Sources and filters in `assets.sources` work without being listed. A source that loaded something with `prepare` gives `load: Pixels.load(data, effect)` instead, and its `draw` gets the decoded data as its last argument.

Read a view's props from `h.props`.

```diff
-  view: (h, { title }) => h.label.children(title),
+  view: (h) => h.label.children(h.props.title),
```

A shot's `enter` is now a `transition`, made by the `Transition` module.

```diff
-  enter: { kind: "slide", over: "0.4 seconds" },
+  transition: Transition.slide("0.4 seconds"),
```

A length of time is written in words or as an Effect `Duration`. A bare number, which used to be read as milliseconds, is refused. Write `"250 millis"` or `Duration.millis(250)`. A length that should keep its frame count can say `"2 frames"`.

## Time in seconds

A view's moment, `Video.Now`, is `{ age, remaining, fps, at }`. `age` is the seconds since the shot or window began and `remaining` the seconds until it ends. `now.frame` and `now.durationInFrames` are gone.

| 0.1.2 | 0.2.0 |
|---|---|
| `now.frame / 30` at 30 frames a second | `now.age` |
| `now.frame` for a counter or grain | `Video.frame(now)` |
| holding a pose on twos | `Video.posterize(now, { frames: 2 })` |
| `Video.since(now, mark)` in frames | `Video.since(now, mark)` in seconds |
| `Animation.progress(frame, start, 12, "easeOut")` | `Animation.progress(now, { start, length: "0.4 seconds" }, { easing: Easing.easeOut })` |
| `Animation.spring({ frame, fps, damping })` | `Animation.progress(now, window, { easing: Easing.spring({ overshoot: 0.2 }) })` or `Easing.backOut` |
| `Moment.progress(now, drop, land)` | `Animation.progress(now, { start: drop, end: land })` |
| `"easeOut"` and the other easing strings | `Easing.easeOut` and the other curves |
| `Animation.typewriter(text, …)` | `Typography.Typewriter` from `corte-video/kit` |

A window is `{ start, end }`, `{ start, length }`, `{ end, length }` or `{ last: "2 seconds" }`, in `Animation.progress`, `Video.during`, `Video.at` and the new `Video.within`. `from`, `until` and `durationInFrames` are gone, and `Video.at` takes an `age` in seconds. A window that leaves its end out stays open while a transition fades its shot out. `Animation.progress` still takes plain numbers for anything that isn't time, `Animation.progress(level, { from: -60, to: 0 })`.

To move a number, say the time each frame count meant. Twelve frames at 30 a second are `"0.4 seconds"`, and `now.frame * 2` degrees are `now.age * 60`. A spring had no length of its own, so give its window the time it took to settle, and an overshoot for how far past it went. This view pops a title on a mark and fades a word in after it.

```ts
import { Animation, Easing, Moment, Video } from "corte-video"
import { Schema } from "effect"

export const Title = Video.view({
  name: "Title",
  props: Schema.Struct({ hit: Moment.Moment, said: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const { hit, said } = h.props
    const now = h.reads.time
    // Was a spring from the hit. It goes a fifth past its size and is at rest 0.8 seconds later.
    const pop = Animation.progress(now, { start: hit, length: "0.8 seconds" }, { easing: Easing.spring({ overshoot: 0.2 }) })
    // Was Animation.progress(Video.since(now, said), 0, 6, "easeOut") at 30 frames a second.
    const shown = Animation.progress(now, { start: said, length: "0.2 seconds" }, { easing: Easing.easeOut })
    return h.group
      .overlap({ align: "center" })
      .style({ fill: "#141222" })
      .children(
        h.label.style({ fontSize: 96, fill: "#FFFAED", transform: { scale: pop } }).children("HELLO"),
        h.label.geometry({ at: { x: "50%", y: "70%" }, anchor: "center" }).style({ fontSize: 40, fill: "#FFFAED", opacity: shown }).children("again"),
      )
  },
})
```

## Layout, text and captions

- A group or layer takes one layout. A chain such as `panel.row().column()` now picks one, or nests a group inside another.
- `Video.textWidth(…)` is gone. `Text.layout(text, { fonts: h.reads.fonts, fontSize, font })` returns a `Result` of the laid-out text, whose `width` is the same measure.
- A stroke's `color` is now its `paint`, `stroke: { paint: "#FFFAED", width: 4 }`, which also takes gradients and patterns.
- Captions take a view. Write `captions: { view: Captions.box({ … }) }` where 0.1.2 wrote `draw`. A caption view of your own takes `props: Captions.Cue` and reads `h.props.text` and `h.props.speaker`. `Captions.view(…)` and the readers of the active caption that came with it are gone.

## Pixels and shaders

Shaders are written in SkSL now, and the WGSL fragment pipeline is gone. A shader is a `Pixels.source` or a `Pixels.filter` with an `sksl` template that defines `half4 main(float2 p)` and returns premultiplied RGBA. `p` is in pixels, so divide by `canvasSize` where 0.1.2 used `uv`. Params are uniforms by their own name, `drip` where 0.1.2 wrote `params.drip`. A drawing a shader reads is an input made once with `Pixels.input.picture`, passed in `.with` beside the params, where 0.1.2 drew it in an `h.texture` child.

```ts
import { Pixels, Scene, Video } from "corte-video"
import { Schema } from "effect"

const picture = Pixels.input.picture("picture")
export const Melt = Pixels.source("Melt", {
  params: Schema.Struct({ t: Schema.Finite, drip: Schema.Finite, tint: Scene.Color }),
  sksl: Pixels.sksl`
  half4 main(float2 p) {
    float2 uv = p / canvasSize;
    float fall = drip * (0.5 + 0.5 * sin(uv.x * 40.0 + t)) * uv.y;
    half4 seen = ${picture.sample}(float2(uv.x, uv.y - fall));
    return half4(seen.rgb * half3(tint), seen.a);
  }`,
})

export const Melting = Video.view({
  name: "Melting",
  reads: { time: Video.Time },
  view: (h) =>
    h.pixels
      .source(Melt.with({ t: h.reads.time.age, drip: 0.2, tint: "#FFD0F0",
        picture: h.label.geometry({ align: "center" }).style({ fontSize: 200, fill: "#FFFFFF" }).children("MELT"),
      }))
      .geometry({ width: "fill", height: "fill" }),
})
```

A drawing with a size of its own is `Video.texture({ width, height }, drawing)`. Built-in filters are values, `Filters.Grain.with({ amount: 0.08 })` where 0.1.2 wrote `Scene.Filter.Grain({ amount: 0.08 })`, and the same goes for the others. A program that renders a film no longer provides a GPU layer for pixels, so drop it from what the program provides.

## 3D

A world is a component now. `Space.source(name, { meshes })` drawn with `h.pixels.source(World.with({ camera, light, things }))` becomes a `Space.view` whose tree holds the shapes, drawn with `h.space`. The camera goes in `h.world.camera(…)`, the light and atmosphere in `.environment(…)`, and each thing is a builder with its own position and material.

```ts
import { Space, Video } from "corte-video"

const pawn = Space.lathe({
  profile: [[0, 0], [0.34, 0], [0.3, 0.12], [0.12, 0.52], [0.2, 0.58], [0.12, 0.86], [0, 0.9]],
})

const Board = Space.view({
  name: "Board",
  reads: { time: Video.Time },
  view: (h) => {
    // Was h.reads.time.frame / 60 at 30 frames a second.
    const angle = h.reads.time.age / 2
    return h.world
      .camera({ position: [12 * Math.cos(angle), 10, 12 * Math.sin(angle)], projection: { kind: "orthographic", height: 9 } })
      .environment({ light: { direction: [-0.6, 1.4, 0.8], ambient: 0.1, shadow: { softness: 0.05 } } })
      .children(
        h.box.position([0, -0.1, 0]).scale([8, 0.2, 8]).material({ color: "#CBBFA9" }),
        h.mesh(pawn).position([0.5, 0, 2.5]).material({ color: "#FFFFFF" }),
      )
  },
})

export const Chess = Video.view({
  name: "Chess",
  view: (h) => h.space(Board(h, {})).geometry({ width: "fill", height: "fill" }),
})
```

- `Space.file(url, options)` is `Assets.model`, and `Space.image(url)` is `Assets.image` with a name, the same value `h.image` draws flat. Pass them to `h.mesh`, a material or a sky's `panorama`.
- A texture's `sampling` moves to where the material takes it, `.material({ texture: { source: tiles, sampling: "pixelated" } })`. A drawing on a surface is `Video.texture(size, drawing)` given to the material.
- `Space.text(…)` is `h.text.geometry({ font }).children(title)`, with the same faces 2D text uses.
- Motion blur goes on the picture, `h.space(World(h, {})).shutter({ samples: 8 })`, where 0.1.2 used `Space.shutter(…)`.
- Glass made with `opacity` now fades its reflections too. For a glass that had `opacity: 0.2`, start from `transmission: 0.8` and leave `opacity` out.
- A `color` on a part, mesh or named surface replaces its base color. Leave it out to keep the model's own, and use an instance's `tint` to color a copy.
- A model's bones are its nodes. Read `mesh.scene.nodes` and `mesh.scene.clips` where 0.1.2 read the skin's bones and clips.

## Sound and voices

The mix no longer lowers music and ambience under dialogue on its own. A film that relied on it pipes its timeline through `Futz.underDialogue()`, which restores the 0.1.2 mix, or puts a compressor on one strip, `Mix.insert("music", Mix.compress({ sidechain: "dialogue" }))`.

```ts
import { Effect } from "effect"
import { Film, Speech, Video } from "corte-video"
import { Futz } from "corte-video/kit"

class Narrator extends Speech.Voice<Narrator>()("film/Narrator", { speaker: "Narrator" }) {}

const Card = Video.view({
  name: "Card",
  view: (h) => h.label.geometry({ align: "center" }).style({ fontSize: 72, fill: "#FFFFFF" }).children("Spot"),
})

const timeline = () => Film.shot(Card, Effect.asVoid(Narrator.say("This is Spot.")))

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () => timeline().pipe(Futz.underDialogue()),
}).pipe(Film.provide(Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george" }))), Film.entry)
```

- `Foley`, `Futz`, `Look` and `Typography` are imported only from `corte-video/kit`, `import { Foley } from "corte-video/kit"`. The calls are the same.
- A sound file is passed straight to `Sound.play` or `Sound.loop`, without `assets.sounds`.
- `Sound.play` and `Footage.play` take the same `{ from, to, rate }` or `{ from, length, rate }`. Write `from` where 0.1.2 wrote `trimStart`, in words or as a `Duration`.
- `Mix.listen("mix")` is `Mix.listen("master")`, and a group can be listened to directly.
- A voice says its lines without a synthesizer service. `Speech.layer()` is gone with that service and with the separate silence trimmer, so drop `Speech.layer()` from what a program provides. Silence is trimmed off every take, ElevenLabs and cached ones included, which can make a line shorter. A voice of your own keeps recorded takes whole with `trim: false` beside its `speak`.
- A sound cut by a trim, a stop, a loop or the film's edges fades over 4 ms instead of clicking. A fade-out's easing now runs from the start of the fade toward silence, as keyframes do.

## The command line

- `--scene` is `--shot` on every command, `corte frame Film.ts --shot Hook --at 1s`.
- `corte find --region` is written as width x height + x + y, `--region 470x1040+0+0`, where 0.1.2 wrote left, top, right and bottom, `0,0,470,1040`. `corte frame` and `corte strip` take regions the same way.
- In `corte timeline --json`, `scenes` is `shots`, each with a `key` and an exclusive `endFrame`. Dialogue `silences` are `dialogueGaps`, and their `under` is `sources`.
- In `corte listen --json`, a line's `voice`, `under` and `margin` moved under `line.dialogue`. Check `line.balance._tag` before reading a margin.

A program that renders with `Movie` uses `Movie.render`, or `Movie.streamRender` to follow its progress. `Movie.sink(…)` and the encoder service are gone, so drop the encoder's layer from what the program provides. `Movie.render` reports its encoder times in milliseconds.

## Where next

- [Getting started](/docs/getting-started) for a new project on 0.2.
- [Films](/docs/films) for shots, transitions and the beat in film time.
- [Animation](/docs/animation) for windows, easing and overshoot.
- The [API reference](/api/film), or `corte docs Film` in a project, for every export.
