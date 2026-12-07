# corte API, for building

What you need to write a film with corte, with the shapes that the Schemas check. For an exact
signature, read the module's types in `node_modules/corte-video/<Module>.d.ts`, which re-exports
them from a chunk beside it (in the corte repository, `packages/core/src`), or let the type
checker say: the template's `tsconfig.json` and `bunx tsc` (see the template). Import every module
from `"corte-video"`:
`import { Animation, Assets, Captions, Composition, Cut, ElevenLabs, Film, Foley, Footage, Futz, GoogleFonts, Mix, Moment, Movie, Pixels, Replay, Scene, Sound, Space, Speech, Tempo, Video, VideoUI } from "corte-video"`.

## Contents

- The model: a timeline, then frames that are functions
- A view
- A film from its timeline
- The vocabulary on `h`
- Style fields that trip people up
- Text and layout
- Animation helpers
- Sounds, voices, captions
- Footage
- Pixels and 3D
- The moment and marks
- Frames of the film inside the film
- The CLI
- Errors you will meet

## The model: a timeline, then frames that are functions

A film is its timeline and its views. The timeline is an Effect in **film time**, laid out
before any frame is drawn: it puts shots on screen, plays sounds and says lines, and what each shot
returns is what its view is drawn with. Then every frame is a function of where it falls: the shot
on screen there, drawn at that moment. Frames are drawn in any order, several at once, on many
cores. So:

- A frame never reads a clock, `Math.random()`, a counter or anything that a previous frame left.
  Randomness is `Animation.random(seed, ...keys)` and `Animation.noise(t, seed)`.
- A frame computes what it needs from its moment. To "remember" an event, the timeline returns the
  moment it happened, a **mark**, and the view counts from it: frames since a hit, how far through
  a line.
- Seeking is free: `corte frame --at 900` costs what frame 0 costs. Use it to check your work.
- Values that animation pushes past their range are fine: opacities are clamped to [0, 1], sizes to
  0 and up, and a scale of 0 or below is allowed (it mirrors).

## A view

```ts
import { Animation, Video } from "corte-video"

export const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const pop = Animation.spring({ frame: now.frame, fps: now.fps, delay: 6, damping: 12 })
    return h.group
      .style({ fill: "#141222" })
      .children(
        h.label
          .geometry({ align: "center" })
          .style({ fontSize: 120, fill: "#FFFAED", transform: { scale: pop } })
          .children("Hello."),
      )
  },
})
```

- A view reads what every part of the film shares from its owners: `reads: { time: Video.Time }`
  for the moment, `reads: { fonts: Video.Fonts }` for the font metrics, `reads: { size: Video.Size }`
  for the frame's width and height, `reads: { cut: Cut.Cut }` for the film laid out (later
  sections). Anything else it gets is a prop with a Schema
  (`Schema.String`, `Moment.Moment`, your own structs): `props: Schema.Struct({ punch: Moment.Moment })`,
  then `view: (h, { punch }) => …`.
- Parts of a view live outside it as view functions, as in Effect UI: named in CapitalCase like
  components, `h` first, and returning the builder, with no `: Video.Content` on them, so a caller
  can chain on it: `const Card = (h: Video.H, title: string) => h.group(…)`, then
  `Card(h, "Brief").style({ opacity: 0.8 })`. Only a recursive one writes its return type out.
  That is how films grow: one function per part, called from a few views.
- A component is drawn inside another as a child: `Title(h, { key: "title", props: {} })`.
- One view alone is a film of one shot:
  `Film.composition({ video, assets, timeline: () => Film.shot(Title, { length: "3 seconds" }) })`.
  Every film is `Film.composition`, so adding a sound or a second shot later is a line in its timeline.

## A film from its timeline

```ts
import { Captions, Composition, Film, Foley, GoogleFonts, Moment, Sound, Speech, Tempo, Video } from "corte-video"
import { Effect, Schema } from "effect"

class Narrator extends Speech.Voice<Narrator>()("film/Narrator", { speaker: "NARRATOR" }) {}

// Stand-ins for the film's own: its score and the views of its two shots.
const score = Sound.synth("score", { length: "8 seconds", render: (age) => 0.1 * Math.sin(2 * Math.PI * 110 * age) })
const Hook = Video.view({ name: "Hook", props: Schema.Struct({ punch: Moment.Moment }), view: (h) => h.group })
const Reveal = Video.view({ name: "Reveal", view: (h) => h.group })

const timeline = () =>
  Effect.gen(function* () {
    yield* Sound.play(score, { gain: 0.5 })                     // from the film's start, under every shot
    yield* Film.shot(
      Hook,
      Effect.gen(function* () {
        const punch = yield* Film.now                            // a mark: this moment
        yield* Sound.play(Foley.impact(), { offset: "66 millis" }) // two frames after it
        yield* Effect.sleep("0.3 seconds")
        yield* Narrator.say("This is the hook.")                 // waits until it's said
        yield* Tempo.next("bar")                                 // then holds to the next bar line
        return { punch }                                         // Hook's props
      }),
    )
    yield* Film.shot(Reveal, { length: "2 seconds", enter: { kind: "iris", over: "0.5 seconds" } })
  })

export default Film.composition({
  video: { width: 1920, height: 1080, fps: 30 },
  assets: { fonts: [GoogleFonts.Inter({ weight: 600 })] },
  timeline,
  captions: { linger: "0.4 seconds", draw: Captions.box({ fontSize: 46 }) },
}).pipe(
  Composition.provide([Tempo.layer({ bpm: 120 }), Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george" }))]),
  Composition.entry,
)
```

- `video.fps` is a whole number of frames a second, or NTSC's written as the division,
  `fps: 30000 / 1001` (29.97) or `24000 / 1001` (23.976), which corte keeps exactly from the frames
  to the mix; `29.97` fails, saying what to write. What corte hands back, `now.fps`, is a
  `Moment.FrameRate`, which `Moment.toFrame`, `fromFrame` and `formatTimecode` take: pass the film's,
  or `Moment.FrameRate.make(30)`. Timecodes are non-drop-frame.
- `Composition.provide` takes a Layer or a list of them written in the call, as `Effect.provide`
  does: a list kept in a constant, such as the template's `cast`, is spread into one,
  `Composition.provide([Tempo.layer({ bpm }), ...cast])`. Passed whole, an `as const` list doesn't
  type-check: TypeScript says it "is 'readonly' and cannot be assigned to the mutable type".
- A composition module **exports its film as default, through `Composition.entry`**. The CLI loads
  films at run time, when their types are gone, so `entry` is where something the film needs and
  nobody provides becomes a type error, naming it; the CLI runs only an entry. The command provides
  `Composition.Provided`: the file system, paths, processes, `Pixels.Gpu` and `Speech.Synthesizer`.
- **The timeline is an ordinary Effect in film time.** `yield*` is "then", `Effect.sleep("0.5 seconds")`
  a pause, `Film.now` the moment it's at, `Film.until(moment)` waits for one, and a `Schedule` is a
  rhythm. Lengths are `Duration` inputs: `"0.8 seconds"`, `"66 millis"`. Nothing in it waits on a
  file, the network or a promise: that fails with `WaitsOutsideError`, naming the shot. And a layout
  may run the timeline more than once, up to eight times, while its voices say lines it met without
  a take, so anything it does besides placing shots, sounds and lines (a counter, a log, a write)
  happens once a run. Read what the film needs from outside in a Layer it provides, built once
  before film time:
  `class Script extends Context.Service<Script, { lines: ReadonlyArray<string> }>()("film/Script") {}`,
  `Layer.effect(Script, readTheFile)`, `Composition.provide([script, …])`, then `yield* Script` in
  the timeline.
- **The timeline counts no frames: it's in seconds, beats and marks; frames are the views'.** A
  pause between lines is time, `Effect.sleep("0.3 seconds")`, and stays that long at any fps. A wait
  in the music is beats, `Effect.sleep(yield* Tempo.beats(8))` or `Tempo.next("bar")`, and follows
  the tempo. A sound lined up with the picture is a mark: the timeline takes the moment and plays the
  sound there, and returns the mark for the view, which counts its frames from it, so the timing is
  written once.

  ```ts
  import { Film, Foley, Moment, Sound, Video } from "corte-video"
  import { Effect, Schema } from "effect"

  // The view: the fall between the marks, the dust counted in frames from the landing.
  const Drop = Video.view({
    name: "Drop",
    props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
    reads: { time: Video.Time },
    view: (h, { drop, land }) => {
      const now = h.reads.time
      const fall = Moment.progress(now.at, { from: drop, to: land })
      const dust = Video.since(now, land) < 2
      return h.group(
        h.ellipse.geometry({ at: { x: "50%", y: `${90 * fall}%` }, width: 80, height: 80 }).style({ fill: "#FFFAED" }),
        dust ? h.rect.geometry({ align: { y: "end" }, width: "fill", height: 40 }).style({ fill: "#8A7F6B" }) : null,
      )
    },
  })

  // The shot's script: the drop, and four tenths of a second later the landing, with its sound.
  export const fall = Film.shot(
    Drop,
    Effect.gen(function* () {
      const drop = yield* Film.now
      yield* Effect.sleep("0.4 seconds")
      const land = yield* Film.now
      yield* Sound.play(Foley.impact())
      return { drop, land }
    }),
  )
  ```

  A count that must land on an exact picture frame, a two-frame flash, is the view's too:
  `Video.since(now, mark) < 2`.
- **A shot is a view on screen while its program runs:** `Film.shot(View, program, options)`. It
  starts where the timeline is and ends when its program returns, so shots follow each other and
  nothing is counted by hand: a shot that says a line lasts as long as its take. What the program
  returns is the view's props, checked by its Schema: return the marks the picture keys to.
  `Film.shot` returns it too, so a later shot can use an earlier one's moment.
  When the view takes no props and there is nothing to do in the shot, use `Film.shot(View, { length })`.
- **The film lasts as long as its picture:** its `video` has no `durationInFrames`. A stretch with
  nothing on screen, two shots at once or a shot that lasts no time fails with a `LayoutError`
  that says which.
- **A shot's name is its view's name**, or its `key` for two shots of one view:
  `Film.shot(Card, program, { key: "card-2" })`. `corte render --scene Hook`, `strip --scene` and
  `frame --scene` take them, with frames from the shot's start.
- **`enter: { kind, over }` blends a shot over the one before it** for `over`, half on each side
  of the cut, so neither gets shorter. Kinds: `fade`, `wipe`, `slide`, `iris`, `slice`, `zoom`.
  Without it the shot cuts in, as most should: a transition is a choice that has to mean something.
- **Parts of the timeline run side by side** as Effects do. `Effect.forkScoped` in a shot runs
  beside its program and stops with the shot:
  `yield* Effect.forkScoped(Stream.runForEach(Tempo.lines("beat", { orNow: true }), () => Sound.play(kick)))`.
  `Effect.race` and `Effect.timeout` cut a program short.
- **A shot's `length`:** without it, a shot lasts as long as its program. `length: "4 seconds"`
  makes it exactly that long: a program that returns sooner is held to it, and one that runs past
  it fails the layout with `ShotOverrunError`, saying by how much and which lines run past, so the
  cuts after it never move. `length: { atLeast: "4 seconds" }` holds it at least that long, and
  longer while its program runs: the cuts after it move, and `corte timeline` says by how much it
  ran over. A length in bars is the tempo's when it's computed: set the tempo first, then
  `{ length: yield* Tempo.bars(2) }`. While a shot holds, what its program started goes on.
- **What a cut stops.** A shot's Scope closes at its end: a `Sound.loop` started in it stops
  there, and so does what `Effect.forkScoped` runs beside its program. A sound played once and a
  line said with `wait: false` play on past the cut, as long as they are: stop one at the cut with
  its `stop`. A loop meant to run across cuts starts outside them, in the timeline or in an
  `Effect.scoped` around the shots it spans. A line the program waits on, cut short by a race, is
  cut there.
- **Cutting an action short.** To cut what a shot does at a reaction and keep its props, race
  inside its program and return them after: `yield* Effect.race(action, reaction)`, then
  `return props`. A shot raced from outside ends there, and one whose view needs a value it hadn't
  returned fails with `ShotCutShortError`; one that returned its props and holds to its `length`
  keeps them.
- **Overlays: a view over the picture.** `yield* Film.overlay(view, { props })` draws a view from
  now until the Scope it starts in closes, and goes on at once, as `Sound.loop` plays; `.stop`
  takes it off sooner. Started in a shot's program, it's part of that shot: on until its cut, over
  its picture, fading with it through its transitions, and in its `Film.still`, as a name over an
  interview. Started outside every shot, it's over the film: above every shot and drawn once over a
  transition, whole, as a logo all film long; `.stop` it before a full-screen shot and start it
  again after. Of each kind a later one is drawn over an earlier one, and captions over them all.
  Its `Video.Time` counts from its own start, over its own span. A view with only optional props
  needs none. `corte timeline` lists them, with the shot each is part of, and warns of one no frame
  shows.
- **The tempo is a service:** `Tempo.layer({ bpm, beatsPerBar })` provides the film's (4 to a bar
  by default), and `Tempo.set({ bpm })` changes it from now, with a bar starting there:
  changes at one moment are one change, the last to run holding. `Tempo.bars(n)` and `Tempo.beats(n)` are lengths, how long `n` last at the tempo now: a
  sleep of them doesn't follow a change. What follows the grid waits for its lines:
  `Tempo.next("bar")` waits for the next line, the one after it from a line,
  `Tempo.next("bar", { orNow: true })` for the first line at or after now (a line it's on is the
  one), and `Tempo.lines("beat")` is a `Stream` of every line as it comes, with its `bar` and `beat`:
  `Tempo.lines("beat", { orNow: true }).pipe(Stream.take(8), Stream.runForEach((line) => Sound.play(line.beat === 0 ? kick : hat)))`.
  Score on the beat with them, never with a sleep of `Tempo.beats(1)` in a loop. A view reads the
  beat from the cut (below). A shot of exactly its bars is `{ length: yield* Tempo.bars(4) }`; a
  voice-led one leaves `length` out and ends its script on `Tempo.next("bar", { orNow: true })`.
- What the timeline needs, `Tempo`, the voices, a service of your own such as data from an API, is
  in the film's type: `Composition.provide` gives it as `Effect.provide` does, a Layer or a tuple
  of them, and a Layer that needs another comes after it:
  `.pipe(Composition.provide(Stats.layer), Composition.provide(FetchHttpClient.layer), Composition.entry)`.
  The Layers are built once and serve the whole film.
- `Film.composition({ props: Schema, … })` takes props from `--input` as JSON, decoded with the
  Schema's JSON form, and gives them to `timeline(props)`. Without `props` it takes none.
- `Film.shot(Stage, program, { shares: Key })` gives what the program returns to every component
  inside the view, under an Effect UI key made with `Component.sharedKey`, instead of props.
- `Composition.make({ video, props, assets, prepare })` builds a composition by hand, from a frame
  function `prepare` returns. Few films need it.
- `Replay.prepare({ component, initialProps, events })` rebuilds a `Video.component`'s Model at
  any frame from messages timed by frame, such as edits recorded in a live preview, so a film plays
  them back with no state carried between frames.

## The vocabulary on `h`

| Element | Draws |
|---|---|
| `h.group(...)` / `h.group.<layout>(...).children(...)` | Children over each other (the default, `.overlap({ align, padding, fit })`), or `.row({ gap, align, justify, padding, wrap })`, `.column({ gap, align, justify, padding })`, `.grid({ columns, gap, align, padding })`. Its style paints its box behind them: `fill`, `stroke`, `radius` |
| `h.layer` | A group drawn to its own pixels first: `.style({ resolution: share, sampling: "pixelated", filters: [Scene.Filter.Dither({ palette, pattern, bias }), Scene.Filter.Grain({ amount, seed }), Scene.Filter.Posterize({ levels }), Scene.Filter.GradientMap({ colors }), Own.with(params)] })`, in order |
| `h.mask(...)` | Inside a group: shows the group's other children only where the mask draws, by its alpha |
| `h.rect.geometry({ width, height })` | Rectangle; its style takes `radius` |
| `h.ellipse.geometry({ width, height })` | Ellipse, or a circle |
| `h.path.d("M 0 0 L 100 0")` | SVG path data, in its own box from (0, 0) |
| `h.label.style({...}).children("text", h.span.style({...}).children("styled"))` | Text in lines, or along a curve with `geometry({ path: { d, offset } })` |
| `h.image.source(Logo).geometry({ width, height }).style({ fit, sampling, opacity })` | An image made with `Assets.image` and declared in `assets.images` |
| `h.video.source(Demo).time(seconds).geometry(box).style({ fit })` | A frame of a video made with `Assets.video` and declared in `assets.videos`, `time` in seconds into it. Decoded two seconds at a time around what's drawn, so a long recording costs only what's shown; a video with alpha (ProRes 4444, PNG or Animation `.mov`, VP9 `.webm`) keeps it |
| `h.video.clip(clip, h.reads.time).geometry(box).style({ fit })` | The picture of a clip `Footage.play` placed, at the frame drawn: it gives `source` and `time` from the same value its sound follows, so the view does no trim or speed math. See "Footage" below |
| `h.pixels.source(Source.with(params)).geometry(box).style({ resolution, sampling })` | A pixel source, 3D included |
| `h.texture.name("screen").geometry({ width, height }).children(...)` | Inside `h.pixels`: a scene drawn as a texture the source can use |

Every node takes a `.geometry(...)`, where it goes in its group and how big it is, and a
`.style(...)`, how it looks. A path needs its `.d(...)`, an image or a video its `.source(...)`, a
video its `.time(...)`, or both from `.clip(...)`, before it's content: a view that leaves one out
doesn't compile. A rect or an ellipse without a size is as big as nothing, unless its group
stretches it. `.style(...)` adds to an earlier `.style(...)` and unsets a key given `undefined`:
`.style({ stroke: selected ? ring : undefined })`. Every method returns the element, so the order
is free and a helper can return `h.rect.geometry(box)` for its caller to style. Groups, layers and
masks hold no bare text: it goes in an `h.label`.

Every node's style also takes its effects, applied to all of it, children and all, after layout:
`opacity`, `translate: { x, y }`, `transform`, `clip` (`"box"`, its own box with its radius; a
rectangle in it, `{ x, y, width, height, radius }`, in pixels or shares; or a path, `{ d }`),
`blur` (px), `shadow: { x, y, blur, color, opacity }`, `blend`, `color: { saturate, brightness,
contrast, hueRotate }` (saturate 0 is black and white) and `zIndex`.

Transforms: `{ scale, scaleX, scaleY, skewX, skewY, rotation, origin }` (degrees, clockwise,
around `origin`, the center of the node's box by default: `"center"`, `{ x: "center", y: "end" }`,
or pixels or shares of the box), or `{ matrix: [a, b, c, d, e, f] }`, not both. For another order,
nest groups.

Blend modes: `multiply`, `screen`, `overlay`, `darken`, `lighten`, `color-dodge`, `color-burn`,
`hard-light`, `soft-light`, `difference`, `exclusion`, `hue`, `saturation`, `color`, `luminosity`.

## Style fields that trip people up

- **Colors are opaque CSS colors:** `#RRGGBB`, `#RGB`, a name (`tomato`), `rgb(...)`, `hsl(...)`,
  `oklch(...)` or any other CSS Color 4 form, read into `#RRGGBB`; a color past sRGB is mapped
  into it as a browser does. No alpha: `rgb(0 0 0 / 50%)`, `#RRGGBBAA` and `transparent` fail. Transparency is `opacity`, on the node, the group, a gradient stop or a stroke, and
  `fillOpacity` for a shape's inside alone.
- A rect, an ellipse, a path or a group's box without `fill` leaves its inside clear; with only a
  `stroke` it is an outline.
- Gradients: `Scene.Gradient.Linear({ from: {x,y}, to: {x,y}, stops: [{ offset, color, opacity? }] })`
  and `Scene.Gradient.Radial({ center, radius, radiusY?, stops })`, in the painted node's own box:
  (0, 0) is its top-left corner, and a coordinate is pixels or a share of it, so
  `to: { x: 0, y: "100%" }` fades a card from its top to its bottom at any size.
- Strokes: `{ color, width, cap, join, miterLimit, dash: [on, off], dashOffset, opacity }`. A line draws on
  with `dash: [length, length]` and `dashOffset: length * (1 - progress)`.
- Path data starts with a move (`M` or `m`) and allows only complete SVG path commands.
- An image or a video is a value, made once: `const Logo = Assets.image("Logo", new URL("./logo.png", import.meta.url))`.
  Declare it, `assets: { images: [Logo] }`, and draw it, `h.image.source(Logo)`. A film's
  timeline reads its size, and a video's length, with `yield* Assets.info(Logo)`. A logo or an icon
  as an SVG file is an image too, `Assets.image("Logo", new URL("./logo.svg", import.meta.url))`,
  drawn as vectors at any size: don't redraw it with `h.path` or turn it into a PNG. Its text is
  drawn with the film's fonts: a family it names (`font-family="Arial"`) is the font of that
  name, or the one whose file's face it is, and otherwise the default, which `corte check` warns
  of (`svg_font_missing`). Declare the font it asks for by its name, its own file or one with its
  metrics, `GoogleFonts.Arimo({ weight: 700, name: "Arial" })`. A picture it links to rather than
  embeds fails the load.
- Text without a style is 16 pixels and black, as in CSS: give a label its `fontSize` and `fill`.
- `fit` is `contain` (default), `cover` or `fill`. `sampling: "pixelated"` for pixel art.
- A label pinned with `at` sits there by its box's top-left. To put its **baseline** on a point,
  give it `anchor: { y: "baseline" }`.

## Text and layout

Layout works as Flutter's does: a group tells each child how much room it has, the child says how
big it is, and the group places it. Nothing is measured in the view.

- A font face is a value, declared in `assets.fonts: [Body, Bold]` and set by value,
  `.style({ font: Bold })` on a label or a span. `GoogleFonts` has a function per Google Fonts
  family, named as next/font names them (`Inter`, `Press_Start_2P`), typed with its weights and
  italics: `GoogleFonts.Lora({ weight: 500, style: "italic" })`; a weight it lacks doesn't
  compile. It downloads once into corte's cache and loads offline after. `Assets.font("Brand",
  url)` is a static TTF, OTF, WOFF or WOFF2 file of your own; a collection (`.ttc`, `.otc`) needs
  the face, by its full or PostScript name: `Assets.font("Kanji", url, { face: "Noto Sans CJK JP
  Bold" })`. The name is yours, whatever the file calls its face. One value is one face, so bold is a value of its
  own, and a span's face replaces its label's. The first declared face is the default; a film
  that declares none is set in Google's Inter. corte never reads system fonts.
- **Geometry.** A size is pixels, a share of the group's inside (`"50%"`) or `"fill"`, all the room
  the group gives; without one, a node is as big as what it holds. `minWidth`, `maxWidth`,
  `minHeight`, `maxHeight` bound it; `aspect` keeps width over height; `grow` takes a share of
  what a row or a column leaves. A node is placed by its row, column or grid; or by `align`
  (`"center"`, `{ x: "end", y: "start" }`) in its group's inside; or, in a group whose children
  overlap, pinned at a point, `at: { x, y }`. `anchor` says which of its points sits there:
  `"center"`, `{ x: "end" }`, or for text `{ y: "baseline" }` (its first line's) or
  `{ y: "lastBaseline" }` (its last's). Lay a frame out
  with groups and `align`, and keep `at` for what moves along a path of its own or follows a
  point (a ball in flight, a tag on a 3D point): a title, a caption or a card placed by pixels
  breaks at another aspect.
- The frame's root has the frame's size, unless it has an `align` of its own: then it's placed in
  the frame at its size. `h.label.geometry({ align: "center" })` centers a title,
  `h.group.style({ fill })` paints the frame, and
  `h.group.overlap({ padding: 64, align: { x: "center", y: "end" } })` holds a caption at the
  bottom middle, 64 pixels in. A shot's view, an overlay and what a texture holds are laid out as the root is.
- A label wraps at its box's width: its room, or its own `width` or `maxWidth`. `textAlign:
  "start" | "center" | "end"` places its lines in its box, `lineHeight` (1.2) spaces them, `\n`
  breaks; aligned to the bottom (`align: { y: "end" }`), wrapped text grows upward (subtitles).
  Without `textAlign`, lines follow where the label is placed: centered by `align`, a centered
  column or an anchor's `x: "center"`, they're centered. A label without a width, pinned `at` a
  point with no anchor across, is pinned by its `textAlign` point: either one centers it there.
- `minFontSize` lets text shrink to fit its box: no word wider than it, no lines taller. `maxLines`
  keeps at most that many, the last ending in "…". `letterSpacing` in pixels, `stroke` outlines
  the glyphs.
- A caption box is a padded group around a label:
  `h.group.overlap({ padding: { x: 20, y: 14 } }).style({ fill, radius }).children(h.label...)`.
  A group's baseline is its highest text's, so `anchor: { y: "baseline" }` sits the box's text on
  the point. A `h.span` with a `box: { fill, padding, radius }` of its own is a badge that never
  wraps.
- `path: { d, offset }` in a label's geometry sets one line of text along a curve, its
  `textAlign` point at `offset`; animate `offset` to slide it.
- Rows, columns and grids lay out what they hold, so a title, a subtitle and a row of tags line up
  without measuring. A row's `align: "baseline"` lines up its children's text; `justify` spreads
  them (`between`, `around`, `evenly`); `wrap: true` starts a new line when one doesn't fit. A
  grid's `columns` is a count, `{ min: 560 }` for as many as fit, or each column's width; a cell's
  content fills its cell, so cards in a grid line up.
- Use groups that fill the frame whenever a layout has to fit it: the same view makes 16:9 and
  9:16 by the frame's size alone, `.column({ padding: 96, gap: 32 }).geometry({ width: "fill",
  height: "fill" })`, and a longer title pushes the rest down instead of overlapping it. Text in it
  wraps at its width, text with a `minFontSize` fits the height the rest leaves, and children with
  `grow: 1` split the space whatever they hold.
- A child's `translate` and `transform` move it from its place without moving the others, as in
  CSS: animate a card in a grid with them. They turn and scale about its middle.
- A row, a column or a grid places its children, so `at` or `anchor` on one of them has no say:
  it's placed anyway, and `corte check` warns `layout_ignored`. A `"fill"` or a share where nothing
  bounds the room is a `FrameLayoutError` that says what to change.
- `corte check` reports what doesn't fit, frame by frame: `layout_overflow` (a child its group
  placed past the group's box, or a group holding more than its room; what you pin with `at` or
  move with `translate` isn't reported), `text_overflow` (text past its box even at its
  `minFontSize`), `text_cut` (what `maxLines` cut), `layout_ignored` (a setting with no say where
  it is) and `aspect_lost`.
- `corte inspect Film.ts --at <frame> --json` prints `layout`: each node's box in the frame, the
  size each text is drawn at and whether it fits, and what layout found.
- When nothing else fits, measure: read the fonts, `reads: { fonts: Video.Fonts }`, and call
  `Video.textWidth(h.reads.fonts, text, fontSize, Bold)`. Kerning isn't applied.

## Animation helpers

What animates takes a count of frames: the frames since a mark the timeline returned,
`Video.since(now, mark)`, so the motion moves with the mark.

```ts
import { Animation, Moment, Video } from "corte-video"
import { Schema } from "effect"

const data: unknown = [[0, 0], [30, 1, "easeOut"]] // a track from a file or a model's answer

export const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ enter: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h, { enter }) => {
    const now = h.reads.time
    const frame = Video.since(now, enter) // frames since the mark, below 0 before it
    const fade = Animation.progress(frame, 0, 12, "easeOut") // 0..1, linear unless eased; holds outside the span
    const y = Animation.interpolate(frame, [[0, 720], [24, 360], [90, 360], [110, -200]], "easeInOut")
    const lift = Animation.interpolate(frame, [[84, 0], [87, -0.08, "easeOut"], [108, 1, "backOut"]]) // each point eases the way to it
    const glow = Animation.interpolate(frame, Schema.decodeUnknownSync(Animation.Track)(data)) // a track from data, checked
    const pop = Animation.spring({ frame, fps: now.fps, delay: 6, stiffness: 170, damping: 26, mass: 1, from: 0, to: 1 })
    const typed = Animation.typewriter("Hello.", frame, { start: 0, perFrame: 0.5 }) // the text typed so far
    const tilt = Animation.random(7, 0) // [0, 1), same for the same keys (numbers)
    const drift = Animation.noise(frame / 30, 7) // smooth [-1, 1), for drift and shake
    return h.label
      .geometry({ at: { x: 960 + 40 * drift, y }, anchor: "center" })
      .style({ fontSize: 96, fill: "#FFFAED", opacity: fade * glow, transform: { scale: pop * (1 + 0.2 * lift), rotation: 4 * tilt } })
      .children(typed)
  },
})
```

Easings: `linear`, `easeIn`, `easeOut`, `easeInOut`, `backIn`, `backOut`, `elasticOut`, or any
`(t) => number`. A spring with low damping (8 to 12) overshoots; 20 to 30 settles cleanly. Springs
are in physical units, so they feel the same at any fps. A staggered row starts item `index` a few
frames after the one before, `Video.since(now, mark) - index * 3`. Two points on one frame are a
step; a point before the one ahead throws, naming them.

## Sounds, voices, captions

```ts
import { Assets, Film, Foley, Mix, Sound, Speech } from "corte-video"
import { Effect } from "effect"

class Narrator extends Speech.Voice<Narrator>()("film/Narrator", { speaker: "NARRATOR" }) {}
const Track = Assets.sound("Track", new URL("./track.wav", import.meta.url), { role: "music", points: { drop: "12 seconds" } })
const Rain = Assets.sound("Rain", new URL("./rain.wav", import.meta.url), { role: "ambience" })

// In a shot's program.
export const payoff = Effect.gen(function* () {
  const track = yield* Sound.play(Track, { gain: 0.5 }) // starts now, goes on at once
  yield* Film.until(track.at("drop")) // waits for one of its points
  yield* Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" }) // its peak lands now
  yield* Sound.play(Foley.impact(), { offset: "-66 millis", filters: [Mix.lowpass(900)] })
  yield* Sound.loop(Rain, { gain: 0.3 }) // until its shot ends
  const line = yield* Narrator.say("And the payoff.") // { start, end }: a mark for the picture
  return { line: { start: line.start, end: line.end } }
})
```

- **`Sound.play(sound, { sync, offset, trimStart, rate, role or through, gain, pan, fadeIn, fadeOut, filters })`** starts a sound where the
  timeline is and goes on at once; it returns `{ start, end, at(point), stop, ended, heard(point) }`. `sync` is the
  point that plays now: its `start` by default, its `end`, or one it names (`Foley.whoosh`'s
  `"peak"`), so a whoosh played at the start of a shot with `sync: "peak"` peaks on the cut: it's
  loudest on the cut's frame.
  `offset` moves it later, or earlier when negative. `trimStart` plays it from partway in, a song
  from its chorus. **A sound isn't cut at its shot's end**: a whoosh across a cut, a sound that
  leads the next shot in (a J-cut) or trails one out (an L-cut), a reverb tail, a riser into the
  next shot need nothing but the moment they start.
- **`Sound.loop(sound, { role or through, rate, gain, pan, fadeIn, fadeOut, filters })`** repeats until its Scope
  closes: its shot's, or the film's when it starts outside every shot, as a score's bed does.
- **A placement's place in the mix**, the same on `Sound.play`, `Sound.loop`, `Footage.play` and
  `say`: `gain` (1 as it is, 0 none), `pan` (-1 left, 1 right, 0 the middle), `fadeIn` and
  `fadeOut` (`"0.5 seconds"` or `{ over, easing }`, before its filters, so a tail rings out), and
  `filters`. `gain` and `pan` may be **envelopes**, points `[at, value, easing?]` counted from
  where it starts, held before the first and after the last, a gain moving in decibels. Put a
  point **at a point by name** rather than a Duration when it belongs to the sound: `"start"`,
  `"end"`, or one the sound names, as a whoosh's `"peak"`; a line's and a clip's `"start"` and
  `"end"`. Then a longer sound, another `rate` or a line's new take keeps it on the sound: a car
  going by is `pan: [["start", -1], ["end", 1, "easeInOut"]]`. A Duration is words,
  `"1 second"`: a bare number doesn't compile. A sound stopped early, or a loop whose Scope
  closes, fades out from the stop over `fadeOut`, ringing past it; a fade out ends by the film's
  end at the latest, so a score playing to the end is heard fading. `rate` plays a sound faster or
  slower, pitch following; `trimStart` and its points count in its own time. `role` sends it out
  as another role than its own; `through` sends it through a group instead, one or the other.
- **`Foley`, corte's catalog of sound effects**, synthesized, nothing to license, each a function
  of its options: the hits and clicks `Foley.impact()`, `chop`, `clack`, `click`, `snip`, `pop`,
  `shing`, `zap`, `powerDown`, each with a `rate`, as a tape's (2 an octave up and half as long), and
  `kaching({ rate, strikes })`, `whoosh({ length })` with its `peak`, `riser({ length })`,
  `chime({ notes })`, `sweep({ from, to, length })`. Each is made with `Sound.make` from the public
  API: when its options aren't enough, copy it from its source and change it.
- **Sounds of your own:** `Sound.synth(name, { length, points, render: (age, noise) => sample })`
  from a sample at each age in seconds; `Sound.fromSamples(name, { sampleRate, channels: [left, right], role, points })`
  from samples in hand, as a score computed whole; `Sound.make(name, { args }, (args) => …)` for a
  kind that differs by a value, a tick at each pitch. Points are named moments in it,
  `points: { hit: "20 millis" }`, which `sync` takes and the type checker checks. **A film finds
  each sound by its name**, so make each once, as a value, and give each its own name.
- **Sound files:** `Assets.sound(name, file, { role, points })`, declared in the film's
  `assets.sounds` and decoded when the assets load: a track, a recording, an effect from a library,
  anything FFmpeg reads. Make each once, as a value, and declare that one. A recording plays as a
  sound, not a line: it isn't captioned.
- **Footage, a video's picture and its sound together:** `Footage.play(Demo, { from, to, rate, gain })`
  plays a clip of an `Assets.video` declared in `assets.videos`, from now, and returns a
  `Footage.Clip` (`{ video, start, end, from, rate }`) with `stop`, `ended` and `at`. The shot returns it as a
  prop, typed `Footage.Clip`, and the view draws it with `h.video.clip(clip, h.reads.time)`:
  never compute the clip's time in the view, never `Sound.play` the same file for its sound, or a
  changed trim desyncs them. Hold the shot for it with `yield* Film.until(clip.end)`, or with
  `yield* clip.ended` when it may be stopped. See "Footage" below.
- **Roles:** `effects` (the default), `music`, `ambience` and `dialogue`. Music and ambience duck
  under dialogue, and every role sums on the `"master"`.
- **Groups:** `const Church = Mix.group("Church", { role: "music", gain?, pan?, filters? })`, made
  once, as a value: a sound, a clip, a voice or a line goes `through: Church`, is summed there with
  the rest, through its filters, gain and pan, and goes out as the group's role. One reverb on a
  group is one room for all of it; a `"dialogue"` group makes what goes through it dialogue. A
  strip's own gain, pan and filters are numbers (a filter whose knob moves is refused: move it with
  `Mix.insert`). Two groups of one name fail the layout.
- **Changes** to a role, a group, a voice's class or the master, as a fader's automation: `Mix.fade(target, { to, over?,
  easing?, release? })` sets its gain, `Mix.pan(target, { to, … })` its pan, `Mix.insert(target,
  filters)` puts filters on its sum. Each lasts while the effect piped into it runs:
  `Narrator.say("…").pipe(Mix.fade("effects", { to: 0.4, over: "0.2 seconds", release: "0.3 seconds" }))`.
  `yield* Mix.fade(...)` doesn't compile. `Mix.fadeScoped`, `panScoped`, `insertScoped` last until
  their Scope closes (a shot's: its cut) or their `stop`, and return `{ start, stop }`; to end one in
  a later shot, make it in `Scope.fork(yield* Effect.scope)` given with `Scope.provide` and close it
  there. The latest lasting change wins, and `to` is a value, not a share of what's in force; when it
  ends the value goes back over `release` (words, or `{ over, easing }`) to what's
  in force: a group's or a voice's own gain and pan, a role's 1 and the middle. Inserts stack and
  ring on past their end. A nest's groups and voices are its own: change a voice's lines in a nest
  inside the nest. A change that changes nothing (nothing going through its group or voice, too) is a warning;
  `corte timeline` lists every change with its frames.
- **A picture that follows the sound**: `Mix.listen(of, { hz })` in the timeline listens to
  `"mix"` (the soundtrack, ducked and limited), a role (`"music"`), a voice's class (`Narrator`),
  what `Sound.play` or `Sound.loop` returned (that placement) or what `Footage.play` returned
  (that clip's sound: a video's, or a nest's whole mix; a nest's lines aren't heard by their voice
  in the film), each as it goes into the mix; `hz: { from: 30, to: 150 }` hears only
  the kick. It returns a `Mix.Listening`: return it in the shot's props, typed `Mix.Listening`, and
  read it in the view with the cut, `reads: { cut: Cut.Cut }`:
  `Cut.level(cut, music, now.at, { relative: true })` (0 at the listening's quiet, 1 at its loud,
  whatever its gain; without `relative`, dBFS: a full-scale sine 0, silence −120),
  `Cut.spectrum(cut, music, now.at, { bands: 32, relative: true })` (per band, low first, 1 to 64),
  `Cut.waveform(cut, sound, now.at, { over: "2 seconds", points: 200 })` (`{ min, max }` slices,
  −1 to 1, oldest first) and `Cut.onset(cut, bass, now.at)` (`{ from, to }`, the last hit and the
  next, `to` left out after the last: a flash for three frames from each kick is
  `Option.exists(Cut.onset(cut, bass, now.at), (on) => Video.since(now, on.from) < 3)`). Each
  is an `Option`, none for a listening the cut doesn't have. **Read `relative` by default**: the
  picture then survives the mix being turned up or down. Read dBFS only for a picture that should
  follow the level as heard (a meter), mapped with `Animation.interpolate(db, [[-40, 0], [-10, 1]])`
  from the range `corte listen` gives, never guessed. Never compute a level from samples in a view,
  or hard-code a beat the music already has. In the timeline, `yield* track.onsets({ hz })` gives
  where a placement's own hits fall in the film, `hz` as the film plays it, to cut on them:
  `Film.until(kick)`. The film analyses only what it listens to, once, when
  it's prepared.
- **Filters** on a sound or a line, in order: the primitives `Mix.highpass(hertz)`,
  `Mix.lowpass(hertz)`, `Mix.eq({ frequency, gain, width })`, `Mix.lowShelf({ frequency, gain })`,
  `Mix.highShelf({ frequency, gain })`, `Mix.drive(amount)`, `Mix.crush({ bits, sampleRate })`,
  `Mix.compress(amount)`, `Mix.gate({ threshold, release })` (dB), `Mix.limit(ceiling)` (dB),
  `Mix.loudness(lufs)`, `Mix.chorus({ depth, frequency, wet })`, `Mix.phaser({ depth, frequency })`,
  `Mix.width(amount)` (0 one channel, 1 as is, 2 wider; one channel stays one),
  `Mix.echo({ delay, decay, spread })`,
  `Mix.reverb({ tail, wet })`, `Mix.pitch(semitones)`, `Mix.tremolo({ frequency, depth })`. Every
  number but a loudness may be an envelope, as a gain is, its points at the sound's own by name:
  `Mix.lowpass([["start", 400], ["peak", 12_000, "easeIn"]])` opens up to the hit; frequencies
  move by octaves. Lengths of time (`delay`, `tail`, `release`) are words. `wet` is the effect's
  share at equal power. A sound's own fades come before its filters (a `loudness` measures them);
  `gain` after, and a role's changes after its sum. And **`Futz`**,
  a catalog of chains of them, each a function of its options: devices `telephone`, `radio`,
  `megaphone`, `walkieTalkie`, `stadium` (`{ grit }` or `{ tail, wet }`); spaces `room`, `hall`,
  `cathedral`, `cave`, `nextRoom`, `underwater`; characters `monster({ semitones })`, `chipmunk`,
  `robot({ bits })`, `ghost`. `filters: Futz.radio()`, two in a row
  `[...Futz.telephone(), ...Futz.hall()]`, or a chain of your own when none fits.
- **Voices** are roles, each a class, as an Effect service is:
  `class Narrator extends Speech.Voice<Narrator>()("film/Narrator", { speaker: "NARRATOR" }) {}`.
  The film casts each once, in `Composition.provide`:
  `Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.95 }))`. A voice that
  isn't cast stays in the film's type, and `Composition.entry` doesn't compile. A voice's class is
  a strip: `Speech.Voice<Pilot>()("film/Pilot", { gain, pan, filters, through: Radio })` sets every
  line it says, `through` a `"dialogue"` group only, and `Mix.fade(Pilot, { to })` changes it.
  `Narrator.say(text, { wait, speed, caption, gain, pan, fadeIn, fadeOut, filters, through })` waits until the line is said and
  returns `{ start, end, stop, ended }`; with `wait: false` it goes on at once. Keep `{ start, end }` for
  a view's props (a Schema of two `Moment.Moment`s): `stop` isn't data.
- **Placed, and where it ended.** A line's or a sound's `start`, `end` and points are where it was
  placed, and `stop` doesn't change them: a line stopped at 1 s still has the `end` its take gave
  it, and a view drawn from them doesn't follow a `stop` made later. `yield* line.ended` waits for
  the line to end, at its `end` or where `stop` cuts it from any part of the timeline, and returns
  where, as `Fiber.await` waits for a fiber: wait on a line that a forked cue may stop with it.
  `yield* track.heard("drop")` waits for a sound's point to be heard and returns its moment, or
  `Option.none()` as soon as it won't be, trimmed off or stopped before it. Stopping one again
  changes nothing; stopping a sound before it starts plays none of it. A cut line's caption shows whole until the cut: give it a `caption` of the words
  heard if they matter. Each take is said on this
  machine, cached by its text and settings, trimmed of silence, and captioned with its text unless
  `caption` says otherwise (`false` for none). A line's length is known once it's said, so the
  layout runs the timeline again with its takes.
- **An engine of your own**, a cloud voice or takes recorded elsewhere, casts a voice the same way:
  `Narrator.toLayer({ language: "en", speak: (lines) => … })`, an Effect that gives one WAV for
  each line, in order. `Speech.wav({ sampleRate, channels })` writes one from samples, as `Sound.fromSamples` takes them.
  Without more, it's asked for its lines every layout: wrap it in `Speech.cached("service/model/voice", engine)`
  (an engine or an Effect that builds one) and its takes are kept in corte's cache by that id, the
  text, speed and intensity. Change the id when the engine would say a line differently.
- **ElevenLabs**: `Villain.toLayer(ElevenLabs.voice("voice-id", { model: "eleven_v3", language: "es", intensity: 1.2 }))`,
  acting an intensity (0 steady, 1 the voice's own, 2 loose and stylized) and keeping every take;
  new lines need `ELEVENLABS_API_KEY`, kept ones don't. `eleven_v3`/`eleven_v4` read audio tags
  such as `[whispers]` in the text: give the line a `caption` without them.
- **A voice that acts** declares it: `Speech.Voice<Villain>()("film/Villain", { acts: ["intensity"] })`.
  Its lines take `intensity`, 0 flat, 1 the voice's own, 2 the most (a shout):
  `Villain.say("Every one of you will die.", { intensity: 2 })`. Only a cast that acts it plays
  it: an engine of your own lists `acts: ["intensity"]` and reads `line.intensity`; casting one
  that can't is a type error at `toLayer`, `"this cast cannot act": "intensity"`. Of the
  installed models, `chatterbox` acts it: `Villain.toLayer(Speech.model("chatterbox", { language: "es", intensity: 1.2 }))`,
  the cast's for every line, a line's own winning. A voice without `acts` takes no `intensity`.
- **A voice copied from a recording**: `chatterbox` takes `voice: new URL("./villain.wav", import.meta.url)`,
  a few seconds of a WAV, and speaks in that voice; recorded again, its lines are said again. Only a
  voice you have the right to use.

| Model | Speaks | Voices |
|---|---|---|
| `supertonic-3` | 31 languages, `language: "es"`, `"fr"`, `"de"`, `"pt"`, `"ja"`, … | `F1`–`F5`, `M1`–`M5` |
| `kokoro` | English (US `af_*`, `am_*`; UK `bf_*`, `bm_*`) | `af_heart`, `af_bella`, `af_nova`, `am_michael`, `am_puck`, `bm_george`, `bm_fable`, … |
| `kitten-nano` | English, the lightest | `Bella`, `Luna`, `Rosie`, `Kiki`, `Jasper`, `Bruno`, `Hugo`, `Leo` |
| `chatterbox` | 19 languages (`ar da de el en es fi fr hi it ms nl no pl pt ru sv sw tr`); acts `intensity`; no `speed` | `default`, or a WAV's file URL to copy |

  Install once with `corte install speech supertonic-3 kokoro kitten-nano` and add the runtimes to
  the project: `bun add onnxruntime-node phonemizer` (Kokoro and Kitten need `phonemizer`;
  Chatterbox, a 1.6 GB download, needs `@huggingface/tokenizers` and says a second in three to
  five).
  Supertonic's license asks you to say the voice is machine-generated, in the credits for
  example, and to impersonate no one.
- **Captions** come from the lines, under each voice's `speaker`. Burn them in with
  `captions: { linger: "0.4 seconds", draw: Captions.box({ fontSize, fill, speakerFill, font, background, opacity, bottom, x, maxWidth, speaker }) }`
  (`x` centers them off the middle, as vertical video's safe area wants),
  or draw your own with `draw: Captions.view(Caption)`, a view whose props are
  `{ caption: Captions.Active }`, with `text`, `speaker`, `age` and `remaining` frames; one with
  props of its own maps the caption to them, `Captions.view(Caption, (caption) => ({ caption, size }))`.
  A caption reads what a shot's view reads, `Video.Time`, `Video.Fonts`, `Video.Size` and `Cut.Cut`, and nothing
  else. Its `Video.Time` is the film's, `frame` counted from the film's start. To style it by the
  shot it's over: `Option.exists(Cut.at(h.reads.cut, h.reads.time.at), Cut.is(Night))`, or
  `Cut.isAnyOf([Efecto, Bit])` for several views; `Video.since(now, shot.start)` counts the frames
  since the cut. Over a transition the shot changes on the cut's frame, halfway through it.
  `corte captions Film.ts --output film.srt` writes them as SRT or VTT; in a script,
  `Captions.toSrt(prepared.captions, prepared.video.fps)` and `Captions.toVtt` give the text.
- `Movie.soundtrack(prepared, { output })` writes the mixed sound alone, as a WAV. `loudness: -14`,
  there and on `Movie.render` and `Movie.listen`, delivers it at that integrated loudness in LUFS,
  measured over the whole film, turned before the limiter, and up no further than 3 dB of limiting.
  `corte render Film.ts --output out/mix.wav` does the same from the command, no frame drawn.
- A script that prepares a composition with `Space` or `Pixels.shader` in it provides
  `Pixels.Gpu.layer` beside `BunServices.layer`; the `corte` command provides it already.

## Footage

```ts
import { Assets, Film, Footage, Video } from "corte-video"
import { Effect, Schema } from "effect"

const Demo = Assets.video("Demo", new URL("./demo.mp4", import.meta.url)) // in assets.videos

const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip, title: Schema.String }),
  reads: { time: Video.Time },
  view: (h, { clip, title }) =>
    h.group(
      h.video.clip(clip, h.reads.time).geometry({ width: "fill", height: "fill" }),
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ padding: 80, align: { x: "start", y: "end" } })
        .children(h.label.style({ fontSize: 64 }).children(title)),
    ),
})

export const demo = Effect.gen(function* () {
  yield* Film.shot(Screen, Effect.gen(function* () {
    const clip = yield* Footage.play(Demo, { from: "2 seconds", to: "5 seconds" }) // 3 s as shot
    yield* Film.until(clip.end)
    return { clip, title: "Sign in" }
  }))
  yield* Film.shot(Screen, Effect.gen(function* () {
    // 2 s of film, 4 s of video: twice as fast, and silent.
    const clip = yield* Footage.play(Demo, { from: "12 seconds", length: "2 seconds", rate: 2, gain: 0 })
    yield* Film.until(clip.end)
    return { clip, title: "Export" }
  }), { key: "export" })
})
```

- **One mapping.** The clip's picture and its sound follow the same values: change a trim or
  put a shot before it, and both move. A whole frame of the video is seen on the frame its sound
  is heard in.
- **`from`/`to`** are the video's in and out points; **`length`** is how long it plays in the film
  instead of `to` (both don't compile). Without them, the whole video. Each is a `Footage.Span`, in
  words or a `Duration` (`"2.5 seconds"`): a bare number doesn't compile, since Effect reads it as
  milliseconds.
- **`clip.at("15.2 seconds")`** is the film's moment the video's 15.2 s is placed at: wait for it
  (`yield* Film.until(clip.at(...))`) to time a callout to what happens in the recording, and a
  changed trim or rate keeps it there. `corte find screen.mp4 --text "Allow once"` gives that time.
- **`rate`** from 0.1 to 10: its sound goes as fast and its **pitch follows** (an octave up at 2),
  as a tape's does; mute it with `gain: 0` if that's not wanted.
- **`role`, `gain`, `pan`, `fadeIn`, `fadeOut`, `filters`** for its sound, as `Sound.play`'s;
  effects by default. A nest's clip plays the nest's own mix, a stem for each role, through its own. A video
  without sound plays silent: `(yield* Assets.info(Demo)).sound` says whether it has one.
- **It lasts for its Scope:** a shot that ends before the clip cuts its sound there too. `stop`
  cuts its sound and ends `ended`; `start` and `end` stay where it was placed, so a view drawn from
  them holds the picture to `end`: end the shot at the stop (`yield* clip.ended`). `corte check`
  warns of a picture played on after its sound was stopped (`footage_silent`), and of a clip heard
  that no frame draws (`footage_unseen`): a recording's sound alone is `Assets.sound` with
  `Sound.play`, and a picture without its sound is a clip with `gain: 0`.
- **After `.clip(...)`, the view gives no `.time(...)` or `.source(...)`:** they don't compile, as
  the clip's mapping is what its sound follows. A frame of a video the view times itself is
  `h.video.source(Demo).time(seconds)`, without `clip`, and it plays no sound.
- **Before its start and past its end** the view holds its first and last frame, as over a
  transition.
- **Its sound goes by the video's name:** a sound of the film named as the video fails the layout
  with `DuplicateNameError`; play the video's sound with `Footage.play` alone.
- Out of scope today: freeze, loop, reverse, speed ramps, keeping the pitch at other rates, and
  playing its sound apart from its picture.

## Pixels and 3D

- `Pixels.source(name, { params: Schema, draw: ({ width, height, rgba }, params, inputs) => void })`
  draws straight RGBA. Bind it to its name, as Effect UI binds its definitions:
  `const Bend = Pixels.source("Bend", …)`. Names are unique in a composition, so a source that
  leaves its film takes the film as a prefix, as Effect UI's `"notes/SaveNote"` does:
  `Space.source("cubo/World", …)`. Declare it in `assets.sources`, show it with
  `h.pixels.source(Source.with(params)).geometry({ width: "fill", height: "fill" }).style({ resolution, sampling })`. `draw`
  must be pure; pass the frame (or seconds) as a param for pixels that move. A slow `draw` runs on
  `corte render`'s threads, each loading the film's file again, so it reads only its canvas, params
  and inputs (a seed picked at load with `Math.random()` differs per thread: use
  `Animation.random(seed, …keys)` with the seed as a param); `--json` counts its frames there in
  `sourcesOnThreads`. `prepare` instead of `draw` (drawn on the render's own thread) reads files once a preparation, and may read a service of the film's own (the
  composition then needs it, for `Composition.provide`) or hold a resource with
  `Effect.acquireRelease` until the preparation closes. `resolution` (a share of the pixels, such as 0.5) makes a costly
  source affordable while you iterate, and `sampling: "pixelated"` keeps its pixels square.
- **A filter of your own: `Pixels.filter`.** Written like a source, declared in `assets.sources`,
  run in a layer's `filters` with `Own.with(params)` among corte's own. `draw: (canvas, params,
  layer) => void`: `canvas` starts as a copy of the layer; write what changes and read neighbours
  from `layer`. The canvas is what the frame shows of the layer, so measure from `canvas.box`
  (the layer's box in these pixels, which can start before the canvas) in units of `canvas.scale`,
  never from `width / 2`, and the effect stays on the layer as it moves. A filter that reads around
  a pixel says how far with `reach: (params) => units`. A source isn't a filter: its `with` doesn't
  fit a layer's `filters`.
- **A shader over any scene: `Pixels.shader`.** A fragment shader in WGSL on the GPU, declared
  and shown like any source. A source's `inputs` are the `h.texture` children of its `h.pixels`,
  each drawn to RGBA first, so a shader can bend whatever a shot draws: fold it into a
  kaleidoscope, swirl it, ripple it, split its colors, recolor it by brightness, or draw from
  nothing (noise, fields, raymarched shapes). This is how the trip in the corte repository's
  `examples/turbina` (`shaders.ts`, `look.ts`) works:

```ts
import { Pixels, Video } from "corte-video"
import { Effect, Schema } from "effect"

const Bend = Pixels.shader("Bend", {
  // The uniform struct: numbers are f32, tuples of 2 to 4 numbers vec2f to vec4f, colors vec3f.
  params: Schema.Struct({
    t: Schema.Finite,
    swirl: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(1))), // may be left out
  }),
  inputs: ["in"],
  wgsl: `fn shade(uv: vec2f) -> vec4f {
    let aspect = vec2f(canvas.size.x / canvas.size.y, 1.0);
    let p = (uv - 0.5) * aspect;
    let turn = params.swirl * length(p) + params.t;
    let q = vec2f(p.x * cos(turn) - p.y * sin(turn), p.x * sin(turn) + p.y * cos(turn));
    return sample(in, q / aspect + 0.5);
  }`,
})

// In a shot: draw the scene into the texture "in", and the shader bends it.
export const Swirl = Video.view({
  name: "Swirl",
  reads: { time: Video.Time },
  view: (h) =>
    h.pixels
      .source(Bend.with({ t: h.reads.time.frame / 30, swirl: 1.5 }))
      .geometry({ width: "fill", height: "fill" })
      .children(
        h.texture
          .name("in")
          .geometry({ width: 1920, height: 1080 })
          .children(h.label.geometry({ align: "center" }).style({ fontSize: 240, fill: "#FFFAED" }).children("SWIRL")),
      ),
})
```

  `shade(uv)` gets `uv` from 0 to 1 from the top left and returns straight RGBA from 0 to 1. It
  reads `params.<name>`, `canvas.size` in pixels, and each input by name: `sample(in, uv)` reads
  smoothly (clamped at the edges; mirror or wrap `uv` yourself), `textureLoad` exactly, and
  `bilinear` and `nearest` are samplers. `with` takes the params as the Schema's `make` does: a
  field with a constructor default may be left out, an optional one is 0 in the shader. A compile
  error fails the source with the line in `wgsl`. It's still pure: pass the time as a param, no
  state carries between frames. It runs where `Space` does (macOS, Linux, Windows) and
  costs about 3 ms a 1080p frame; the input's own drawing usually costs more. Keep a
  `Pixels.source` on the CPU for what isn't a pixel at a time (sorting a column) or needs doubles
  (a deep fractal zoom).
- `Space.source(name, { meshes, textures, normalMaps })` is a 3D world drawn on the GPU (native addon,
  macOS, Linux and Windows). Meshes: `Space.box({ width, height, depth, radius })`,
  `plane({ width, height, repeat })`, `sphere`, `cylinder`, `lathe({ profile })`,
  `extrude({ shape, depth })`, `tube({ points, radius, segments, up, closed, caps, repeat })`,
  `sweep({ points, shape, scale, ... })`, `combine(parts)` (each part may have its own
  `material`, and a `name` that a thing's `materials` reach it by), `text(text, { font, depth })`,
  `file(url, { size })` for OBJ, glTF and GLB (skins, animation clips and each part's material
  included, metal and roughness textures read pixel by pixel, normal maps and their `scale` too;
  a thing's `material` goes over the
  file's, field by field, and its `materials` over the parts of one name, as the file names its
  materials: `materials: { Tires: { roughness: 1 } }`; a name the model lacks fails, listing the
  names it has);
  `Space.read(file)` reads one into a `Mesh` for your own code, sized as the source sizes it.
- `Space.tube` is one mesh along any path of 3D points, with no joints: rails, cables, rope, a
  horn (`radius: (along) => 0.3 * (1 - along)` tapers it, `along` 0 to 1 by length, so the taper
  holds however many points the path has), a neck; `closed: true` for a loop of track. It sits
  where its points are; give a curve many points, since three make an elbow. Frames go by
  parallel transport, so it never flips; the texture's u runs round it and v along it.
  `Space.tube({ points: Array.from({ length: 181 }, (_, i) => [Math.cos(i * Math.PI / 30), i / 120, Math.sin(i * Math.PI / 30)]), radius: 0.05 })`
  is three turns of a spring. `Space.sweep` carries any polygon the same way, sharp where it
  turns more than 30°, as `extrude` is, and smooth elsewhere (repeat a point to make any corner
  sharp): an I-section rail, a beam.
  Textures: RGBA from code, or `Space.image(url, { sampling })`. Normal maps go apart, in
  `normalMaps` (their pixels are directions, read as numbers, not colors): a thing's
  `normalMap: "grain"` lays one by its texture coordinates, as `texture` does, for leather, weave,
  scratches or brushed metal without the triangles, or names an `h.texture` drawn every frame for
  moving relief (ripples); red tilts toward the picture's right, green toward its top (take
  `_NormalGL` maps; a DirectX one silently shows dents for bumps: flip its green with
  `-vf lutrgb=g=negval`), `#8080FF` is flat, and `material.normalScale` (1 by default, 0 flat)
  says how much. It shades, it doesn't move outlines, shadows or a clear coat. Tangents are made as MikkTSpace
  does unless the mesh holds its own `tangents`. A thing's `mesh` is one of the
  source's keys, checked by the compiler; a world or a thing built in a helper is typed
  `Space.World<Space.MeshName<typeof Stage>>`, or by only the names it uses,
  `Space.Thing<"cow">`, which fits every source with a `cow`. A plain `Space.World`, or a helper
  left to infer `mesh: string`, names any mesh, which `Stage.with` refuses. A helper for any 3D
  source is generic: `<N extends string, P extends string>(source: Pixels.Source<Space.World<N, P> | Space.Exposures<N, P>, Pixels.Gpu>)`.
  Meshes made in a loop go in a record typed by its keys, `Record<"c" | "o", Space.Mesh>`: one
  typed `Record<string, Space.Mesh>` loses its names when it's spread into `meshes`, and no
  thing can name them. Textures, normal maps and animation clips stay strings, checked when a frame draws.
- Each frame passes a `World`: `camera` (`position`, `target`, `up`, `projection`:
  `{ kind: "perspective", fov }` or `{ kind: "orthographic", height }`, `focus: { blur }`; a
  camera needs its `projection`), `light` (`direction`, `color`, `ambient`, `sky`, `ground`,
  `shadow: { softness }`), `things`
  (each `{ mesh, position, rotation, scale, color, texture, normalMap, material, materials, animation: { clip, time }, shadow }`,
  `mesh` and `color` required, or a group with `things`), `lights` (`point`, `spot`), `sky`, `background`, `antialias`, `fog`,
  `occlusion`, `bloom`, `outline`, `rays`, `tone`, `exposure`.
- A sky says its `kind`: `{ kind: "gradient", zenith, horizon, ground, sun }`, or
  `{ kind: "panorama", panorama }`, one of the source's `panoramas` by name (another doesn't
  compile): an equirectangular HDR or EXR read with `Space.image` (Poly Haven's HDRIs), or a
  `Space.Panorama` of linear light made in code, twice as wide as it's high. A panorama lights
  things from everywhere at its own `strength` (which brightens it where it's drawn too), so a
  light's `ambient`, `sky` and `ground` are refused under it; it shows sharp in chrome and soft in
  rough things, turns with `rotation` (turn by seconds, `frame / fps`, not by frames), is drawn
  `blur`red behind the world, and without a `light` there's no sun: add one toward the panorama's
  sun for shadows, and turn it with the panorama. A panorama can't change while the film plays;
  show another one. `shown: false` keeps its light and draws the `background` (or nothing)
  instead; a shown sky with a `background` is an error that says so. A world typed apart from
  `with` names them: `Space.World<Space.MeshName<typeof S>, Space.PanoramaName<typeof S>>`.
  For a product shot, a studio HDRI and `tone: "neutral"` do more than any number of lamps.
- Color: Space lights in linear light, as Blender and three.js do. Every color and texture is
  sRGB, decoded, lit, and encoded back, so `background` and `unlit` things show exactly as named.
  Half the light shows as `#BCBCBC`, not `#808080`, so `ambient` (0.07 by default, `#4B4B4B` on
  white) and bloom's `threshold` are light: 0.2 already shows as `#7C7C7C`.
  Light past white clips; `tone: "agx"` (cinematic, Blender's; white shows as `#CACACA`, so pair it
  with `exposure`, in stops: 1 doubles the light) or `"neutral"` (keeps hues, white shows as
  `#F0F0F0`, deepens the darks, Khronos's) rolls it off, the background and unlit things included.
- Turning: a thing is scaled, then turned, then moved. `rotation` is degrees round x first, then
  y, then z, each round the world's (or its group's) axes, counterclockwise seen from the axis's
  positive end: round x carries +y toward +z (the front nods down), round y +z toward +x, round z
  +x toward +y (counterclockwise in the picture). +y is up and a mesh's front is +z (planes, text,
  glTF models), so a camera on +z sees an unturned thing face it with +x to the right, and
  `[0, 90, 0]` turns it to face +x. Don't guess degrees to face something: give the thing or
  group a `target`, a point of the world (not of its group), and its front (+z) faces it wherever
  its group carries it, its top (+y) toward `up`, a world direction, +y by default (roll it by
  turning `up`; facing straight up it lies on its back, straight down on its face). Its own
  `rotation` turns it first: `{ mesh: "cone", rotation: [90, 0, 0], target: mark }` points a cone's
  tip (+y) at the mark. Animate a look by moving the target, never by easing degrees.
  `Space.along(direction)` stands +y along a direction in the group's axes, without spinning it;
  `{ mesh: "rod", ...Space.between(a, b, 0.1) }` on `Space.cylinder()` is a rod from `a` to `b`,
  0.1 thick. Check a placement with `Space.placement([group, thing])(point)`.
- Materials: `{ roughness, metalness, coat, emission, opacity, toon }`: chrome is
  `{ roughness: 0.15, metalness: 1 }`, glass `{ roughness: 0.05, opacity: 0.2 }`, car paint
  `{ roughness: 0.5, metalness: 0.8, coat: {} }` (a clear coat over the base, with its own
  `roughness` and `strength`), neon `{ emission: 4 }` with `bloom`, cel shading `{ toon: 3 }`
  with `outline`.
- `Space.shutter({ samples, open }, (offset) => worldAt(frame + offset))` is motion blur.
- `Space.project(camera, box, point)` gives where a 3D point lands in the picture, to pin sharp
  labels and captions to 3D things. It is `undefined` behind a perspective camera.
- A 3D world with `antialias: false` inside
  `h.layer.style({ resolution: 1 / 3, sampling: "pixelated", filters: [Scene.Filter.Dither({ palette })] })`
  is a 1-bit or Game Boy world, with sharp text outside the layer: its edges step like the pixels around them.

## The moment and marks

Every shot's view sits under `Video.Time`, which shares the **moment** with the tree below it, as
Effect UI shared state, a `Video.Now`: `frame` (from the shot's start), `durationInFrames` (the
shot's), `fps`, and `at`, the same instant in the whole film, a `Moment`. A view lists it in
`reads` and takes no frame prop.

A `Moment` is a point in the film in flicks, an integer that every common frame and sample rate
divides, so a frame and a sound at the same moment agree exactly. It's an opaque value, as
`DateTime` is, never a number, so it can't be passed where frames or milliseconds go. Read it with
the `Moment` module: `Moment.toFrame(now.at, now.fps)` is the film's frame, `Moment.toSeconds(now.at)`
its seconds, `Moment.progress(now.at, { from, to, easing })` how far a motion between two moments
has gone, `Moment.distance(a, b)` the `Duration` from `a` to `b` (negative when `b` comes first),
and `Moment.add`, `subtract`, `isGreaterThanOrEqualTo` and the rest compare and move them:
`Moment.between(now.at, { minimum: line.start, maximum: line.end })` is whether it's in a span,
`Moment.min`, `max` and `clamp` keep the earlier, the later, or a moment within two.

**Marks** are the moments a script returns for its shot's picture to key to: `Film.now` at a hit,
a line's `{ start, end }`. The view takes them as props and counts from them, so a line said later
moves the picture with it:

```ts
import { Animation, Moment, Video } from "corte-video"
import { Schema } from "effect"

const Said = Schema.Struct({ start: Moment.Moment, end: Moment.Moment })

export const Reveal = Video.view({
  name: "Reveal",
  props: Schema.Struct({ slam: Moment.Moment, line: Said }),
  reads: { time: Video.Time },
  view: (h, { slam, line }) => {
    const now = h.reads.time
    const pop = Animation.spring({ frame: Video.since(now, slam), fps: now.fps, damping: 12 }) // from the hit on
    const read = Moment.progress(now.at, { from: line.start, to: line.end }) // through the line
    return h.group(
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 120, fill: "#FFFAED", transform: { scale: pop } })
        .children("THERE"),
      // Along the bottom, as far as the line has been said.
      h.rect.geometry({ align: { x: "start", y: "end" }, width: `${100 * read}%`, height: 20 }).style({ fill: "#FFFAED" }),
    )
  },
})
```

- `Video.since(now, mark)` is the frames since the frame a mark falls in: 0 on the frame the hit is
  heard in, below 0 before it. `Animation.spring` holds its `from` until its frame passes 0, and
  `Animation.progress` clamps, so a motion keyed to a mark waits for it with no `if`.
- `Video.during(h, { key, from, durationInFrames }, (now) => ...)` is a window, as Remotion's
  `<Sequence from>`: it draws only inside its frames (from the shot's start), and there its moment
  counts from `from`. On marks, `from` and `until` take the moments themselves:
  `Video.during(h, { from: line.start, until: line.end }, (now) => ...)` is open on every frame
  the line is heard in, as its caption is, from the one it starts in. Components inside read the
  window's moment. Windows nest; two that open and last alike need a `key` each.
- **Read the moment once, as `now`, and call each window's moment `now` too.** Inside a window,
  `now` is then the window's; `h.reads.time` is still the view's, so don't read it there.
- Helpers take the moment as an argument, `(h, now: Video.Now) => …`, and can open windows of
  their own.
- **The cut** is the film laid out, `reads: { cut: Cut.Cut }`: `Cut.beat(h.reads.cut, now.at)` is
  where the moment falls on the beat, a beat whose line falls in the frame counted from that frame, an `Option` of `{ index, bar, beat, phase, from, to, bpm }`, `phase`
  from 0 on the beat to 1 before the next, so a pulse on every beat needs no beat table, and
  `from` and `to` the beat's line and the next as moments, so a flash for three frames from a beat
  is `Option.exists(beat, (on) => on.beat % 2 === 1 && Video.since(now, on.from) < 3)` at any
  tempo, and a beat is a motion, `Moment.progress(now.at, on)`: never work a beat's length out of
  the bpm in a view, or a new tempo means retyping it;
  `Cut.find(cut, View)` finds a shot (next section) and `Cut.at(cut, moment)` the shot on screen
  then, which `Cut.is(View)` tells by its view: `Option.exists(Cut.at(cut, now.at), Cut.is(Night))`.
- **Exact time and the frame it's shown in.** The timeline places everything at exact moments,
  and the mix plays a sound from its exact sample. A picture shows what happens in its frame, so
  `Cut.at`, `Cut.beat`, `Cut.time` and `Film.still`'s `at` read a moment by the frame it falls in:
  at 10 fps a shot that starts at 1.05 s is on screen at 1.00 s, and a beat at 0.667 s has phase 0
  from 0.6 s. For when something happens, compare moments: a placement's `start` and `end`, a
  line's or a sound's, `Film.now` in the timeline, and `corte timeline`'s seconds are exact.
- Rendering a view that reads the moment, or opens a window, with no moment above it doesn't
  type-check. `Film.composition` provides one. To check a shot of your
  film, draw it alone as the film does, `Film.still(yield* Composition.prepare(film), Night, { at:
  "0.5 seconds" })`, half a second into the shot, with nothing rebuilt by hand; `corte frame
  Film.ts --scene Night --at 0.5s` prints the whole frame. `VideoUI.prerender` draws a component on
  its own terms, under shared values you give by key, written in the call or `as const`:
  `{ shared: [[Video.Time, now], [Mood, { hue: 30 }]] }`.

## Frames of the film inside the film

Every frame is a function of its moment, so any shot can draw any other at any moment. That makes
devices that cost a video editor a render pass:

- **A cold open**: the first shot draws a moment from the peak, then the film starts from its
  beginning. Turbina opens this way.
- **A recap or a wall of everything**: one frame tiles earlier shots at their best frames, as
  Cuadro's finale does with every era.
- **A film within the film**: a screen, a TV or a projection shows another shot, live
  (`h.texture` on a 3D screen, or a clipped group in 2D); a film's past eras play inside its
  present.
- **Recursion**: a TV that shows the shot it is in, zooming into itself on a loop.

The cut says where each shot is and what it was drawn with: `Cut.find(h.reads.cut, Hook)` is an
`Option` of `{ key, view, start, end, props }`, the props decoded with the view's own Schema. Draw
it `Video.at` its own moment, so its windows count from its start and not from the shot that draws
it; `Cut.time(h.reads.cut, moment, { shot })` is the moment the film gave it then, an `Option`,
with no frame counted by hand:

```ts
import { Cut, Video } from "corte-video"
import { Option, Schema } from "effect"

// The film's opening shot, and the backdrop the closing one draws it over.
const Hook = Video.view({
  name: "Hook",
  props: Schema.Struct({ title: Schema.String }),
  view: (h, { title }) => h.label.geometry({ align: "center" }).style({ fontSize: 120, fill: "#FFFAED" }).children(title),
})
const Backdrop = (h: Video.H) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#141222" })

export const Landing = Video.view({
  name: "Landing",
  reads: { cut: Cut.Cut },
  view: (h) => {
    const hook = Option.gen(function* () {
      const shot = yield* Cut.find(h.reads.cut, Hook)
      // its first frame; half a second in is Moment.add(shot.start, "0.5 seconds")
      const now = yield* Cut.time(h.reads.cut, shot.start, { shot })
      return Video.at(h, { key: "hook", now }, () => Hook(h, { key: "hook", props: shot.props }))
    })
    return h.group(Backdrop(h), Option.getOrNull(hook))
  },
})
```

A `frame` between two, such as `now.frame / 2`, is slow motion. Something with a timeline of its
own, a reel at 24 fps inside the film, takes a `now` of its own from `Video.makeNow`. The
template's `Landing` calls back to `Hook` like this. `Video.sized(h, { key, width, height }, draw)`
beside `Video.at` lays out what it draws at a size of its own, the one `Video.Size` reads inside:
a split screen of two 960×1080 halves, each laid out for its half.

### Nests: a cut of its own, played as footage

A segment the film plays once at a time, an intro or a recurring bit with other props each time,
needs no nest: it's a function that returns its shots' Effect, called where it plays, and its
sounds, lines and marks move with it when its length changes:

```ts
import { Film, Foley, Sound, Video } from "corte-video"
import { Effect, Schema } from "effect"

const Title = Video.view({
  name: "Title",
  props: Schema.Struct({ title: Schema.String }),
  view: (h, { title }) => h.label.geometry({ align: "center" }).style({ fontSize: 120 }).children(title),
})

const sting = (title: string) => Effect.gen(function* () {
  yield* Sound.play(Foley.whoosh())
  yield* Film.shot(Title, Effect.as(Effect.sleep("1.5 seconds"), { title }), { key: `sting-${title}` })
})

export const acts = Effect.gen(function* () {
  yield* sting("Act one")
  // …
  yield* sting("Act two")
})
```

A nest is for what a function can't do: one edit shown at once in several places, from another in
point, at another rate or at another size. A split screen, a grid, a replay or a picture in a
picture of an edit cut on its own is a nest.
`Film.nest(name, program, { size })` lays `program` out once, as a cut of its own: its own shots,
sounds, lines and fades, from its own zero, at `size`. The film plays it with `Footage.play`, as
often as it likes, each placement with its own `from`, `to`/`length`, `rate`, `gain` and `filters`,
and a view draws each placement with `h.video.clip`:

```ts
import { Film, Footage, Mix, Video } from "corte-video"
import { Effect, Schema } from "effect"

// Stand-ins for the replay's two shots.
const Kick = Video.view({ name: "Kick", view: (h) => h.group })
const Goal = Video.view({ name: "Goal", view: (h) => h.group })

// Two placements of the replay, each in its own half.
const Split = Video.view({
  name: "Split",
  props: Schema.Struct({ left: Footage.Clip, right: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h, { left, right }) =>
    h.group.row().children(
      h.video.clip(left, h.reads.time).geometry({ width: "50%", height: "fill" }),
      h.video.clip(right, h.reads.time).geometry({ width: "50%", height: "fill" }),
    ),
})

export const timeline = Effect.gen(function* () {
  const replay = yield* Film.nest("replay", Effect.gen(function* () {
    yield* Mix.fadeScoped("music", { to: 0.3, over: "0.5 seconds" }) // the nest's own music, in its time
    yield* Film.shot(Kick, Effect.sleep("1 second"), { key: "kick" })
    yield* Film.shot(Goal, Effect.sleep("2 seconds"), { key: "goal" })
  }), { size: { width: 960, height: 540 } })

  yield* Film.shot(Split, Effect.gen(function* () {
    const left = yield* Footage.play(replay)
    const right = yield* Footage.play(replay, { from: "1 second", rate: 0.5, gain: 0 }) // slow, silent
    yield* Film.until(left.end)
    return { left, right }
  }))
})
```

- **The name is required and unique.** It names the nest in `corte timeline`, in warnings
  (`In the nest "replay", …`), in `--nest` and in `Film.still`. No video or sound the film
  declares may share it.
- **Its time is its own.** Its shots aren't the film's: `Cut.find` and `--scene` don't see them.
  A moment it returns or marks is in its own time: `placed.at(mark)` gives the film's.
- **Its sound is mixed once, alone, in its own time,** as a film's is: its groups, voices, fades
  and master's inserts are its own. Each placement plays that mix, a stem for each role, as a clip
  of footage plays a video's sound: from its in point, at its rate (echoes and tremolos faster
  with it), through its gain, pan, fades and filters, each stem out as its role, so the film's
  changes to that role and its ducking take it. It can't wait on the film's marks or tempo: it
  fails with `NestError`.
- **Which of its shots a placement shows:** `Cut.nested(h.reads.cut, clip, h.reads.time)` is
  an `Option` of `{ cut, at }`, the nest's cut and its moment on screen, for `Cut.at`, `Cut.time`
  and `Cut.beat`.
- **Check it alone:** `Film.nestOf(prepared, "replay")` is the nest as a prepared composition of
  its own, at its size and in its own time, with its warnings and captions: `Film.still(replay,
  Goal)` draws one of its shots. Every command takes `--nest replay` for the same
  (`corte frame Film.ts --nest replay --scene goal --at 0.5s`). Asked for a nest's shot on the
  film, the error names the nest.

## The CLI

Run it as `bunx corte <command>` in a project (`bun run corte <command>` inside the corte repo).

| Command | Use it to |
|---|---|
| `corte new <directory> [--template film]` | Create a project and install its dependencies and the `corte` skill: one animated shot in `Film.ts`, or with `--template film` a film of four shots on a tempo map, with scripts that return marks, a narrator, a score on the beat, captions and an animatic (`references/project.md`). The directory must be new. Run the `next` it answers inside it |
| `corte preview Film.ts [--port 3210] [--backend resvg]` | Serve a live preview that redraws on save. Long-running: start it in the background and give the user the URL |
| `corte frame Film.ts --at 45 [--scene Hook] --output out/f.png` | Render one frame to PNG, then look at it. `--at` takes a frame, seconds (`1.6s`) or a timecode (`00:00:01:18`), and the answer names the frame and its timecode |
| `corte frame Film.ts --at 3.05s --focus Hand,Hose --output out/hand.png [--json]` | That frame cropped round the views named, wherever they moved, with a margin, scaled up when small: check a joint or a gap up close without guessing a crop. `--json` gives `views`, each instance on the frame by its view's name, the first node it draws and the box it paints in the frame's pixels, strokes and shadows included, after every transform, off the frame too |
| `corte frame Film.ts --at 2812 --output out/slow.png --measure --json` | Also builds and draws the frame again, warm, three times, and says what the middle run took and what drawing it was made of: compare a slow frame before and after a change |
| `corte frame Card.ts --at 0 --output public/og.jpg [--quality 85]` | A still to ship rather than to look at: `.jpg` (transparency shows black, as in an MP4, and the answer warns) or `.webp` (keeps it), a fraction of the PNG's size; `--json` gives `format` and `bytes`. Look at your own frames as PNG, which loses nothing |
| `corte strip Film.ts [--scene Hook] --frames 0,12,1.5s --output out/s.png` | A labeled contact sheet of chosen frames (up to 24, frames or moments), or `--samples 8` evenly spaced: the fastest review of motion |
| `corte timeline Film.ts [--json]` | Every shot's frame range and transition, every nest it lays out, every sound and line where it plays, at the length it turned out, and warnings (a voice over its own last line, a sound before or past the film) |
| `corte inspect Film.ts --at 120 [--json]` | The scene IR of one frame: positions, sizes and text as the renderer sees them |
| `corte snapshot save Film.ts [--scene Hook] --frames 0,2s [--snapshots dir] [--backend resvg]` | Approve frames: each kept as a PNG in `snapshots/<Film>/`, next to the film, by the shot it's in and its frame there (without `--scene`, the frames are the film's, each given to the shot it falls in), with `manifest.json` saying the size, rate, backend and a digest of `--input`. Saving a frame again approves it as it is now; nothing else does |
| `corte snapshot check Film.ts [--tolerance 0.001] [--diffs out/snapshots/Film] [--json]` | Draws only the approved frames, each at its frame in its shot wherever the shot is now, and answers `counts` and `samples`, each `unchanged`, `changed` (`difference`: `pixels`, the share that differ by more than 2 of 255; `mean`; `max`; `box`, round the change; and `diff`, a picture of approved, now and the change in red), `missing` (`reason`: `shot_gone`, `past_shot_end`, `past_film_end` or `picture_gone`) or `incomparable` (`differs`: size, fps, backend or input). Fails with `snapshot_mismatch` unless every one is unchanged |
| `corte snapshot forget Film.ts [--scene Hook] [--frames 0,30] [--snapshots dir]` | Forget a shot's approved frames, all or those frames of it, or without `--scene` those of a film without named shots: for what was cut or shortened on purpose. A save that fails on any frame writes nothing |
| `corte motion Film.ts --view Ball,Kite [--scene Hook] [--range 1s:3s] [--every 1] [--output out/paths.png] [--json]` | How views move over a run of frames, from where each frame places them, transforms included, and no pixels: per view its `paths`, one an instance seen sample after sample within a shot, each sample's `box`, `center`, `onFrame` and `speed` (px/s), and `events`: `enters` and `exits` (`nowhere`, drawn or not, or `offFrame`) and `jump`, a step, or two in a row, at least six times the longer of the steps either side, so a thing gone for one frame and back is two and an ease, however fast, is none, with `from`, `to`, `pixels` and `around`, that longer step. `cuts` lists where each shot starts, exact however sparse the samples; a cut ends every path rather than jump. With `--every n` an event's `within` gives the frames it happened in and `warnings` says what sparse samples can't see; a path of one step claims no jump. `--output` draws the paths over the run's first frame, jumps in red. A name no frame draws fails with `motion_error` and the views it does draw |
| `corte find screen.mp4 [--text "Allow once"] [--reader pp-ocrv6-tiny] [--changes] [--region 0,0,470,1040] [--json]` | What a video or a picture shows, and when, in its own time and pixels: `frames`, `rate` (`header`, what its header says; `frames`, the rate its frames came at; `steady`), `changes`, each run of changed frames with `start` and `end` (seconds, each frame's own time from the file's start, what `clip.at` and `from` take), `frames`, `share` of the region, `box` and `brightness` before and after; and `text.occurrences`, each place the words show, case, accents and spacing aside, with `line`, all that was read on it, `start`, `end`, `frames`, `box` (the words', not the line's) and `confidence`. Text is read by a PP-OCRv6 reader, in 50 languages, the same on every machine, after `corte install reading`: `pp-ocrv6-medium`, the recommended and most accurate, about 1 s a 1280×720 frame, or `pp-ocrv6-tiny`, three times as fast and misses more of small or compressed text. It reads with the recommended one when it's installed, or `--reader`'s; `text.reader` says which. Without one, `--text` fails with `reader_missing_error` and the command to install it. `warnings` when its header's rate isn't its frames', or its frames came unevenly: then a frame's time is its own, never its number over a rate |
| `corte find Film.ts --footage Screen [--text ...] [--changes] [--region ...] [--scene Hook] [--range 1s:3s] [--backend resvg] [--json]` | The same, on the film's frames that draw the video `Screen`: each occurrence's film `frames` and `box` on the frame, as the film fits, moves and clips it, and each change's first film `frame` showing it and its `box`, with the video's own under `video`. Each is checked on the frames as the film draws them, a text read there and a change in their pixels, so what the film draws over the footage hides it; `frames.drawn` counts the frames drawn to check. Inside a texture a source draws, `texture` instead of a box. A video the film doesn't declare or never draws fails with `footage_not_shown_error` |
| `corte check Film.ts [--safe-area 0.05] [--json]` | Builds and lays out every frame, as a render does, without drawing it, and names each font, image, video, source or filter a frame draws that the assets don't declare, with the frames it's on, each frame that fails to build, and each node resvg couldn't draw. Run it before a render: the render stops at the first of them. Its `picture` findings: `layout_error` and `text_overflow` (errors: a layout that contradicts itself, and text that doesn't fit its box even at its `minFontSize`); `layout_overflow`, `text_cut`, `layout_ignored` and `aspect_lost` (warnings: what a group places past its box or holds past its room, text `maxLines` cut, a setting with no say where it is, an aspect its room couldn't keep); `text_off_frame`, `text_off_safe_area` and `text_off_texture` (warnings: text whose lines hold still past the frame's edge, the safe area's, or the edge of the `h.texture` a source draws it from; one moving across it, as an entrance, isn't reported); `text_missing_glyphs` (warning: characters the font has no glyph for, which draw as an empty box or nothing); `text_without_font` (error: text with no font, in a film that declares none where Google's Inter couldn't be downloaded). Each has its node, text, shot, frames, box and the box it should be within. Its `footage` findings, warnings: `footage_unseen` (a clip `Footage.play` placed is heard and no frame draws its video while it plays: the view never drew it with `h.video.clip`) and `footage_silent` (a clip's sound was stopped and its picture plays on without it in the same shot), each with its video, where its sound plays, its shot and frames. `--safe-area` takes one share for every edge, or four, top,right,bottom,left: `0.15,0.18,0.35,0.11` is what TikTok, Reels and Shorts leave clear at 9:16 |
| `corte render Film.ts --output out/film.mp4 [--scene Hook] [--range 1s:3s] [--silent] [--loudness -14] [--backend resvg] [--concurrency 8] [--processes 4] [--incremental] [--json]` | Export `.mp4` (H.264, no alpha), `.mov` (ProRes 4444, alpha), `.webm` (VP9, alpha) or `.gif`; or `.wav`, the sound alone, mixed as the movie would carry it, no frame drawn. `--range` renders a stretch (of the `--scene` with it), `--silent` leaves the sound out, `--concurrency` sets the frames built at once (one per core by default). `--json` says where the time went, shot by shot in `scenes` (frames, ms a frame to build and to draw, what drawing was made of, cores busy, memory, bitrate), the `slowestFrames` with what they draw, and `findings` with the command to run next |
| `corte captions Film.ts --output out/film.srt` | Subtitles as SRT or VTT |
| `corte listen Film.ts [--scene Hook] [--range 4s:16s] [--loudness -14] [--json]` | Measure the mix, as delivered at `--loudness`: its loudness (LUFS) and true peak (dBTP), how far each voice line stands over what plays under it, and, after `corte install hearing`, the words a speech model hears in each line; with warnings for a buried or misheard line, a mix far from −14 LUFS or short of the loudness it's delivered at, and a true peak over −1. For a film with `Mix.listen`, also each listening: how loud it runs where it's heard, its quiet and loud in dBFS (10th and 90th percentile, what `relative` reads as 0 and 1), and the frames of its onsets |
| `corte install speech [models]` | Download speech models once |
| `corte rhythm Film.ts out/film.mp4 [--scene Hook] [--range 4s:16s] [--output out/rhythm.png] [--json]` | A render's rhythm, read against the film: shot lengths; how much the picture moves and where it hits; the film's cuts and the picture's hits against its own beats (from its tempo) and the sound's onsets, against chance; loudness, onsets and intensity a digit a second; and flags for still and black stretches, silences, drops, clipping, a true peak over −1, long and flash shots, off-beat and soft cuts, jumps inside a shot and flashing. `--scene` and `--range` read a render of that part; `--output` draws it |
| `corte install hearing` | Download the model `corte listen` hears the words of each line with |
| `corte install reading [readers]` | Download the readers `corte find --text` reads the words on a recording with: asks which, or takes `pp-ocrv6-medium` (78 MB, recommended) or `pp-ocrv6-tiny` (6 MB); without a terminal, the recommended one |
| `corte install skill [-s corte] [-a claude-code] [--global] [-y]` | Install corte's skills for coding agents: asks which skills, in this project or for every project, and for which agents (`npx skills`' names); without a terminal or with `-y`, both skills in the project for the agents found here |
| `corte doctor [--json]` | What this machine can do: FFmpeg, the GPU (3D and shaders), voices, image generators, Blender, uv, and how to get what's missing |
| `corte generate image "<prompt>" [--json]` | Make a picture with a generator on this machine (`tools.md`) |
| `corte generate images assets/images.json [--json]` | Make every picture of a plan, only what changed since the last run, on one sheet (`tools.md`) |

Every command that takes a film, but `snapshot forget`, also takes `--nest <name>`, to work on one nest the film lays out, at its size and in its
own time, its shots as scenes: `corte timeline Film.ts --nest replay` lists them, and
`corte render Film.ts --nest replay --output out/replay.mp4` renders it alone, its sound included.

Every command draws with Skia (`skia-cpu`) where it's installed, several times
faster than resvg, and with resvg elsewhere; `--backend resvg` or `--backend skia-cpu` asks for one.

For a long or slow render, let `corte render` split it rather than render scenes and join them by
hand. `--processes 4` renders a film whose frames are costly to build (views, sources given
`prepare`) in four processes, each its share of the frames, joined without encoding again, the
sound mixed once under them. `--incremental`, on a revision of a film rendered before with it,
reuses the stretches of movie whose frames are the same (their Scene IR, images, fonts, size,
renderer, and what their sources and videos give) and draws and encodes only the rest; the sound
is mixed again every time. `--scene` and `--range` render one shot or one stretch, to look at it.
Parts rendered apart from one film, consecutive, are joined in a script with
`Movie.join(parts, { output, soundtrack })`, without encoding the picture again, over a WAV from
`Movie.soundtrack` or `corte render --output mix.wav`; it's what `--processes` does.

## Errors you will meet

Each error says why in a `reason`, which is also its `cause`: match one with
`Effect.catchReason("AssetError", "AssetUnreadableError", (reason) => …)`. Under `--json`, the
command answers with `code` (the error, `asset_error`) and `reason` (`asset_unreadable_error`), and
with `next: "corte doctor"` when something isn't installed.

| Error | Means |
|---|---|
| `LayoutError` with `NoPictureError`, `ShotsOverlapError`, `EmptyShotError`, `DuplicateShotError`, `TransitionTooLongError`, `NothingToTransitionFromError`, `ShotCutShortError`, … | The timeline can't be laid out; fails in `prepare`, before any frame, and says why: a stretch with nothing on screen, two shots at once, a shot that lasts no time, two shots with one key, a shot too short for its transitions, a first shot that enters with one, a shot raced or timed out before it returned its props. `ShotOverrunError`: a shot given an exact `length` whose program ran past it, by how much, and the lines it waited on that ran past; or one still running when the timeline stopped, which never ends |
| `Film.InvalidValueError`, then `LayoutError` with it | The timeline gave a value a film can't keep: a sound's point it doesn't have, a gain below 0, a trim past the sound, a filter past hearing, a transition over no time, a count of beats below 0, a tempo that isn't one, a sound file the film doesn't declare, a clip's range past its video or a rate outside 0.1 to 10. The operation given it (`Sound.play`, `Sound.loop`, `Footage.play`, `say`, `Mix.fade`, `Mix.pan`, `Mix.insert`, `Tempo.set`, `Tempo.beats`, `Tempo.bars`, `Film.shot`'s options) fails with it, and its message ends with where: the shot and the second. Uncaught, it's the layout's reason. Caught inside the shot's program, with `Effect.catchTag("InvalidValueError", …)`, the film plays on without what was refused, and `corte timeline` warns of it; caught around a shot that it leaves with nothing to draw, it's still the layout's reason. `Tempo.layer` fails to build with one; a shot's value its Schema doesn't encode fails the layout, not the shot. The message says which value and what to change |
| `LayoutError` with `DuplicateNameError` | Two different views, sounds or voices share a name: make each once, as a value |
| `LayoutError` with `WaitsOutsideError`, `WaitsForeverError`, `StuckError`, `TooLongError` | The timeline waited on a file, a request or a promise (in the shot it names: load it in a Layer the composition provides), or on something in the film that never happens (a `Deferred` nothing completes, `Effect.never`), forever, or never let time move, or ran past six hours |
| `LayoutError` with `UnsaidError` | A voice couldn't say its lines: its model isn't installed, or failed. Its `cause` says what to do |
| `ShotBetweenFramesError` | A shot so short that no frame starts in it |
| `FrameError` with `InvalidSceneError` ("Frame N is not a valid scene: …") | A geometry or style field has the wrong shape: a color that isn't an opaque CSS color (alpha under 1, as `#00000080`, `rgb(0 0 0 / 50%)` or `transparent`, or a name CSS doesn't know: transparency is `opacity`), a NaN from a division by zero, path data that doesn't start with a move or leaves a command unfinished. The message names the field |
| `FrameError` with `FrameOutOfRangeError` or `OutsideSceneError` | A frame past the end of the film or of the `--scene`; frames count from 0 |
| `OutOfReachError` | resvg (the backend where Skia isn't installed, or with `--backend resvg`) would draw a node more than twice the frame's size from the pixels it joins, under a group's opacity, blend, clip, mask, blur or shadow: a shadow cast from far outside the frame, say. Its message names the node's tag, its place in `corte inspect --json`'s tree and the pixels it would cover. Bring what lies far outside the frame nearer it or leave it out, or shorten the shadow's offset or the blur. `corte check` names every one before a render |
| `MissingAsset` | Text names a font key, or an image or video names an id, that `assets` doesn't declare. `corte check` names every one before a render |
| `TextWithoutFontError` | Text has no font: the film declares none, and Google's Inter, which it is then set in, couldn't be downloaded (its `unavailable` says why). Connect once so Inter downloads into corte's cache, or declare a font in `assets.fonts`. Its message names the text, its node and the frame. `corte check` names every one before a render (`text_without_font`) |
| `SceneTreeError` with `InvalidTreeError` | A view drew something the scene doesn't take: a `NaN` or `Infinity` in a position or a path, an element where it can't go. The message names the view by its `Video.view` name, the value, `got "M 12 NaN L 40 NaN"`, and where in the scene: fix the arithmetic that made it, often a division by a length that can be 0 |
| `SceneTreeError` with `ComponentFailedError` | A view threw: which component and what it threw |
| `AssetError` with `AssetUnreadableError`, `NotAFontError`, `FaceNotFoundError`, `SameFaceError`, `FontDownloadError`, `NotAnImageError`, `UnsupportedSvgError`, `VideoUnreadableError`, `VideoDecodeError`, `NoFramesError`, `NoSoundError`, `SoundDecodeError`, `AssetNameTakenError`, `CacheUnwritableError`, `FfmpegUnavailableError`, … | A declared font, image, video or sound file can't load; fails before the first frame, naming the asset and its file. `NoFontsError`: an SVG draws text, the film declares no font, and Google's Inter couldn't be downloaded: connect once, declare a font, or export the SVG's text as paths |
| `SourceError` with `InvalidParamsError`, `DrawFailedError`, `PartUnreadableError`, `GpuFailedError`, … | A pixel source or 3D world failed, named by `source`. `PartUnreadableError` holds the `SpaceError` of the mesh or texture it couldn't read; `GpuFailedError` holds the `GpuError`, whose `GpuNotInstalledError` means the native 3D renderer isn't on this machine |
| `SpaceError` with `InvalidObjError`, `InvalidGltfError`, `MeshUnreadableError`, `UnknownMeshFormatError`, … | A `Space.file` can't be read into a mesh, by its source or `Space.read`. In a render it arrives inside a `SourceError`'s `PartUnreadableError` |
| `RasterError` with `RasterFailedError`, `BackendNotInstalledError`, `BackendLoadError`, … | The rasterizer couldn't draw; `BackendNotInstalledError` means `--backend skia-cpu` was asked for where it has no build: leave `--backend` out, or ask for `resvg`; `BackendLoadError` means it's installed and won't load: reinstall corte, or use `--backend resvg` |
| `EncoderError` with `FfmpegFailedError` or `FfmpegUnavailableError` | FFmpeg isn't on `PATH`, or lacks libx264 or libvpx; the end of its log is attached |

A view that reads more than where it's drawn gives fails at the call, with a property named for what
to do: "a shot's view reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut: share the rest, …", "a caption
reads only …" or "a composition's component reads only …", typed as what it reads, such as
`Shared<"MoodProvider">`. A view whose type is wrong, such as a style field it doesn't have, can
surface the same way: look for the error inside the view first.
