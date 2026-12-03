---
title: Compositions and sequences
summary: Views, the moment and the fonts, shots, transitions, films from a timeline and typed errors.
order: 2
---

A `Composition` is the unit corte renders. It declares its video spec, its assets, and a `prepare` step that returns a function from a frame to a scene. You rarely write that function by hand: `VideoUI.composition` draws one component, and `Sequence.make` places named shots back to back.

A film's module exports its composition as default, through `Composition.entry`:

```ts
export default Composition.entry(Sequence.make({ … }))
```

`corte` loads films at run time, when their types are gone, so `entry` is where the type checker checks that the film needs nothing the command doesn't provide: a film that requires a `Stats` service without providing it doesn't compile. What the command provides is `Composition.Provided`: the platform's file system, paths and processes, `Pixels.Gpu`, and the `Speech.Synthesizer` that says lines with the models `corte install speech` downloads. The command runs only an entry, and says what to write when a module exports a composition that isn't one.

## Views

Most video components keep nothing between frames: they draw their props, at the moment they're at. `Video.view` defines one. What every part of a frame needs, the moment and the fonts, isn't passed down as props: it lives in owners above the tree, as Effect UI shared state, and a view lists the ones it reads.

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

`Video.component` is still there for components with a Model and messages, such as one that replays recorded edits with `Replay`: the Model holds what the edits change, and the frame, which whoever draws it decides, comes in as a prop.

## The moment and the fonts

Everything `VideoUI` draws sits under two owners. `Video.Time` shares the **moment**, a `Video.Now`: `frame`, counted from the shot's start, `durationInFrames`, `fps`, `at`, the same instant in the whole film, and `cues`, every cue of the film in the shot's frames. `at` is a `Moment`, a point in the film counted in flicks, an integer every common frame rate and sample rate divides, so a picture and a sound placed at one moment agree to the frame. The `Moment` module reads it: `Moment.toFrame(now.at, now.fps)` is the film's frame, `Moment.toSeconds` its seconds, and `Moment.progress(now.at, { from, to, easing })` how far a motion between two moments has gone. A `Moment` isn't a number: it can't be passed where frames or milliseconds go, and moments are made with `Moment.make`, `Moment.fromFrame` and `Video.makeNow`; the first two give an `Option`, with an `Unsafe` form that throws, as `DateTime`'s do, and `Video.makeNow` validates as a Schema's `make` does. `Video.Fonts` shares the composition's font metrics, to measure text with `Video.textWidth(h.reads.fonts, text, size)`. Rendering a component that reads one with nothing above it to provide it doesn't type-check.

`Video.during` opens a window, as Remotion's `<Sequence from>`: what it draws shows only inside its frames, and there the moment counts from its start, frames and cues alike. Components inside read the window's moment, and the closure gets it too, for parts that take it as an argument. Windows nest. Each is keyed by where it opens and how long it lasts; two that open and last alike need a `key` each, as any two children do:

```ts
const Reveal = Video.view({
  name: "Reveal",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    return h.group(
      Backdrop(h, now),
      Video.during(h, { key: "title", from: Video.cue(now, "slam").start, durationInFrames: 45 }, (now) => Title(h, now)),
      Video.during(h, { key: "credits", from: 90 }, () => Credits(h, {})),
    )
  },
})
```

Read the moment once, as `now`, and call each window's `now` too: inside a window, `now` is the window's, while `h.reads.time` stays the view's. `Video.cue(now, name)` is one cue in the moment's frames; a name the film doesn't have fails the frame, typed, saying which names there are. A moment's `frame` may fall between two frames, as when `Video.at` draws a stretch at half its frame for slow motion.

`Video.at` draws at another moment, whatever the moment around it: another shot's first frame for a callback, a film inside the film. Windows and components inside count from that moment. Another stretch of the same film is said by where it starts in this one's frames, how long it lasts and, if not the same instant, which of its frames; something with a timeline of its own takes its whole `now`, made with `Video.makeNow`:

```ts
Video.at(h, { key: "callback", from: startOf("hook") - startOf("landing"), durationInFrames: 120, frame: 0 }, (now) => Hook(h, now))
Video.at(h, { key: "reel", now: Video.makeNow({ frame, durationInFrames, fps: 24 }) }, (now) => Reel(h, now))
```

`VideoUI.prerender` and `VideoUI.mount` draw a component that reads them at the moment, and with the fonts, they're given; a mounted one moves to another moment with `capture({ now })`, and only the components that read it draw again.

## Shots

A shot has a name, a length in frames, and how to draw it. It renders from its own frame zero, so you can reorder or trim shots without rewriting their animation.

```ts
Sequence.make({
  format: { width: 1920, height: 1080, fps: 30 },
  assets,
  scenes: [
    { name: "brief", durationInFrames: 144, render: VideoUI.shot(Brief) },
    { name: "orbit", durationInFrames: 156, render: VideoUI.shot(Orbit, () => ({ planet: "Mars" })) },
  ],
})
```

`VideoUI.shot` draws a component under the shot's moment and the composition's fonts. One that takes props gets them from the second argument, which also has where the frame is in the whole sequence: `at.global`, the frame counted from the start, `at.scene` the shot's span and `at.video` the sequence's format. A composition with one timeline for every shot draws them all from the moment's `global`.

A shot that needs to read files or decode its input once uses `prepare` instead of `render`, and returns the frame function from an Effect.

## Transitions

A shot can enter over the end of the one before it. During the overlap corte draws both shots and blends them; the sequence gets that many frames shorter, and the incoming shot's audio moves with it.

```ts
{ name: "orbit", durationInFrames: 156, transition: { kind: "fade", durationInFrames: 12 }, render: orbit }
```

| Kind | What it does |
|---|---|
| `fade` | The incoming shot fades in over the outgoing one. |
| `wipe` | The incoming shot is revealed from left to right. |
| `slide` | Both shots slide left together. |
| `iris` | The incoming shot opens from the middle, through a growing circle. |
| `slice` | The outgoing shot is cut in two along the diagonal, and its halves part. |
| `zoom` | The incoming shot fades in as it settles from a slight zoom. |

## Cues

A cue is a moment by name, written once and kept time with by everything else: the picture, the voices, the sounds and the subtitles. A shot declares its own in its frames, and every clip with an `id` is one too, from where it starts to where it stops, as long as the line turned out once said.

```ts
{
  name: "door", durationInFrames: 200,
  cues: { knock: 12 },
  clips: [
    Sound.clip(Sound.click, { at: "knock" }),
    Speech.say("Can I come in?", { id: "ask", after: "knock", gap: 6 }),
    Speech.say("No.", { id: "no", after: "ask", gap: 4 }),
  ],
  render: VideoUI.shot(Door),
}
```

`Door` reads its cues from its moment: `Video.cue(now, "no").start`, in the shot's own frames. Change the line, its voice or its speed, and the "No.", the hook it cues and the subtitle all move together, with no frame to count. A name no scene declares and no clip carries fails the frame, saying which names there are. Only a sequence that uses cues waits for its voices before it draws a frame.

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

It has no `durationInFrames`: a film lasts as long as its picture, until the last shot ends, so its `video` takes the size and frame rate alone. Preparing it lays the timeline out once, on film time's own clock, and fails with a `LayoutError` that says why when it can't: no shot at all, a stretch with nothing on screen, two shots at once, a shot too short for its transitions, a timeline that waits on a file. A shot so short that no frame starts in it fails too, with a `ShotBetweenFramesError`. Each frame draws the shot on screen at its moment, with the frame counted from the shot's start in `Video.Time`. A shot that enters with a transition blends over the one before it for `over`, half on each side of the cut, so neither shot gets shorter. The kinds are the ones in the table above.

What the timeline needs, such as the `Tempo` it waits on, is in the film's `R`, for `Composition.provide`. Every shot's view can read the cut, `reads: { cut: Cut.Cut }`: the film laid out, to show another shot, as a cold open does, or to keep time with the beat, `Cut.beat(h.reads.cut, h.reads.time.at)`, which gives the beat and bar it's on and how far through the beat. A shot that shares a value instead of passing props, `Film.shot(Stage, program, { shares: Key })`, gives it to every component inside it, at any depth, under that Effect UI key.

The sounds a timeline plays are synthesized, `Sound.synth`, corte's own effects, as `Sound.impact` or `Sound.whoosh({ length: "0.8 seconds" })`, samples in hand, `Sound.fromSamples`, as a score computed whole, in mono or stereo, or files, `Assets.sound`, declared in the film's `assets.sounds` and decoded when they load. A film finds each sound by its name, so make each once, as a value; sounds that differ by a value, a tick at each pitch, are a kind made with `Sound.make(name, { args }, (args) => …)`, which gives the same args the same sound, as `Sound.whoosh` does. Each is heard from the sample it starts on, at its own rate, with its gain and the fades `Mix.fade` gives its role; music ducks under dialogue. A sound and a line can go through filters before they're mixed, `filters: Mix.radio`, or your own, `Mix.lowpass(900)`. `corte timeline` lists each sound by its name, and warns of one that starts before the film or plays past its end. A sound that can't be played, as one that lasts forever or a `sync` on a point it doesn't have, fails the film and says why.

```ts
const score = Sound.fromSamples("score", { sampleRate: 48_000, channels: [left, right], role: "music" })

const timeline = Effect.gen(function* () {
  yield* Sound.play(score, { gain: 0.6 })                          // from the film's start
  yield* Film.shot(
    Launch,
    Effect.gen(function* () {
      yield* Sound.play(Sound.whoosh({ length: "2 seconds" }), { sync: "peak" })
      yield* Effect.sleep("1 second")
      yield* Sound.play(Sound.impact, { filters: [Mix.lowpass(900)] })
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

Each line is heard from the sample it starts on, under the dialogue's fades, and captioned with its text, or its `caption`, under its voice's `speaker`: `Prepared.captions`, which `corte captions` exports. `Film.composition`'s `captions` burns them in too, drawn over every frame a line is said on, as `Composition.make`'s are: `captions: { draw: VideoUI.overlay(Caption, (caption) => ({ caption })) }`. A line that's interrupted, by a race or the end of the shot it was forked in, is cut there, as one is by its `stop`. `corte timeline` warns of a line said past the film's end, and of a voice that starts a line before its last one ends.

## Compositions by hand

`Composition.make` takes the spec, the props, the assets and a `prepare` that returns the frame function. Its error type is whatever `prepare` and the frames fail with, inferred from both.

```ts
export default Composition.entry(
  Composition.make({
    video: { width: 1080, height: 1080, fps: 30, durationInFrames: 300 },
    props: Schema.Struct({ title: Schema.String }),
    assets,
    prepare: (props) => VideoUI.frames(Card, () => props, video),
  }),
)
```

`props` is the Schema that `--input` decodes with, so `prepare` gets typed props. `--input` is JSON, decoded with the Schema's JSON form, so a `Schema.Date` takes an ISO string. A key the Schema doesn't name is an error, not something to ignore, and no `--input` decodes `{}`: give a prop a default with `Schema.withDecodingDefaultKey`. A film without `props` takes none, and fails on any input but `{}`. `Sequence.make` and `VideoUI.composition` take no props yet.

A program prepares a film with typed props, `Composition.prepare(film, { title: "Hi" })`, or decodes JSON first, as the command does: `Composition.decodeInput(film, json)`.

`VideoUI.frames` draws `Card` at each frame of `video`, under its moment and the fonts it reads from the `Assets` service, which `prepare` has. `prepare` can read the loaded assets there too. Frames built without Effect UI, with `Scene.group`, `Scene.rect` and friends, are checked like any other.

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

`timeline` lists every shot with its frame range and transition, every audio clip and cue with the frames it spans, and warnings: voices that talk over each other, voices cut short by their scene, and, in a film, sounds that start before it or play past its end. `inspect` prints the scene IR of one frame, which is what every renderer draws.

## Errors keep their reasons

A sequence that is invalid, such as two shots with one name or a cue past the end of its shot, fails in `prepare` with a `SequenceError` instead of throwing when the module loads. Its `reason` says which: `DuplicateScene`, `TransitionTooLong`, `CueOutsideScene`, … Handle one with `Effect.catchReason`:

```ts
Composition.prepare(trailer).pipe(
  Effect.catchReason("SequenceError", "DuplicateScene", ({ scene }) => Console.error(`Two shots are named "${scene}"`)),
)
```

When a shot fails, the `SceneError` names the shot and the frame and keeps the shot's own error as `cause`, typed. A view that throws fails with a `SceneTreeError` whose reason is `ComponentFailedError`: which component, where (`view`, `init`, `update`), and what it threw.
