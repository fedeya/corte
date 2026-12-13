---
title: Films
summary: Views, the moment, the timeline, shots, transitions, overlays, the beat, nests and typed errors.
order: 2
---

A film has two halves. **Views** draw a picture for a given moment. The **timeline** decides which view is on screen when, and what plays under it. The timeline is an Effect program that runs in film time: `yield*` means "then", and `Effect.sleep` waits in the film, not in real time.

## Views

`Video.view` defines a view with a name and a function that returns what to draw. Its declared props are on `h.props`.

```ts
import { Schema } from "effect"
import { Animation, Video } from "corte-video"

export const LowerThird = Video.view({
  name: "LowerThird",
  props: Schema.Struct({ name: Schema.String }),
  reads: { time: Video.Time },
  view: (h) => {
    const { name } = h.props
    return h.group
      .overlap({ padding: 96, align: { x: "start", y: "end" } })
      .children(
        h.label
          .style({ fontSize: 56, fill: "#FFFAED", opacity: Animation.progress(h.reads.time, { length: "0.4 seconds" }) })
          .children(name),
      )
  },
})
```

A view doesn't get its moment, the fonts or the frame's size as props. It reads them from shared state with `reads`:

| Key | Holds |
|---|---|
| `Video.Time` | The moment: the shot's `age` and what `remaining` of it, in seconds, its `fps`, and `at`, the same instant in the whole film |
| `Video.Fonts` | The film’s default and fallback faces. Pass a face to `Text.layout` to measure it directly. |
| `Video.Size` | The width and height the view is drawn at |
| `Cut.Cut` | The whole film, laid out: every shot and where it starts |

### View functions

To split a view up, write plain functions that take `h` and return an element. Name them in CapitalCase like views. `Video.H` is the type of `h`:

```ts
import { Video } from "corte-video"

const Card = (h: Video.H, title: string) =>
  h.group
    .geometry({ width: 400, height: 200 })
    .overlap({ padding: 24 })
    .style({ fill: "#FFFAED", radius: 12 })
    .children(h.label.style({ fontSize: 32, fill: "#141222" }).children(title))

export const Board = Video.view({
  name: "Board",
  view: (h) =>
    h.group
      .row({ gap: 40 })
      .geometry({ align: "center" })
      .children(Card(h, "Brief"), Card(h, "Due Friday").style({ opacity: 0.8 })),
})
```

Leave the return type off. If you annotate it as `Video.Content`, callers can no longer chain methods like `.style()` on the result.

TypeScript checks the tags of builders you pass directly, including those returned by a view function. A label takes text and spans, a span takes text, and a mask belongs in a group, layer or camera. Preview and export check the actual nodes returned by components and slots.

Effect UI's `.forward()` keeps the inner builder available for more styling. If the wrapper changes what the parent sees, finish the builder with `View.build` before placing it.

```ts
import { Video } from "corte-video"
import { View } from "effect/ui"

const Title = (h: Video.H) => {
  const word = h.span.forward((span) => h.label.children("Puerto ", span))
  return h.group(View.build(word.children("Sur"), []))
}
```

### Slots

Use a view function to share drawing code, a `Video.view` to give a reusable drawing its own props or reads, and named slots when the view owns the layout and the caller supplies parts of the picture. Both `Video.view` and `Video.component` take the same Effect UI slots.

```ts
import { Video } from "corte-video"
import { View } from "effect/ui"

const Panel = Video.view({
  name: "Panel",
  slots: ["title", "body"],
  view: (h) =>
    h.group
      .column({ padding: 24, gap: 12 })
      .geometry({ width: 400 })
      .children(h.label.style({ fontSize: 32 }).children(h.slots.title), h.slots.body),
})

export const Board = Video.view({
  name: "Board",
  reads: { time: Video.Time },
  view: (h) =>
    Panel(h, {
      slots: {
        title: "Progress",
        body: View.toNode(h.rect.geometry({ width: Math.min(h.reads.time.age * 120, 352), height: 8 })),
      },
    }),
})
```

The caller builds slot content with its own `h`. A component passed in a slot reads the caller's time and size. The receiving view controls where the slot is laid out. Place each slot at most once per render. An omitted slot draws nothing, and content for a slot the receiver leaves unplaced does not mount. To preview or prerender the panel with `VideoUI`, draw its caller, `Board` in this example.

Slots take builders, child components, and arrays of content. If TypeScript reports excessive type instantiation for a builder in a slot, `View.toNode(builder)` supplies its finished node with the same drawing and requirements. A slot placed directly in a group takes drawings. To use a plain string, place the outlet inside a label, as with `title` above.

## The moment

`h.reads.time` is a `Video.Now`. Its `age` is seconds since the shot began and its `remaining` seconds until it ends, so a view doesn't need to know where its shot falls in the film. A view computes with seconds and writes a length of time in words, `"0.4 seconds"`, so a motion lasts as long at any frame rate. For a flash that keeps its frame count, write `"1 frame"`.

Its `at` is a `Moment`: a point in the whole film, counted in flicks (1/705,600,000 of a second). Every common frame rate and sample rate divides a second of flicks evenly, so a picture and a sound placed at the same moment land on the same frame. The `Moment` module reads it: `Moment.toSeconds(now.at)`, `Moment.toFrame(now.at, now.fps)`, and `Moment.add(mark, "0.5 seconds")` for the moment half a second later. How far a motion between two moments has gone is `Animation.progress(now, { start, end })` (see [Animation](/docs/animation)).

A `Moment` isn't a number, so you can't pass one where frames or milliseconds go by mistake. Make one with `Moment.make("1.6 seconds")` or `Moment.fromFrame(48, fps)`.

## The timeline

`Film.shot(view, program)` puts a view on screen while `program` runs. What the program returns becomes the view's props. In the example below, the ball's view gets the two moments it needs, when the ball drops and when it lands, and a thud plays exactly when it lands:

```ts
import { Effect, Schema } from "effect"
import { Animation, Easing, Film, Moment, Sound, Video } from "corte-video"

const thud = Sound.synth("thud", {
  length: "0.4 seconds",
  points: { hit: "15 millis" },
  render: (age, noise) => (age < 0.015 ? 0 : noise() * Math.exp(-(age - 0.015) * 12)),
})

const Ball = Video.view({
  name: "Ball",
  props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const { drop, land } = h.props
    const fall = Animation.progress(h.reads.time, { start: drop, end: land }, { easing: Easing.easeIn })
    return h.group
      .style({ fill: "#101018" })
      .children(
        h.ellipse
          .geometry({ at: { x: "50%", y: 80 + 460 * fall }, anchor: "center", width: 120, height: 120 })
          .style({ fill: "#E8543A" }),
      )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Film.shot(
        Ball,
        Effect.gen(function* () {
          yield* Effect.sleep("0.4 seconds")
          const drop = yield* Film.now
          yield* Effect.sleep("0.7 seconds")
          const land = yield* Film.now
          yield* Sound.play(thud, { sync: "hit" }) // the thud's hit point lands now
          yield* Effect.sleep("1 second")
          return { drop, land }
        }),
      ),
  }),
)
```

Nothing here counts frames. If you change the sleep before the landing, the ball's motion and the thud both move with it. That's the point of returning moments as props: the picture and the sound share one source of truth.

A few rules:

- **A film lasts until its last shot ends.** `video` takes only the size and the frame rate.
- **Frame rates** are whole numbers, or NTSC rates written as a division: `30000 / 1001` for 29.97. corte keeps those exact.
- **The timeline runs more than once** while corte lays the film out (for example, to measure how long each voice line takes). Don't do real work in it, such as fetching data. Load that in a Layer and read it as a service (see Services, below).
- **Film time never waits on the real world.** A timeline that waits on a file or a network call fails with a `LayoutError`.

### How long a shot lasts

When a view takes no props and nothing happens during its shot, give it just a `length`. When a shot has a program, it lasts as long as the program unless `length` says otherwise:

```ts
import { Effect } from "effect"
import { Film, Tempo, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 72, fill: "#FFFFFF" })
      .children("Title"),
})
const Credits = Video.view({
  name: "Credits",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 72, fill: "#FFFFFF" })
      .children("Fin"),
})

export const timeline = Effect.gen(function* () {
  yield* Film.shot(Title, { length: "3 seconds" }) // exactly 3 seconds
  yield* Film.shot(Title, { key: "again", length: yield* Tempo.bars(2) }) // two bars at the current tempo
  yield* Film.shot(Credits, Effect.sleep("2 seconds"), { length: { atLeast: "4 seconds" } }) // 4 seconds, or longer if the program runs longer
})
```

For a one-frame insert, write `Film.shot(Title, { length: "1 frame" })`. The frame containing the cut counts as the first. At 10 fps, an insert starting at 190 ms ends at 200 ms. That leaves its program 10 ms. The same rule applies to a video's or nest's `length`. A source trim (`from` or `to`) and a sound's length stay in time.

`Transition.fade("5 frames")` blends the two frames before the cut and three starting with the cut. A caption can stay up for `linger: "2 frames"`. To inspect the second frame of a shot use `Film.still(prepared, Title, { at: "1 frame" })`.

`Film.make` uses the film's rate. If you run the timeline alone, use `Film.layout(timeline, { fps: 24 })` when it counts frames. Changing that rate requires a fresh layout so sounds and later cuts follow the edit.

A program that runs past a fixed `length` fails the layout with a `ShotOverrunError` that says by how much, so a later cut never moves without you noticing.

At the end of a shot, its Scope closes: a loop or an overlay started in it stops at the cut. A sound played once keeps playing to its end. Cleanup that waits in film time can delay the cut.

Two shots of the same view need different `key`s. A key is unique in the film: it names the shot in `corte timeline`, in `--shot` and in errors.

### Transitions

A shot transitions in over the end of the previous one with `transition: Transition.fade(...)`, `Transition.wipe(...)`, `Transition.slide(...)`, `Transition.iris(...)`, `Transition.slice(...)`, `Transition.zoom(...)`, or a custom transition made with `Transition.make`. The transition is centered on the cut, so neither shot gets shorter.

```ts
import { Effect } from "effect"
import { Film, Transition, Video } from "corte-video"

const Day = Video.view({
  name: "Day",
  view: (h) => h.group.style({ fill: "#FFD048" }),
})
const Night = Video.view({
  name: "Night",
  view: (h) => h.group.style({ fill: "#141222" }),
})

export const timeline = Effect.gen(function* () {
  yield* Film.shot(Day, Effect.sleep("2 seconds"))
  yield* Film.shot(Night, Effect.sleep("2 seconds"), {
    transition: Transition.iris("0.6 seconds", { at: { x: "30%", y: "60%" } }),
  })
})
```

| Transition | What it does | Props |
|---|---|---|
| `Transition.fade(over)` | The incoming shot fades in over the outgoing one. | — |
| `Transition.wipe(over, props?)` | The incoming shot is revealed from an edge. | `from` (`"left"`, `"right"`, `"top"`, `"bottom"`) |
| `Transition.slide(over, props?)` | Both shots slide together from an edge. | `from` (`"right"` by default) |
| `Transition.iris(over, props?)` | The incoming shot opens through a growing circle. | `at` (`{ x, y }` in px or `%`) |
| `Transition.slice(over, props?)` | The outgoing shot is cut in two and its halves part. | `angle` (degrees) |
| `Transition.zoom(over, props?)` | The incoming shot fades in as it settles from a scale. | `scale` (`1.12` by default) |

Pipe any transition through `Transition.easing(Easing.easeOut)` to override its easing. It takes any [easing curve](/docs/animation#design-a-curve).

Every built-in transition is built on `Transition.make`. For custom choreography, overlays across the seam, filtered dissolves, or SkSL shader transitions, define your own with `Transition.make`. Its `view` receives `{ outgoing, incoming, progress }` — ordinary `Video` drawings you can place inside `h.group`, `h.layer`, `h.mask`, or a named input of `h.pixels.source`, even more than once.

```ts
import { Effect, Schema } from "effect"
import { Easing, Film, Pixels, Transition, Video } from "corte-video"

const Burn = Pixels.source("Burn", {
  params: Schema.Struct({ progress: Schema.Finite }),
  inputs: ["outgoing", "incoming"],
  sksl: `
  uniform shader outgoing;
  uniform shader incoming;
  uniform float2 outgoingSize;
  uniform float2 incomingSize;
  uniform float2 canvasSize;
  uniform float progress;
  half4 main(float2 p) {
    float2 uv = p / canvasSize;
    half4 a = outgoing.eval(uv * outgoingSize);
    half4 b = incoming.eval(uv * incomingSize);
    half t = half(smoothstep(progress - 0.05, progress + 0.05, uv.x + sin(uv.y * 10.0) * 0.04));
    return mix(b, a, t);
  }`,
})

const PaperBurn = Transition.make("PaperBurn", {
  easing: Easing.easeInOut,
  view: (h, { outgoing, incoming, progress }) =>
    h.pixels
      .source(Burn.with({ progress }), { outgoing, incoming })
      .geometry({ width: "fill", height: "fill" }),
})

const Day = Video.view({ name: "Day", view: (h) => h.group.style({ fill: "#FFD048" }) })
const Night = Video.view({ name: "Night", view: (h) => h.group.style({ fill: "#141222" }) })

export const customTransition = Film.make({
  video: { width: 1920, height: 1080, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      yield* Film.shot(Day, Effect.sleep("2 seconds"))
      yield* Film.shot(Night, Effect.sleep("2 seconds"), {
        transition: PaperBurn("0.8 seconds"),
      })
    }),
})
```

### Overlays

An overlay is a view drawn on top of the picture: a logo, a watermark, a name over an interview. `yield* Film.overlay(Logo)` shows it from now until the Scope it was started in closes.

- Started inside a shot's program, it belongs to that shot: it ends at the cut and transitions with the shot.
- Started outside every shot, it stays over the whole film.
- `.stop` takes it off sooner.

```ts
import { Effect, Schema } from "effect"
import { Film, Video } from "corte-video"

const Interview = Video.view({
  name: "Interview",
  view: (h) => h.group.style({ fill: "#22203A" }),
})
const Logo = Video.view({
  name: "Logo",
  view: (h) =>
    h.group
      .overlap({ padding: { x: 80, y: 56 }, align: { x: "end", y: "start" } })
      .children(h.label.style({ fontSize: 28, fill: "#FFFFFF" }).children("corte")),
})
const Name = Video.view({
  name: "Name",
  props: Schema.Struct({ name: Schema.String }),
  view: (h) => {
    const { name } = h.props
    return h.group
      .overlap({ padding: 96, align: { x: "start", y: "end" } })
      .children(h.label.style({ fontSize: 56, fill: "#FFFFFF" }).children(name))
  },
})

export const timeline = Effect.gen(function* () {
  yield* Film.overlay(Logo) // over the whole film
  yield* Film.shot(
    Interview,
    Effect.gen(function* () {
      const name = yield* Film.overlay(Name, { props: { name: "Ada" } })
      yield* Effect.sleep("3 seconds")
      yield* name.stop // the name goes, the interview goes on
      yield* Effect.sleep("5 seconds")
    }),
  )
})
```

## Keeping time with the beat

Provide a tempo with `Tempo.layer({ bpm })`, and the timeline can wait on the grid:

- `Tempo.next("bar")` waits for the next bar line.
- `Tempo.lines("beat")` is a `Stream` of every beat line as the timeline reaches it.
- `Tempo.beats(n)` and `Tempo.bars(n)` are durations, for a shot's `length` or a sleep.
- `Tempo.set({ bpm: 140 })` changes the tempo from that moment on.

To play something on every beat, use `Tempo.lines`. A sleep of one beat in a loop drifts when the tempo changes; the grid doesn't.

```ts
import { Effect, Stream } from "effect"
import { Film, Sound, Tempo, Video } from "corte-video"
import { Foley } from "corte-video/kit"

const Floor = Video.view({
  name: "Floor",
  view: (h) => h.group.style({ fill: "#141222" }),
})

// Sixteen beats, at whatever the tempo is when each comes, then hold to the next beat.
const groove = Tempo.lines("beat", { orNow: true }).pipe(
  Stream.take(16),
  Stream.runForEach((line) => Sound.play(line.beat === 0 ? Foley.impact() : Foley.click())),
  Effect.andThen(Tempo.next("beat")),
)

// Three seconds in, the tempo goes up: the clicks that follow come faster.
const faster = Effect.andThen(Effect.sleep("3 seconds"), Tempo.set({ bpm: 140 }))

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () => Film.shot(Floor, Effect.all([groove, faster], { concurrency: 2 })),
}).pipe(Film.provide(Tempo.layer({ bpm: 96 })), Film.entry)
```

A view keeps time with the beat by reading the cut. `Cut.beat(cut, moment)` says which beat and bar the moment is on, and `phase`, how far through the beat. Nothing in the view knows the tempo, so if you change it, every pulse moves with it:

```ts
import { Option } from "effect"
import { Cut, Video } from "corte-video"

export const Pulse = Video.view({
  name: "Pulse",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const swell = Option.match(Cut.beat(h.reads.cut, h.reads.time.at), {
      onNone: () => 0,
      onSome: ({ beat, phase }) => (beat === 0 ? 1 : 0.5) * (1 - phase) ** 4,
    })
    return h.ellipse
      .geometry({ align: "center", width: 240 + 80 * swell, height: 240 + 80 * swell })
      .style({ fill: "#5B3DD5" })
  },
})
```

## Reading the cut

`Cut.Cut` holds the film laid out. A view can use it to show another part of the film, as a cold open shows a moment from later:

- `Cut.find(cut, View)` finds the shot a view is drawn in, with its start, end and props.
- `Cut.at(cut, moment)` gives the shot on screen at a moment.
- `Cut.is(View)` tells a shot by its view.

The shots in `prepared.shots` and the ones a view reads in `cut.shots` have the same shape, `Cut.Shot`. Each keeps its exact `start` and `end` alongside `startFrame` and `durationInFrames`. A transition has its own frame range centred on the cut. If it spans zero frames, the picture cuts straight to the next shot.

`Video.since(now, moment)` is the seconds since a moment, as the picture shows them: 0 on the frame the moment falls in, and below 0 before it.

## Windows inside a view

`Video.during` draws part of a view only while a window is open. Inside, `now.age` counts from where the window opens and `now.remaining` to where it closes, as they do in a shot. A window that leaves its end out closes with the shot, and stays open for as long as the shot is drawn: through a fade out, what was on at the shot's last frame is still on.

```ts
import { Animation, Video } from "corte-video"

const Credits = Video.view({
  name: "Credits",
  reads: { time: Video.Time },
  view: (h) =>
    h.group
      .overlap({ padding: 32, align: { x: "center", y: "end" } })
      .children(
        h.label
          .style({ fontSize: 24, fill: "#FFFFFF", opacity: Animation.progress(h.reads.time, { length: "0.5 seconds" }) })
          .children("A film by Ada"),
      ),
})

export const Reveal = Video.view({
  name: "Reveal",
  view: (h) =>
    h.group
      .style({ fill: "#141222" })
      .children(
        // From a second in, for a second and a half: the title fades in all the while.
        Video.during(h, { start: "1 second", length: "1.5 seconds" }, (now) =>
          h.label
            .geometry({ align: "center" })
            .style({ fontSize: 96, fill: "#FFFAED", opacity: Animation.progress(now) })
            .children("Una pelota"),
        ),
        // From three seconds in until the shot ends.
        Video.during(h, { start: "3 seconds" }, () => Credits(h, {})),
      ),
})
```

A window is written as `{ start, end }`, `{ start, length }`, `{ end, length }` or `{ last }` (see [Animation](/docs/animation)). A `start` and an `end` also take moments, so a window can open and close with a line of dialogue. A line is a range, and passes whole: `Video.during(h, line, …)`.

`Video.at` draws part of a view at another moment: a replay in slow motion, or another shot's first frame as a callback. It takes a window and an `age`, the seconds into it to draw at: `Video.at(h, { length: "2 seconds", age: now.age / 2 }, …)` plays the shot's first two seconds at half speed.

`Video.shutter` gives a moving part of a view motion blur. With `open: 0.5` the exposure spans half a frame. The callback gets each sample's `now`, and a component inside the callback reads that same time through `Video.Time`. Put the moving shape and its animated transform inside the callback. Keep sharp elements alongside it. A shutter draws one picture per sample and keeps its samples inside the current stretch at a cut. Its `geometry` places the layer in the parent and gives its contents a box to fill or align in.

`Video.sized` draws part of a view at another size, read through `Video.Size`. A split screen lays the same card out twice, each at half the frame's width.

## Nests

`Film.nest` lays out a timeline of its own and hands it back as footage. Play it with `Footage.play` and draw it with `h.video.clip`, as many times as you like: a split screen, a replay, a picture in a picture, a screen inside a 3D scene.

```ts
import { Effect, Schema } from "effect"
import { Film, Footage, Video } from "corte-video"

const Card = Video.view({
  name: "Card",
  view: (h) => h.group.style({ fill: "#22203A" }),
})

const Split = Video.view({
  name: "Split",
  props: Schema.Struct({ left: Footage.Clip, right: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { left, right } = h.props
    return h.group
      .row()
      .children(
        h.video.clip(left, h.reads.time).geometry({ width: "fill", height: "fill" }),
        h.video.clip(right, h.reads.time).geometry({ width: "fill", height: "fill" }),
      )
  },
})

export const timeline = Effect.gen(function* () {
  const edit = yield* Film.nest("edit", Film.shot(Card, Effect.sleep("4 seconds")), {
    size: { width: 960, height: 1080 },
  })
  yield* Film.shot(
    Split,
    Effect.gen(function* () {
      const left = yield* Footage.play(edit)
      const right = yield* Footage.play(edit, { length: "4 seconds", rate: 0.5, gain: 0 }) // half speed, silent
      yield* Film.until(left.end)
      return { left, right }
    }),
  )
})
```

A nest takes no time on the film's timeline. Its sound is mixed once, alone, in its own time, as a film's is, and each placement plays that mix, a stem for each role, as a clip of footage plays a video's sound. Every command takes `--nest <name>` to work on one nest alone: `corte frame Film.ts --nest edit --at 1s`.

To inspect a nest from code, start with the prepared film. The root lists every definition, even an unused one. Each nest lists the cuts it plays at any depth. The keys of `layout.nests` are the names you can use here.

```ts
import { Effect } from "effect"
import { Film } from "corte-video"

export const replayTitle = <E>(film: Film.Prepared<E>) =>
  Effect.gen(function* () {
    const replay = yield* Film.nestOf(film, "replay")
    return yield* Film.nestOf(replay, "title")
  })
```

A title played at double speed in the replay still runs at its original speed when opened alone. The same title in another edit shares that prepared film. Every cut keeps its own caption cues. The root draws captions once, over the final picture.

## Props

One film can render in several formats. Give `Film.make` a props Schema and pass JSON to `--input` inline, from a file or through standard input. Both `video` and `timeline` receive the same decoded props. For a fixed format, keep writing `video: { width: 1920, height: 1080, fps: 30 }`.

```ts
import { Effect, Schema } from "effect"
import { Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  props: Schema.Struct({ text: Schema.String }),
  view: (h) => {
    const { text } = h.props
    return h.label
      .geometry({ align: "center" })
      .style({ fontSize: 96, fill: "#FFFFFF" })
      .children(text)
  },
})

export default Film.entry(
  Film.make({
    props: Schema.Struct({
      title: Schema.String,
      vertical: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    }),
    video: ({ vertical }) => ({
      width: vertical ? 1080 : 1920,
      height: vertical ? 1920 : 1080,
      fps: 30,
    }),
    timeline: ({ title }) => Film.shot(Title, Effect.succeed({ text: title }), { length: "3 seconds" }),
  }),
)
```

```sh
corte render Promo.ts --input '{"title":"Hi"}' --output wide.mp4

echo '{"title":"Hi","vertical":true}' > tall.json
corte render Promo.ts --input tall.json --output tall.mp4
cat tall.json | corte timeline Promo.ts --input - --json
```

Use `--input -` for one JSON value read from stdin until EOF. An argument that is itself valid JSON is read inline. Use a path like `./true` for a file named `true`, or `./-` for a file named `-`.

The title is required. An omitted `vertical` defaults to `false`. Unknown input keys fail validation. A film without `props` accepts only `{}`.

Keep `video` pure. Its width, height and fps are checked before services start or the timeline runs. The timeline sets the duration using that rate. Views can read the resulting size from `Video.Size`.

In TypeScript, use `yield* Film.format(film, props)` to get the size and frame rate without loading assets. Both `Film.format` and `Film.prepare` take decoded props. Omit them when the schema accepts `{}`. For JSON, first call `yield* Film.decodeInput(film, input)`. After preparation, `prepared.video` also includes `durationInFrames`.

## Services

What the timeline needs, such as a `Tempo`, a voice or a service of your own, shows up in the film's type. `Film.provide` gives it, as `Effect.provide` does. `Film.entry` doesn't compile until everything the `corte` command can't provide is provided, and the error names what's missing.

```ts
import { Context, Effect, Layer } from "effect"
import { Film, Video } from "corte-video"

class Stats extends Context.Service<Stats, { readonly visitors: number }>()("Stats") {}

const Count = Video.view({
  name: "Count",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 72, fill: "#FFFFFF" })
      .children("…"),
})

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const { visitors } = yield* Stats
      yield* Film.shot(Count, Effect.void, { length: `${Math.min(10, visitors)} seconds` })
    }),
}).pipe(Film.provide(Layer.succeed(Stats, { visitors: 4 })), Film.entry)
```

Layers are built once per render, before the assets load. A connection opened in one serves every frame and closes when the render ends.

## Frames outside a film

`corte frame`, `check` and `render` take a film, what `Film.make` makes. A picture computed from the frame number is a view that reads `Video.Time`, in a film of one shot (see [The moment](#the-moment)), and every command reads it.

Frames that don't come from a view need no film: scene IR you build yourself, or that another program wrote as JSON (see [Drawing](/docs/drawing), "The scene IR"). A program of yours draws them with the `Rasterizer` and writes them with `Movie.write`. The `corte` commands don't read them.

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

`VideoUI.prerender` draws a single view to a `Scene.Frame` outside of a film, and `VideoUI.mount` keeps one mounted for a live preview. `Replay.prepare` replays the messages a live preview sent a component, to rebuild its Model at any frame. See the API reference for each.

## Inspecting a film

```sh
corte timeline Trailer.ts
corte inspect Trailer.ts --at 120 --json
```

`timeline` lists every shot, sound and line with its frames and seconds, and warns of likely mistakes, such as a line that runs past the end of the film. `inspect` prints the scene IR of one frame. `Film.still(prepared, View, { at })` draws one shot alone, as the film draws it, from your own program.

## Errors

A film that can't be laid out fails with a `LayoutError`. Its `reason` says why: `DuplicateShotError`, `ShotOverrunError`, `TransitionTooLongError` and so on. Match one with `Effect.catchReason`:

```ts
import { Console, Effect } from "effect"
import { Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 72, fill: "#FFFFFF" })
      .children("Title"),
})

const film = Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Effect.andThen(Film.shot(Title, Effect.sleep("1 second")), Film.shot(Title, Effect.sleep("1 second"))),
})

export const program = Film.prepare(film).pipe(
  Effect.catchReason("LayoutError", "DuplicateShotError", ({ key }) =>
    Console.error(`Two shots have the key "${key}"`),
  ),
)
```

Whatever your timeline or a frame fails with stays in the film's error type. A view that throws fails with a `SceneTreeError` that names the view.
