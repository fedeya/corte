---
title: Compositions and sequences
summary: Views, shots, the global timeline, transitions and typed errors.
order: 2
---

A `Composition` is the unit corte renders. It declares its video spec, its assets, and a `prepare` step that returns a function from a frame to a scene. You rarely write that function by hand: `VideoUI.composition` draws one component, and `Sequence.make` places named shots back to back.

## Views

Most video components draw their props and keep nothing between frames. `Video.view` defines one: the frame comes in as a prop, so the caller owns it and nothing is stored.

```ts
const LowerThird = Video.view({
  name: "LowerThird",
  props: Schema.Struct({ frame: Composition.FrameIndex, name: Schema.String }),
  view: (h, { frame, name }) => h.label.geometry({ x: 96, y: 960 }).style({ fontSize: 56, fill: "#FFFAED" }).children(name),
})
```

Parts of a view can live outside it, as view functions: named in CapitalCase like components, taking `h` first, and returning the builder, so the caller can go on with it. `Video.H` is the type of `h`:

```ts
const Card = (h: Video.H, title: string) =>
  h.group(h.rect.geometry({ x: 0, y: 0, width: 400, height: 200, radius: 12 }).style({ fill: "#FFFAED" }), /* … */)

Card(h, "Brief").opacity(0.8).children(h.label.geometry({ x: 24, y: 64 }).children("Due Friday"))
```

Leave the return type out: annotated `Video.Content`, a view function hands back finished content, and its caller can't chain on it. A recursive one needs it written out.

`Video.component` is still there for components with a Model and messages, such as one that replays recorded edits with `Replay`.

## Shots

A shot has a name, a length in frames, and how to draw it. It renders from its own frame zero, so you can reorder or trim shots without rewriting their animation.

```ts
Sequence.make({
  format: { width: 1920, height: 1080, fps: 30 },
  assets,
  scenes: [
    { name: "brief", durationInFrames: 144, render: VideoUI.shot(Brief, (frame) => ({ frame })) },
    { name: "orbit", durationInFrames: 156, render: VideoUI.shot(Orbit, (frame) => ({ frame })) },
  ],
})
```

The second argument places the frame in the whole sequence: `at.global` is the frame counted from the start, `at.scene` the shot's span, `at.video` the sequence's format and `at.fonts` the declared fonts' metrics. A composition with one timeline for every shot can draw them all from `at.global`:

```ts
const everyShot = VideoUI.shot(Trailer, (_frame, at) => ({ frame: at.global }))
```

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
    Sound.click({ at: "knock" }),
    Speech.say("Can I come in?", { id: "ask", after: "knock", gap: 6 }),
    Speech.say("No.", { id: "no", after: "ask", gap: 4 }),
  ],
  render: VideoUI.shot(Door, (frame, at) => ({ frame, no: at.cue("no").start })),
}
```

`at.cues` holds every cue of the sequence in the shot's own frames, and `at.cue(name)` one of them. Change the line, its voice or its speed, and the "No.", the hook it cues and the subtitle all move together, with no frame to count. A name no scene declares and no clip carries fails the frame, saying which names there are. Only a sequence that uses cues waits for its voices before it draws a frame.

## Compositions by hand

`Composition.make` takes the spec, the assets and a `prepare` that returns the frame function. Its error type is whatever `prepare` and the frames fail with, inferred from both.

```ts
export default Composition.make({
  video: { width: 1080, height: 1080, fps: 30, durationInFrames: 300 },
  assets,
  prepare: (input) => decodeInput(input).pipe(
    Effect.map((props) => VideoUI.frames(Card, (frame) => ({ frame, ...props }), video)),
  ),
})
```

`prepare` can read the loaded assets from the `Assets` service. Frames built without Effect UI, with `Scene.group`, `Scene.rect` and friends, are checked like any other.

## Inspect a timeline

```sh
corte timeline Trailer.ts
corte inspect Trailer.ts --at 120 --json
```

`timeline` lists every shot with its frame range and transition, every audio clip and cue with the frames it spans, and warnings: voices that talk over each other, and voices cut short by their scene. `inspect` prints the scene IR of one frame, which is what every renderer draws.

## Errors keep their reasons

A sequence that is invalid, such as two shots with one name or a cue past the end of its shot, fails in `prepare` with a `SequenceError` instead of throwing when the module loads. Its `reason` says which: `DuplicateScene`, `TransitionTooLong`, `CueOutsideScene`, … Handle one with `Effect.catchReason`:

```ts
Composition.prepare(trailer, undefined).pipe(
  Effect.catchReason("SequenceError", "DuplicateScene", ({ scene }) => Console.error(`Two shots are named "${scene}"`)),
)
```

When a shot fails, the `SceneError` names the shot and the frame and keeps the shot's own error as `cause`, typed. A view that throws fails with a `SceneTreeError` whose reason is `ComponentFailed`: which component, where (`view`, `init`, `update`), and what it threw.
