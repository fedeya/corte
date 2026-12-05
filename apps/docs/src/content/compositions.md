---
title: Compositions and films
summary: Views, the moment, the fonts and the size, films from a timeline, transitions, voices and typed errors.
order: 2
---

A `Composition` is the unit corte renders. It declares its video spec, its assets, and a `prepare` step that returns a function from a frame to a scene. You rarely write that function by hand: `Film.composition` makes a film from its timeline, its shots, sounds and voices; one view alone is a film of one shot, `Film.shot(Title, Effect.void, { length: "3 seconds" })`.

A film's module exports its composition as default, through `Composition.entry`:

```ts
export default Composition.entry(Film.composition({ … }))
```

`corte` loads films at run time, when their types are gone, so `entry` is where the type checker checks that the film needs nothing the command doesn't provide: a film that requires a `Stats` service without providing it doesn't compile. What the command provides is `Composition.Provided`: the platform's file system, paths and processes, `Pixels.Gpu`, and the `Speech.Synthesizer` that says lines with the models `corte install speech` downloads. The command runs only an entry, and says what to write when a module exports a composition that isn't one.

## Views

Most video components keep nothing between frames: they draw their props, at the moment they're at. `Video.view` defines one. What every part of a frame needs, the moment, the fonts and the frame's size, isn't passed down as props: it lives in owners above the tree, as Effect UI shared state, and a view lists the ones it reads.

```ts
const LowerThird = Video.view({
  name: "LowerThird",
  props: Schema.Struct({ name: Schema.String }),
  reads: { time: Video.Time },
  view: (h, { name }) => {
    const now = h.reads.time
    return h.label.geometry({ x: 96, y: 960 })
      .style({ fontSize: 56, fill: "#FFFAED", opacity: Animation.progress(now.frame, 0, 12) })
      .children(name)
  },
})
```

Parts of a view can live outside it, as view functions: named in CapitalCase like components, taking `h` first, and returning the builder, so the caller can go on with it. `Video.H` is the type of `h`:

```ts
const Card = (h: Video.H, title: string) =>
  h.group(h.rect.geometry({ x: 0, y: 0, width: 400, height: 200, radius: 12 }).style({ fill: "#FFFAED" }), /* … */)

Card(h, "Brief").opacity(0.8).children(h.label.geometry({ x: 24, y: 64 }).children("Due Friday"))
```

Leave the return type out: annotated `Video.Content`, a view function hands back finished content, and its caller can't chain on it. A recursive one needs it written out.

`Video.component` is still there for components with a Model and messages, such as one a live preview edits with `VideoUI.mount`: the Model holds what the edits change, and the frame, which whoever draws it decides, comes in as a prop. A film that plays recorded edits takes the edits as props. When each only sets a value, the frame reads the last one made by then, as `examples/showcase/Showcase.ts` does with its titles. When they're the messages a live preview sent a component, `Replay.prepare` plays them back through the component's own `init` and `update`, and gives its Model at any frame, so what was edited live and what's rendered can't drift apart. A recorded edit changes the Model and nothing else: one whose update runs a Command, emits an event, sends or reads shared state fails the frame with a `ReplayError` that names it, since a render would drop what it did.

A frame's Model is an Effect, so it's worked out where a frame is prepared, a `Composition.make`'s `prepare`, and drawn with it:

```ts
const prepare = Effect.fn(function* ({ title, edits }: typeof Input.Type) {
  const modelAt = Replay.prepare({ component: Titled, initialProps: { title }, events: edits })
  return (frame: Composition.FrameIndex) =>
    modelAt(frame).pipe(
      Effect.flatMap((model) => VideoUI.prerender(Titled, { title, initialModel: model }, video)),
      Effect.map(({ scene }) => scene),
    )
})
```

## The moment and the fonts

Everything `VideoUI` draws sits under two owners. `Video.Time` shares the **moment**, a `Video.Now`: `frame`, counted from the shot's start, `durationInFrames`, `fps`, and `at`, the same instant in the whole film. `at` is a `Moment`, a point in the film counted in flicks, an integer every common frame rate and sample rate divides, so a picture and a sound placed at one moment agree to the frame. The `Moment` module reads it: `Moment.toFrame(now.at, now.fps)` is the film's frame, `Moment.toSeconds` its seconds, and `Moment.progress(now.at, { from, to, easing })` how far a motion between two moments has gone. A `Moment` isn't a number: it can't be passed where frames or milliseconds go, and moments are made with `Moment.make`, `Moment.fromFrame` and `Video.makeNow`; the first two give an `Option`, with an `Unsafe` form that throws, as `DateTime`'s do, and `Video.makeNow` decodes its rate as `Moment.FrameRate` does, and throws where it fails. `now.fps` is a `Moment.FrameRate`, a number that `Moment.toFrame`, `Moment.fromFrame` and `Moment.formatTimecode` take, so a sample rate can't be passed for it; a literal one is `Moment.FrameRate.make(30)`. `Video.Fonts` shares the composition's font metrics, to measure text with `Video.textWidth(h.reads.fonts, text, size)`. Rendering a component that reads one with nothing above it to provide it doesn't type-check.

`Video.during` opens a window, as Remotion's `<Sequence from>`: what it draws shows only inside its frames, and there the moment counts from its start. Components inside read the window's moment, and the closure gets it too, for parts that take it as an argument. Windows nest. Each is keyed by where it opens and how long it lasts; two that open and last alike need a `key` each, as any two children do. In a film, a window opens and closes on the timeline's moments, `{ from: line.start, until: line.end }`: it's open on every frame the line is heard in, from the one it starts in, as a shot is on screen from the frame its start falls in and a caption on every frame its line is heard in:

```ts
const Reveal = Video.view({
  name: "Reveal",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    return h.group(
      Backdrop(h, now),
      Video.during(h, { key: "title", from: 30, durationInFrames: 45 }, (now) => Title(h, now)),
      Video.during(h, { key: "credits", from: 90 }, () => Credits(h, {})),
    )
  },
})
```

Read the moment once, as `now`, and call each window's `now` too: inside a window, `now` is the window's, while `h.reads.time` stays the view's. A moment's `frame` may fall between two frames, as when `Video.at` draws a stretch at half its frame for slow motion. A motion that starts on something the timeline said or played, rather than on a frame you counted, takes that moment as a prop, as films from a timeline do, below.

`Video.at` draws at another moment, whatever the moment around it: another shot's first frame for a callback, a film inside the film. Windows and components inside count from that moment. Another stretch of the same film is a window, as `Video.during` takes, where it starts and how long it lasts, in this one's frames or at the film's moments, and, if not the same instant, which of its frames; something with a timeline of its own, or another shot found in the cut, takes its whole `now`, made with `Video.makeNow`:

```ts
Video.at(h, { key: "replay", from: -60, durationInFrames: 60, frame: now.frame / 2 }, (now) => Flashback(h, now))
Video.at(h, { key: "reel", now: Video.makeNow({ frame, durationInFrames, fps: 24 }) }, (now) => Reel(h, now))
```

`VideoUI.prerender` draws a component on its own terms, under the shared values it's given, each under the key it's read by, as Effect UI's `Steps.given` gives them: `{ shared: [[Video.Time, now], [Video.Fonts, fonts]] }`, written in the call or `as const`. A component that reads a key it isn't given doesn't compile, and a value its key doesn't take, such as a moment at 0 fps, fails with `InvalidSharedValueError` before anything is drawn. `VideoUI.mount` keeps one mounted for a live preview, taking new props and messages, as Effect UI's `Root` does. A mounted component reads only what's above it, so a component that reads the moment is mounted inside a view that takes the moment as a prop and draws it under `Video.at`; each capture with new props moves it.

## Films from a timeline

`Film.composition` makes a film from its timeline: an Effect run in film time, where `yield*` is "then", `Effect.sleep` a pause and a `Schedule` a rhythm. A shot is a view on screen while its program runs, and what the program returns is the view's props, so a ball's view gets the moments it drops and lands. A sound is played where the timeline is, lined up by one of its points, so a thud's hit lands when the ball does.

```ts
const thud = Sound.synth("thud", { length: "0.4 seconds", points: { hit: "15 millis" }, render })

export default Film.composition({
  video: { width: 1280, height: 720, fps: 30 },
  assets,
  timeline: () =>
    Effect.gen(function* () {
      yield* Sound.loop(pad, { gain: 0.6 })                       // under every shot, to the end
      yield* Film.shot(Title, Effect.as(Tempo.next("bar"), { text: "Una pelota" }))
      yield* Film.shot(
        Ball,
        Effect.gen(function* () {
          const drop = yield* Film.now
          yield* Effect.sleep("0.7 seconds")
          yield* Sound.play(thud, { sync: "hit" })                // its hit lands now
          const land = yield* Film.now
          yield* Effect.sleep("1.4 seconds")
          return { drop, land }                                   // Ball's props
        }),
        { enter: { kind: "fade", over: "0.5 seconds" } },
      )
    }),
}).pipe(Composition.provide(Tempo.layer({ bpm: 96 })), Composition.entry)
```

It has no `durationInFrames`: a film lasts as long as its picture, until the last shot ends, so its `video` takes the size and frame rate alone. The rate is a whole number of frames a second, `fps: 30`, or NTSC's, written as the division, `fps: 30000 / 1001` for 29.97 or `24000 / 1001` for 23.976: corte keeps those exactly, counting frames, flicks and samples in integers, and writes them to FFmpeg as `30000/1001`. `29.97` isn't a rate it can keep exactly, and fails with a message that says what to write. Timecodes, as `Moment.formatTimecode` prints them and `corte frame --at` reads them, are non-drop-frame: 30 frames a timecode second at 29.97. Preparing it lays the timeline out on film time's own clock, and fails with a `LayoutError` that says why when it can't: no shot at all, a stretch with nothing on screen, two shots at once, a shot too short for its transitions, a timeline that waits on a file. Film time doesn't wait on the real world, and a timeline with lines runs more than once while its voices say them, so what it does besides placing shots, sounds and lines happens once a run: what it reads from outside is loaded in a Layer the composition provides, built once, and read as a service. A shot is on screen from the frame its start falls in, so its cut is on that frame, and a sound that starts with the shot is heard in it; a frame two shots start in shows the later one, so a shot so short that the next one starts in its frame is never on screen, and fails with a `ShotBetweenFramesError`. Each frame draws the shot on screen then, with the frame counted from the shot's start in `Video.Time`. A shot that enters with a transition blends over the one before it for `over`, half on each side of the cut, the start of the shot's first frame, so neither shot gets shorter. The incoming shot shows for half of `over` before its program starts, and what that plays on its first moment:

| Kind | What it does |
|---|---|
| `fade` | The incoming shot fades in over the outgoing one. |
| `wipe` | The incoming shot is revealed from left to right. |
| `slide` | Both shots slide left together. |
| `iris` | The incoming shot opens from the middle, through a growing circle. |
| `slice` | The outgoing shot is cut in two along the diagonal, and its halves part. |
| `zoom` | The incoming shot fades in as it settles from a slight zoom. |

A shot lasts as long as its program unless it's given a `length`. `{ length: yield* Tempo.bars(2) }` makes it exactly two bars at the tempo then, so set the tempo before the shot (one that changes it inside is warned of): a program that returns sooner is held to them, and one that runs past them fails the layout with a `ShotOverrunError` that says by how much, so no cut after it moves. `{ length: { atLeast: "2 seconds" } }` holds it at least that long and longer while its program runs, and `corte timeline` says by how much it ran over. A shot's Scope closes at its cut: a loop started in it stops there, while a sound played once and a line said without waiting play on past it, as long as they are. To cut an action short at a reaction, race inside the program, `Effect.race(action, reaction)`, and return the props after; a shot raced from outside before it returned the props its view needs fails with a `ShotCutShortError`.

A view drawn over the picture, a logo, a watermark or a name over an interview, is an overlay: `yield* Film.overlay(Logo)` draws it from now until the Scope it starts in closes, as `Sound.loop` plays, and `.stop` takes it off sooner. Started in a shot's program, it's part of that shot: on until the cut, over the shot's picture, fading with it through its transitions, and drawn in its `Film.still`. Started outside every shot, it's over the film: above every shot, and drawn once over a transition, whole. A view with props takes them there, `Film.overlay(Name, { props: { name: "Ada" } })`. Of each kind a later overlay is drawn over an earlier one, captions are drawn over them all, and its `Video.Time` counts from its own start. `Timing.overlays` lists them with the shot each is part of, and `corte timeline` shows them and warns of one no frame shows.

A shot's program returns the moments its picture keys to, so the picture keeps time with the sound with no frame counted: change a line, or its voice, and the motion on it moves with it. A view animates from them with `Moment.progress(now.at, { from: drop, to: land })`, how far between two moments it is, or from the frames since one, `Video.since(now, drop)`, 0 on the frame the moment falls in, as a shot's frames count from the frame its start falls in. `Cut.at` and `Cut.beat` read a moment the same way: a shot or a beat that starts in a frame is the one on it.

What the timeline needs, such as the `Tempo` it waits on, is in the film's `R`, for `Composition.provide`. Every shot's view can read the cut, `reads: { cut: Cut.Cut }`: the film laid out, to show another shot, as a cold open does, or to keep time with the beat, `Cut.beat(h.reads.cut, h.reads.time.at)`, which gives the beat and bar it's on and how far through the beat. A shot that shares a value instead of passing props, `Film.shot(Stage, program, { shares: Key })`, gives it to every component inside it, at any depth, under that Effect UI key. The whole film at a moment of a shot is `corte frame Film.ts --scene Recap --at 0.5s`. One shot alone, as the film draws it there, with no transition or caption over it, is `Film.still`: the film gives it its moment, its fonts, its cut and the value its shot shares, so nothing is rebuilt by hand.

```ts
const prepared = yield* Composition.prepare(film)
const recap = yield* Film.still(prepared, Recap, { at: "0.5 seconds" })   // half a second into the shot
```

A view that keeps time with the beat reads it from the cut, so nothing in it knows the tempo: give the film another, and every flash, pulse and cut moves with it. `Cut.beat` gives the beat and bar the moment is on, `phase`, how far through the beat, and `from` and `to`, its line and the next as moments, so what's keyed to the line counts frames from it as the picture shows them, `Video.since(now, from)`, and a beat is a motion for `Moment.progress`. Here a bar of colour flashes a square on its second and fourth beats, for three frames from each, a tenth of a second at 30 fps, in shots a bar long:

```ts
const Bar = Video.view({
  name: "Bar",
  props: Schema.Struct({ color: Schema.String }),
  reads: { cut: Cut.Cut, time: Video.Time },
  view: (h, { color }) => {
    const now = h.reads.time
    const flash = Option.exists(Cut.beat(h.reads.cut, now.at), (on) => on.beat % 2 === 1 && Video.since(now, on.from) < 3)
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width: 640, height: 360 }).style({ fill: color }),
      flash && h.rect.geometry({ x: 260, y: 120, width: 120, height: 120 }).style({ fill: "#FFFFFF" }),
    )
  },
})

const timeline = Effect.gen(function* () {
  for (const color of ["#FF0000", "#0000FF"]) {
    yield* Film.shot(Bar, Effect.succeed({ color }), { key: color, length: yield* Tempo.bars(1) })
  }
})
// The tempo is said once, where the film is provided: Composition.provide(Tempo.layer({ bpm: 120 }))
```

The timeline keeps time with the beat in two ways, and they differ when the tempo changes. `Tempo.beats(n)` and `Tempo.bars(n)` are lengths, how long `n` last at the tempo now, so a sleep of them lasts as long whatever happens meanwhile: a shot's `length` is one. `Tempo.next` and `Tempo.lines` follow the grid: `Tempo.next("bar")` waits for the next bar line, and `Tempo.lines("beat")` is a `Stream` of every beat line as the timeline reaches it, with its bar and its beat in the bar. A `Tempo.set` from any part of the timeline puts a downbeat where it happens, and what follows the grid finds its next line there, a wait under way included. Score on the beat with them, never with a sleep of a beat in a loop:

```ts
const groove = Tempo.lines("beat", { orNow: true }).pipe(
  Stream.take(16),                                                // sixteen beats, at whatever tempo
  Stream.runForEach((line) => Sound.play(line.beat === 0 ? kick : hat)),
)

const timeline = Effect.gen(function* () {
  const faster = Effect.andThen(Effect.sleep("3.25 seconds"), Tempo.set({ bpm: 140 }))
  yield* Film.shot(Floor, Effect.all([groove, faster], { concurrency: 2 }))
})
```

A count of lines is a count of beats; once the tempo changes mid-bar, bars are counted from `Tempo.lines("bar")`. Changes at one moment are one change, so `Tempo.set({ bpm: 140 })` and then `Tempo.set({ beatsPerBar: 3 })` is a bar of three at 140; when parts of the timeline side by side set it at one moment, the last to run holds, the same every layout.

The sounds a timeline plays are synthesized, `Sound.synth`, the effects of corte's `Foley` catalog, as `Foley.impact()` or `Foley.whoosh({ length: "0.8 seconds" })`, samples in hand, `Sound.fromSamples`, as a score computed whole, in mono or stereo, or files, `Assets.sound`, declared in the film's `assets.sounds` and decoded when they load. A film finds each sound by its name, so make each once, as a value; sounds that differ by a value, a tick at each pitch, are a kind made with `Sound.make(name, { args }, (args) => …)`, which gives the same args the same sound, as every `Foley` effect is made. Each is heard from the sample it starts on, at its own rate, with its gain and the fades `Mix.fade` gives its role; music ducks under dialogue. A sound and a line can go through filters before they're mixed, `filters: Futz.radio()`, or your own, `Mix.lowpass(900)`. `corte timeline` lists each sound by its name, and warns of one that starts before the film or plays past its end. A sound that can't be played, as one that lasts forever or a `sync` on a point it doesn't have, fails the film and says why.

```ts
const score = Sound.fromSamples("score", { sampleRate: 48_000, channels: [left, right], role: "music" })

const timeline = Effect.gen(function* () {
  yield* Sound.play(score, { gain: 0.6 })                          // from the film's start
  yield* Film.shot(
    Launch,
    Effect.gen(function* () {
      yield* Sound.play(Foley.whoosh({ length: "2 seconds" }), { sync: "peak" })
      yield* Effect.sleep("1 second")
      yield* Sound.play(Foley.impact(), { filters: [Mix.lowpass(900)] })
      yield* Effect.sleep("2 seconds")
    }),
  )
})
```

### Voices

A voice is a role, a class as an Effect service is: the timeline says its lines, and a Layer casts it, with a model, an engine of your own, or, in a test, a fake. `say` waits until the line is said, so a shot that says a line lasts as long as its take; with `wait: false` it goes on at once, and what it returns says when the line ends, and stops it sooner.

```ts
class Narrator extends Speech.Voice<Narrator>()("pelota/Narrator") {}
class Ball extends Speech.Voice<Ball>()("pelota/Ball", { speaker: "BALL" }) {}

const timeline = Effect.gen(function* () {
  yield* Film.shot(
    Title,
    Effect.gen(function* () {
      const line = yield* Narrator.say("A ball, on the beat.", { wait: false })
      yield* Mix.fade("effects", { to: 0.4, over: "0.2 seconds" })   // the kicks, quieter under it
      yield* Film.until(line.end)
      yield* Mix.fade("effects", { to: 1, over: "0.3 seconds" })
      return { text: "Una pelota" }
    }),
  )
  yield* Film.shot(
    Falling,
    Effect.gen(function* () {
      const drop = yield* Film.now
      yield* Effect.sleep("0.7 seconds")
      const land = yield* Film.now
      yield* Ball.say("¡Llegué!", { caption: "Made it!" })   // the shot waits for its take
      return { drop, land }
    }),
  )
})

export default Film.composition({ video, assets, timeline: () => timeline }).pipe(
  Composition.provide([
    Narrator.toLayer(Speech.model("kokoro", { voice: "af_heart" })),
    Ball.toLayer(Speech.model("supertonic-3", { voice: "M1", language: "es" })),
  ]),
  Composition.entry,
)
```

A voice that isn't cast stays in the film's `R`, and `Composition.entry` doesn't compile: its error names what to provide. Each voice has a key of its own and is cast once, for the whole film; another actor is another voice. A line's length is known once it's said: laying the film out runs the timeline with a guess for each line it has no take for, asks each voice for its takes, all of them at once, and runs it again with them. A model keeps every take in corte's cache, so a line is said once until its text, voice or pace changes. A timeline whose lines change from run to run, eight in a row, fails with `TakesKeepChangingError`; a voice that can't say its lines, with `UnsaidError`, which names them and says why.

Each line is heard from the sample it starts on, under the dialogue's fades, and captioned with its text, or its `caption`, under its voice's `speaker`: `Prepared.captions`, which `corte captions` exports. `Film.composition`'s `captions` burns them in too, drawn over every frame a line is said on: `captions: { draw: Captions.view(Caption) }`. A line that's interrupted, by a race or the end of the shot it was forked in, is cut there, as one is by its `stop`, and its caption shows whole until the cut. What `say` and `Sound.play` return is where the line or the sound was placed: `stop` doesn't change its `end`. `yield* line.ended` waits for it to end, at its `end` or where a `stop` from any part of the timeline cuts it, and returns where; `yield* track.heard("drop")` waits for a sound's point to be heard, and returns `Option.none()` as soon as it won't be. `corte timeline` warns of a line said past the film's end, and of a voice that starts a line before its last one ends.

## Compositions by hand

`Composition.make` takes the spec, the props, the assets and a `prepare` that returns the frame function, for frames built without Effect UI, from the Scene IR. It's silent: sound, voices and captions come from a film's timeline. Its error type is whatever `prepare` and the frames fail with, inferred from both.

```ts
export default Composition.entry(
  Composition.make({
    video: { width: 1080, height: 1080, fps: 30, durationInFrames: 300 },
    props: Schema.Struct({ title: Schema.String }),
    assets,
    prepare: (props) =>
      Effect.succeed((frame) =>
        Effect.succeed(
          Scene.Frame({
            width: 1080,
            height: 1080,
            root: Scene.Group({
              children: [Scene.Text({ x: 540, y: 540, fontSize: 96, fill: "#FFFFFF", anchor: "middle", text: props.title })],
            }),
          }),
        ),
      ),
  }),
)
```

`props` is the Schema that `--input` decodes with, so `prepare` gets typed props; a film takes them the same way, `Film.composition({ props, timeline: (props) => … })`. `--input` is JSON, decoded with the Schema's JSON form, so a `Schema.Date` takes an ISO string. A key the Schema doesn't name is an error, not something to ignore, and no `--input` decodes `{}`: give a prop a default with `Schema.withDecodingDefaultKey`. A film without `props` takes none, and fails on any input but `{}`.

A program prepares a film with typed props, `Composition.prepare(film, { title: "Hi" })`, or decodes JSON first, as the command does: `Composition.decodeInput(film, json)`.

`prepare` can read the loaded assets from the `Assets` service. Frames built so, with `Scene.Frame`, `Scene.Group`, `Scene.Rect` and friends, are checked like any other.

`Composition.make`'s `prepare` may require any service, and the composition says so in its type, `Composition<E, R>`. `Composition.provide` gives it services as `Effect.provide` gives an Effect them: a Layer, a tuple of them, or a `Context`. What they provide leaves `R`, what they need joins it, and their errors join `E`. As with `Effect.provide`, the Layers of a tuple don't feed each other, so a Layer that needs another comes after it:

```ts
export default Composition.entry(
  Composition.make({ … }).pipe(Composition.provide(Stats.layer), Composition.provide(FetchHttpClient.layer)),
)
```

The Layers are built once a preparation, before the assets load, and last as long as it: a pool or a connection opened there serves every frame, and closes when the render ends.

## Inspect a timeline

```sh
corte timeline Trailer.ts
corte inspect Trailer.ts --at 120 --json
```

`timeline` lists every shot with its frame range, and in a film its start and end in seconds and the frames its transition blends over, a film's every sound and line with the frames it spans and its start and end in seconds (`startSeconds` and `endSeconds` in `--json`), and warnings: a voice that starts a line before its last one ends, a line said past the film's end, and sounds that start before the film or play past its end. `inspect` prints the scene IR of one frame, which is what every renderer draws.

## Errors keep their reasons

A film that can't be laid out, such as two shots with one key or a shot too short for its transitions, fails in `prepare` with a `LayoutError` instead of throwing when the module loads. Its `reason` says which: `DuplicateShotError`, `TransitionTooLongError`, `ShotsOverlapError`, … Handle one with `Effect.catchReason`:

```ts
Composition.prepare(trailer).pipe(
  Effect.catchReason("LayoutError", "DuplicateShotError", ({ key }) => Console.error(`Two shots have the key "${key}"`)),
)
```

What a timeline fails with on its own, it fails the film with, typed, and so does a frame. A view that throws fails with a `SceneTreeError` whose reason is `ComponentFailedError`: which component, where (`view`, `init`, `update`), and what it threw.
