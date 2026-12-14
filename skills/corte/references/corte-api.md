# corte API, for building

How corte is meant to be written, and what trips people up. It isn't the whole API: for every
option and field, read the types, `node_modules/corte-video/<Module>.d.ts` or `node_modules/corte-video/kit.d.ts` (their comments are
the reference, with examples), or let the type checker say (`bunx tsc` with the template's
`tsconfig.json`). For a command's flags and what its JSON holds, `bunx corte <command> --help`.
Import filmmaking modules from `"corte-video"`.
`import { Animation, Assets, Captions, Cut, Easing, ElevenLabs, Film, Filters, Footage, GoogleFonts, Kinematics, Mix, Moment, Movie, Pixels, Replay, Rig2D, Scene, Sound, Space, Speech, Tempo, Transition, Video, VideoUI } from "corte-video"`.

The **Kit** section of the API reference collects editable recipes. Play a sound with
`Sound.play(Foley.chime(), { filters: Futz.radio() })` or give a layer
`filters: Look.grain(h.reads.time)` with `reads: { time: Video.Time }`. For an animated title,
`Typography.Rise(h, { text, time: h.reads.time, stagger: "150 millis" })` returns a label.
Use `Typography.Typewriter` for keystrokes or `Typography.Highlight` with timed text cues.
Move shared clusters between two `Text.layout` results with `Typography.Rearrange(h, { from, to, progress, fill })`.
Use `Typography.ParticleMorph` with the same arguments to gather dots into a title or a `Path.Region`.
Both return a group. Drive `progress` from 0 to 1 with `Animation.progress(h.reads.time, { start, end })`.
Import recipes with `import { Foley, Futz, Gesture, Look, Material, Typography } from "corte-video/kit"`. To change the recipe itself, see
[the Kit sources](https://github.com/fedeya/corte/tree/main/packages/kit/src) and use
`corte-video/Sound`, `corte-video/Mix` and the other public modules in your film.

For a reusable technique, see the [module map](https://github.com/fedeya/corte/blob/main/PACKAGES.md).
Each root namespace also has a direct import such as `import * as Rig2D from "corte-video/Rig2D"`.
Use direct imports when a tool needs to load just the modules it uses.

## Contents

- The model: a timeline, then frames that are functions
- A view
- A film from its timeline
- The vocabulary on `h`
- Style fields that trip people up
- Pixel art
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

A film is its timeline and its views. The timeline is an Effect in **film time**, laid out before
any frame is drawn: it puts shots on screen, plays sounds and says lines, and what each shot
returns is what its view is drawn with. Then every frame is a function of where it falls, drawn in
any order, several at once. So:

- A frame never reads a clock, `Math.random()`, a counter or anything a previous frame left.
  Randomness is `Animation.random(seed, ...keys)` and `Animation.noise(t, seed)`.
- To "remember" an event, the timeline returns the moment it happened, a **mark**, and the view
  counts from it: seconds since a hit, how far through a line.
- Seeking is free: `corte frame --at 900` costs what frame 0 costs. Use it to check your work.
- Values animation pushes past their range are fine: opacities clamp to [0, 1], sizes to 0, and a
  scale below 0 mirrors.

## A view

```ts
import { Animation, Easing, Video } from "corte-video"

export const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // From 0.2 seconds into the shot, up to its size in 0.6 seconds, a little past it and back.
    const pop = Animation.progress(now, { start: "0.2 seconds", length: "0.6 seconds" }, { easing: Easing.backOut })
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

- A view reads what the whole film shares from its owners: `reads: { time: Video.Time }` (the
  moment), `Video.Fonts` (font metrics), `Video.Size` (the size it draws in: the picture's at a shot's root, a room's or `Video.sized`'s below one), `Cut.Cut` (the film laid
  out). Anything else is a prop with a Schema: `props: Schema.Struct({ punch: Moment.Moment })`,
  then read `h.props.punch` in `view: (h) => …`.
- Build static drawings outside a view with `const dot = Video.tags.ellipse.geometry({ width: 12, height: 12 })`.
  Each view can style its own copy with `dot.style({ fill })`. Use `h` for props, shared reads, slots and instance IDs.
- Parts of a view are view functions, as in Effect UI: CapitalCase, `h` first, returning the
  builder with no return type written, so a caller can chain on it:
  `const Card = (h: Video.H, title: string) => h.group(…)`, then `Card(h, "Brief").style({ opacity: 0.8 })`.
- A component is drawn inside another as a child: `Title(h, { key: "title", props: {} })`.
- Use native named slots when a component owns the layout and its caller supplies the drawing.
  Declare `slots: ["body"]`, place `h.slots.body`, and call `Panel(h, { slots: { body: Title(h, {}) } })`.
  Slot content reads its caller's shared values. Put plain text in a label or supply it to a slot placed inside a label.
- One view alone is a film of one shot:
  `Film.make({ video, timeline: () => Film.shot(Title, { length: "3 seconds" }) })`.

## A film from its timeline

```ts
import { Captions, Film, GoogleFonts, Moment, Sound, Speech, Tempo, Transition, Video } from "corte-video"
import { Foley } from "corte-video/kit"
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
        yield* Sound.play(Foley.impact(), { offset: "66 millis" }) // 66 ms after it
        yield* Effect.sleep("0.3 seconds")
        yield* Narrator.say("This is the hook.")                 // waits until it's said
        yield* Tempo.next("bar")                                 // then holds to the next bar line
        return { punch }                                         // Hook's props
      }),
    )
    yield* Film.shot(Reveal, { length: "2 seconds", transition: Transition.iris("0.5 seconds") })
  })

export default Film.make({
  video: { width: 1920, height: 1080, fps: 30 },
  defaultFont: GoogleFonts.Inter({ weight: 600 }),
  timeline,
  captions: { linger: "0.4 seconds", view: Captions.box({ fontSize: 46 }) },
}).pipe(
  Film.provide([Tempo.layer({ bpm: 120 }), Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george" }))]),
  Film.entry,
)
```

- A film's module **exports the film as default, through `Film.entry`**: there,
  something the film needs and nobody provides (an uncast voice, `Tempo`, a service of yours) is a
  type error that names it. The CLI runs only an entry.
- **The timeline is an ordinary Effect in film time.** `yield*` is "then", `Effect.sleep` a pause,
  `Film.now` the moment it's at, `Film.until(moment)` waits for one. Lengths are words:
  `"0.8 seconds"`, `"66 millis"`; a bare number doesn't compile. Nothing in it waits on a file, the
  network or a promise (`WaitsOutsideError`), and it may run several times while voices are said,
  so anything besides placing shots, sounds and lines happens once a run. Read what the film needs
  from outside in a Layer it provides, `Film.provide([Tempo.layer({ bpm }), script, …])`,
  then `yield* Script` in the timeline. A list kept in a constant is spread into the call:
  `Film.provide([Tempo.layer({ bpm }), ...cast])`.
- **Choose the unit the edit should keep.** A shot or footage clip can last `"1 frame"`
  and a transition can take `"2 frames"`. Count from the frame containing the cut.
  Use time for a source trim or a sound. A
  pause between lines is time, `Effect.sleep("0.3 seconds")`, the same at any fps. A wait in the
  music is beats, `Tempo.next("bar")` or `Effect.sleep(yield* Tempo.beats(8))`. A sound lined up
  with the picture is a mark: the timeline takes the moment, plays the sound there and returns the
  mark, and the view names a window that opens on it, so the timing is written once.

  ```ts
  import { Animation, Film, Moment, Sound, Video } from "corte-video"
  import { Foley } from "corte-video/kit"
  import { Effect, Schema } from "effect"

  // The view: the fall between the marks, the dust for a tenth of a second from the landing.
  const Drop = Video.view({
    name: "Drop",
    props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
    reads: { time: Video.Time },
    view: (h) => {
      const { drop, land } = h.props
      const now = h.reads.time
      const fall = Animation.progress(now, { start: drop, end: land })
      const dust = Video.within(now, { start: land, length: "0.1 seconds" })
      return h.group(
        h.ellipse.geometry({ at: { x: "50%", y: `${90 * fall}%` }, anchor: { x: "center" }, width: 80, height: 80 }).style({ fill: "#FFFAED" }),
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

- **A shot is a view on screen while its program runs:** `Film.shot(View, program, options)`
  starts where the timeline is and ends when the program returns, so a shot that says a line lasts
  as long as its take, and nothing is counted by hand. What the program returns is the view's
  props, checked by its Schema: return the marks the picture keys to. `Film.shot` returns it too.
  With nothing to do, `Film.shot(View, { length })`.
- **A shot's `length`:** `"4 seconds"` makes it exactly that long (a program that runs past fails
  with `ShotOverrunError`); `{ atLeast: "4 seconds" }` holds it at least that long. In bars, set the
  tempo first, then `{ length: yield* Tempo.bars(2) }`. While a shot holds, what its program
  started goes on.
- **The film lasts as long as its picture:** `video` has no duration. A stretch with nothing on
  screen, two shots at once or a shot of no time fails with a `LayoutError` that says which.
- **A shot's name is its view's name**, or its `key` for two shots of one view
  (`{ key: "card-2" }`); `--shot` takes them.
- **`transition` blends a shot over the one before**, half on each side of the cut. Built-in
  catalog: `Transition.fade(over)`, `Transition.wipe(over, { from? })`,
  `Transition.slide(over, { from? })`, `Transition.iris(over, { at? })`,
  `Transition.slice(over, { angle? })`, `Transition.zoom(over, { scale? })`; pipe any through
  `Transition.easing(Easing.easeOut)` to override its easing. For custom graphic, filtered, split or
  SkSL shader transitions, define
  `Transition.make(name, { props?, reads?, easing?, view: (h, { outgoing, incoming, progress }, props) => ... })`
  and pass `transition: MyTransition(over, props)`. Without `transition`, the shot cuts in, as most
  should.
- **Parts of the timeline run side by side** as Effects do: `Effect.forkScoped` in a shot runs
  beside its program and stops at its cut;
  `yield* Effect.forkScoped(Stream.runForEach(Tempo.lines("beat", { orNow: true }), () => Sound.play(kick)))`.
  `Effect.race` and `Effect.timeout` cut a program short: race inside the program and return the
  props after, or a view left without them fails with `ShotCutShortError`.
- **What a cut stops:** a shot's Scope closes at its end, stopping a `Sound.loop` or a fork started
  in it. A sound played once and a line said with `wait: false` play on past the cut: stop one with
  its `stop`. A loop meant to run across cuts starts outside them.
- **Overlays:** `yield* Film.overlay(view, { props })` draws a view over the picture from now until
  its Scope closes (or `.stop`): started in a shot, over that shot (a name over an interview);
  outside every shot, over the whole film (a logo). Captions draw over them all.
- **The tempo is a service:** `Tempo.layer({ bpm, beatsPerBar })` gives the film's, `Tempo.set({ bpm })`
  changes it from now. `Tempo.bars(n)` and `Tempo.beats(n)` are lengths at the tempo now.
  `Tempo.next("bar")` waits for the next line (`{ orNow: true }`: or this one), and
  `Tempo.lines("beat")` is a `Stream` of every line, with its `bar` and `beat`. Score on the lines,
  never with a sleep of `Tempo.beats(1)` in a loop, which drifts from a tempo change. A shot of
  exactly its bars is `{ length: yield* Tempo.bars(4) }`; a voice-led one ends its script on
  `Tempo.next("bar", { orNow: true })`.
- `video.fps` is a whole number, or NTSC's written as the division, `30000 / 1001`; `29.97` fails.
- `Film.make({ props: Schema, … })` decodes JSON for `timeline(props)`. Use `--input '{"columns":2}'`,
  `--input props.json` or `--input -` to read one JSON value from stdin. Keep a fixed
  `video` or derive it from the same props with a pure function such as
  `video: ({ columns }) => ({ width: 960 * columns, height: 1080, fps: 24 })`.
  Read size and rate with `yield* Film.format(film, props)`. It and `Film.prepare` take decoded
  props, optional when the input accepts `{}`. The timeline sets the duration.
  `Film.shot(Stage, program, { shares: Key })` gives what the program returns to every component
  inside under an Effect UI shared key instead of props. `Replay.prepare` plays back a
  `Video.component`'s messages recorded by frame.

## The vocabulary on `h`

| Element | Draws |
|---|---|
| `h.group(...)` | Children over each other (`.overlap({ align, padding })`), or `.row(...)`, `.column(...)`, `.grid({ columns, ... })`; its style paints its box: `fill`, `stroke`, `radius` |
| `h.layer` | A group drawn to its own pixels first, then through `filters` in order: `.style({ resolution, sampling: "pixelated", filters: [Filters.Dither.with(...), Filters.Grain.with(...), Filters.Posterize.with(...), Filters.GradientMap.with(...), Filters.Displace.with(...), Filters.Holes.with(...), Own.with(params)] })`; `Look` chains them into a look, `filters: Look.chalk()` |
| `h.mask(...)` | Inside a group: shows the group's other children only where it draws |
| `h.rect`, `h.ellipse` | `.geometry({ width, height })`; a rect's style takes `radius` |
| `h.path.source("M 0 0 L 100 0")` | SVG path data, a measured `Path.Path`, or a filled `Path.Region`, in its own box from (0, 0) |
| `h.path.moveTo(from).lineTo(to)` | A path in the parent group's coordinates after layout. Its points can come from `Video.ref` |
| `h.label.children("text", h.span.style({...}).children("styled"))` | Text in lines, or along a curve with `geometry({ path: { d, offset } })` |
| `h.image.source(Logo)` | An `Assets.image` loaded on first use; `style({ fit, sampling })` |
| `h.video.source(Demo).time(seconds)` | A frame of an `Assets.video` you time yourself, silent |
| `h.video.clip(clip, h.reads.time)` | The picture of a clip `Footage.play` placed, in step with its sound (see Footage) |
| `h.pixels.source(Source.with(params))` | A pixel source, 3D included; pass named drawings as a second argument, e.g. `{ picture: scene }` |

Use `.geometry(...)` to place and size boxes and `.style(...)` to paint them. A later `.style`
adds to an earlier one, and a key given `undefined` unsets it. A path starts with `.source`, `.moveTo`,
or `.commands`. An image needs `.source` and a video needs `.time` or `.clip`. A rectangle or ellipse without
an `aspect` fills each unspecified axis. Use `h.rect.style({ fill: "#161616" })` for a background
in a sized group. A group's `fill` paints its existing box. An empty nested group can be 0 × 0. Bare text goes only in an `h.label`.

Give a target `.id(ref.id)` where `ref = Video.ref(h.id("target"))`. Use `ref.point({ x: "end", y: "center" })`
as a path endpoint or as `geometry({ at })` to attach an element outside its group's flow. Use
`h.path.moveTo(start).append(waypoints.map(Path.lineTo))` to add generated steps
to a path. Pass a complete `Path.LinkedCommands` list beginning with `Path.moveTo(start)`
to `h.path.commands(...)`. To verify where a path landed, read `path.d` and `path.transform` in
`corte inspect --json`.

Frame `ref.box()` for a moving drawing or `ref.region({ left, top, right, bottom })` for a
rectangle in original image or video pixels from `corte find`. `ref.region()` is the whole
visible picture without letterboxing; `cover` must not crop an explicit region. Reuse its
`.corners` for a path outside the camera so its stroke doesn't zoom. `h.camera.frame(target).children(...)`
clips to its room. `Camera.fit(target, { padding: 48 })` leaves 48 viewport pixels around it.
`Camera.fixed(rect)` holds a rectangle in camera layout pixels instead of following a drawing.
Use `Camera.start(wide).to(detail, { end: typing, length: "0.6 seconds" }).to(wide, { last: "1 second" })`
with `h.camera.frame(plan, h.reads.time).children(...)`. Moves must be in order and not overlap.
The third argument of `.to` accepts `{ easing: Easing.easeOut }` or separate curves such as
`{ easing: { pan: Easing.easeOut, zoom: Easing.easeInOut } }`. Pan interpolates layout centers
by default. To direct a subject's center on screen despite zoom, use `anchor: "to"` on the
push to it and `anchor: "from"` on the pullback. Check for exposed picture edges mid-move.
Rebind the targets in each shot and share film marks across a cut. Compare `layout[].camera`
in `corte inspect --json` on both sides. Match source dimensions to keep scale on like recordings.

Decode a route with `Schema.decodeEffect(Path.Path)(svgPathData)` when preparing the shot.
`Path.sample(route, progress)` gives `{ position, tangent }` along its length.
`Path.trim(route, { from: 0, to: progress })` gives an `Option` of a drawable path. Pass the
visible path directly to `h.path.source`. Pin it to the same origin and box as the marker to
keep them aligned. For a brush reveal, keep the masked picture together and omit that whole
group when the trim is empty. A group with an empty mask still draws its children.

Use `Path.bounds(path)` for the tight unpainted box and `Path.resample(path, { maxSpacing })`
to place marks by local arc length on each contour. `Path.warp(path, mapPoint)` returns a `Result`
with an outline approximated by joined mapped points. Decode `Path.Region` for a filled silhouette.
`Path.union`, `Path.subtract`, `Path.intersect` and `Path.offset` give reusable regions in the same
coordinate space. Use `Effect.fromResult` in shot preparation and handle `Result` in a frame view.
An empty region drawn inside `h.mask` hides the picture. `Path.boundary(region)` gives an `Option`
of a measurable edge, and `Path.toSvg(region)` can supply `clip: { d }`.

`Path.commands(path)` gives absolute, immutable `M`, `L`, `Q`, `C`, `A` and `Z` steps. Edit or
generate these steps in local coordinates and pass them to `Path.fromCommands(steps)`. Its `Result`
gives a measured path for `h.path.source`, `Path.sample` and `Path.trim`. The list must start
with `M` and draw a positive finite length. Use the same constructors for drawing and measuring.
A `Path.Commands` list of numeric points works for both. References to layout, even in curve
controls, require `h.path.commands`. Both forms require nonnegative arc radii.

Every node's style also takes, applied to it and its children after layout: `opacity`,
`translate: { x, y }`, `transform: { scale, scaleX, scaleY, skewX, skewY, rotation, origin }`
(degrees, clockwise, about its middle; or `{ matrix }`), `clip` (`"box"`, a rectangle or `{ d }`),
`blur`, `shadow`, `blend` (CSS's modes), `color: { saturate, brightness, contrast, hueRotate }` and
`zIndex`.

## Style fields that trip people up

- **Paint colors** accept CSS colors including `#RGBA`, `#RRGGBBAA`, `rgba(0, 0, 0, 0.5)`,
  `oklch(70% 0.15 200 / 50%)` and `transparent`. Alpha multiplies with `fillOpacity`,
  `stroke.opacity` and gradient stop or shadow opacity. Node `opacity` fades the result as a whole.
  Use opaque colors for RGB filter palettes, Space colors and shader `float3` inputs.
- A shape without `fill` is clear inside; with only a `stroke`, an outline.
- `fill` and `stroke.paint` take a CSS color, `Scene.Paint.Linear({ from, to, stops })`,
  `Scene.Paint.Radial({ center, radius, stops })`, `Scene.Paint.Conic({ center, angle, stops })`
  or a drawing such as `h.pattern.geometry({ width: 24, height: 24 }).children(dot)`.
- `stroke: { paint: ink, width: [[0, 0], [0.4, 28], [1, 2]], range: { from: 0, to: progress } }`
  reveals a pressure stroke. Widths are pixels at fractions of total length. A number is a fixed width.
  Use `paintSpace: "stroke"` to run x along the path and y across it. The default is the shape's box.
  `Path.outline(path, { width: 12 })` gives the ink as a region in a Result.
- Make an image or video once and draw it directly. The film opens it on first use.
  `const Logo = Assets.image("Logo", new URL("./logo.png", import.meta.url))`, then
  `h.image.source(Logo)`. An SVG file is an image too, drawn as vectors: don't redraw it with
  `h.path`. Give an SVG its own font list with `Assets.image("Logo", url, { fonts: [Brand] })`. The first is its default. Otherwise it inherits the film's default and fallback faces
  (`corte check` warns `svg_font_missing`).
- Text without a style is 16 px and black, as in CSS: give a label its `fontSize` and `fill`.
- `fit` is `contain` (default), `cover` or `fill`; `sampling: "pixelated"` for [pixel art](#pixel-art).
- A label pinned with `at` sits there by its top-left: `anchor: { y: "baseline" }` puts its
  baseline on the point.

## Pixel art

Draw the whole scene, background included, into a layer at the art's resolution. Each square
below covers 4 × 4 frame pixels. `antialias: false` gives 2D shapes, strokes and text stepped
edges. `sampling: "pixelated"` keeps those squares sharp when enlarged. Nested layers and 3D
worlds each have their own `antialias` setting. Keep full-resolution titles outside the layer.

For a fixed palette, add `Dither` with `pattern: "none"` to pick the nearest shade by brightness.
Omit `pattern` for a grid of dots between shades. Skip the filter to preserve the original colors.

```ts
import { Filters, Video } from "corte-video"

const palette = ["#0E0E10", "#872434", "#FFDB94"]
export const Sunset = Video.view({
  name: "Sunset",
  view: (h) => h.layer
    .geometry({ width: "fill", height: "fill" })
    .style({
      fill: "#872434", resolution: 1 / 4, antialias: false, sampling: "pixelated",
      filters: [Filters.Dither.with({ palette, pattern: "none" })],
    })
    .children(h.ellipse.geometry({ width: 180, height: 180 }).style({ fill: "#FFDB94" })),
})
```

## Text and layout

Layout works as Flutter's: a group gives each child its room, the child says its size, the group
places it. Nothing is measured in the view.

- **Fonts are values**, passed to `.style({ font: Bold })` or `Text.layout`. Set
  `defaultFont` (Inter if omitted) and optional `fallbackFonts` in `Film.make`. `GoogleFonts` has a
  function per family, typed with its weights (`GoogleFonts.Lora({ weight: 500, style: "italic" })`),
  downloaded once. `Assets.font("Brand", url)` is a file of yours. One value is one face, so bold
  is its own value. corte never reads system fonts.
- **Geometry:** a size is pixels, a share of the group's inside (`"50%"`) or `"fill"`; without
  one, a label or group fits its content unless its parent assigns a size. `minWidth`…`maxHeight`, `aspect`, and `grow` in a row or
  column. A node is placed by its row, column or grid, or by `align` in its group, or pinned
  `at: { x, y }` with an `anchor`. Lay frames out with groups and `align`; keep `at` for what moves
  on its own path or follows a point: a title placed by pixels breaks at another aspect.
- A shot's root has the picture's size (the film's, or a nest's): `h.label.geometry({ align: "center" })` centers a title,
  `h.group.overlap({ padding: 64, align: { x: "center", y: "end" } })` holds a caption at the
  bottom.
- For `layout_missing_size`, check `axis`. Give the painted box content or set the missing dimension.
  In an overlap, `"fill"` needs a size from the parent or other children on that axis. An empty sibling
  supplies neither dimension. A zero set explicitly counts as a size.
- Choose one layout per group or layer. Children overlap by default. To switch with the frame,
  use `wide ? panel.row(spacing) : panel.column(spacing)` on a shared base. Nest groups to combine
  layouts. Repeat the same layout to refine it, as in `.grid({ columns: 3 }).grid({ gap: 12 })`.
- Groups that fill the frame, `.column({ padding: 96, gap: 32 }).geometry({ width: "fill", height: "fill" })`,
  make 16:9 and 9:16 from the same view, and a longer title pushes the rest down.
- A label wraps at its width; `textAlign`, `lineHeight` (1.2), `\n`; `minFontSize` shrinks it to
  fit, `maxLines` cuts with "…". Aligned to the bottom, wrapped text grows upward.
- A row's `align: "baseline"` lines up text; `justify` spreads; `wrap: true`. A grid's `columns` is
  a count, `{ min: 560 }` or widths. A `h.span` with `box: { fill, padding, radius }` is a badge.
- Kinetic type: split one label into spans (letters with `Intl.Segmenter`, never `[...text]`,
  which cuts accents and emoji; in a font with ligatures, by `Text.layout`'s clusters, as a
  ligature across two spans is drawn with the first; words with `{ granularity: "word" }`) and give
  each `translate`, `transform`, `blur` and `opacity`. They move from where layout put the span:
  the label stays laid out whole, kerning included, and each part starts from its own place on
  the line. Motion never moves a line break; a span that wraps moves as one box. Keep two words
  on one line with a no-break space (`\u00A0`). Don't split a title into separate labels you place
  by hand. `h.span.id("word")` names a span's box for `Video.ref("word")`: underline or circle a
  word and the drawing follows it.
- `translate` and `transform` move a child from its place without moving the others: animate a
  card in a grid with them. `at` inside a row, column or grid has no say (`layout_ignored`).
- In a test, `const report = yield* Movie.check(prepared)` runs `corte check` on every frame.
  Assert `report.errors` is empty and review `report.warnings`. For one shot, pass
  `{ shot: "Intro", safeArea: 0.05 }`. Use an error's `firstFrame` to inspect it.
- `corte inspect --at <frame> --json` gives each node's box. In a test, `yield* Movie.inspect(prepared, Film.FrameIndex.make(30))`
  gives the scene, `layout`, painted `views`, `errors` and `findings` without drawing pixels. Look up
  a node by `id`. For labels in lines, `text.fits` checks width and a `cut` finding reports truncation.
- Where the letters go: `Text.layout(text, { fonts: h.reads.fonts, font, fontSize, width })` is a
  `Result` of the text laid out as a label lays it out: `lines` (stretch, baseline, width) and
  `clusters` (each letter's x, width and outline as a `Path.Region`); `Text.find(layout, "word")`.
  Draw it with `h.label.layout(layout)`, children optional, spans split its text by line or word;
  draw outlines with `h.path.source(c.outline).geometry({ at: { x: 0, y: 0 } })` in a group as big as
  the layout to write text stroke by stroke or scatter it.

## Animation helpers

What animates takes the view's `now` and a window: a length of time from a mark the timeline
returned, `{ start: mark, length: "0.4 seconds" }`, so the motion moves with the mark. A length is
written in words, and a view's arithmetic is in seconds: `now.age` since the shot began,
`now.remaining` until it ends, `Video.since(now, mark)` since a mark.
For a flash, use `Video.within(now, { start: hit, length: "1 frame" })`. Frame counts use the
view's own rate, including in `Video.at`. Avoid converting a count to seconds by hand.

To plant a foot or guide a hand, use `Kinematics.reach({ root, lengths: [65, 65], target, bend: "left", jointAngle: { min: 5, max: 135 } })`. Give root and target in the same drawing space. Draw through the returned `joint` and `end`, or rotate pieces about their starting points with `rotations`. Place attachments at `end` and check `reached` for contact, `miss` for how far it fell short. The two links retain their lengths at every pose.

For a reusable character, prepare `Rig2D.make({ joints, chains, paths })` once. Give each joint an absolute `rest` point and every child a named `parent`. Each chain names three consecutive joints and a `bend` side. Each SVG path names its `chain` and a `blendWidth` in pixels around the middle joint. In the view, call `Rig2D.pose(rig, { root: { at }, targets: { arm: target } })`. Draw `posed.paths.sleeve` with `h.path.source`, place a glove at `posed.joints.wrist.at`, and read `posed.reached.arm` for contact.

```ts
import { Animation, Easing, Moment, Video } from "corte-video"
import { Schema } from "effect"

// A track from data, checked once: its points here are seconds.
const data: unknown = [[0, 0], [1, 1, { _tag: "Preset", name: "easeOut" }]]
const glowTrack = Schema.decodeUnknownSync(Animation.Track)(data)

export const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ enter: Moment.Moment }),
  reads: { time: Video.Time, size: Video.Size },
  view: (h) => {
    const { enter } = h.props
    const now = h.reads.time
    const { height } = h.reads.size
    // 0..1 through a window, linear unless eased; it holds 0 before the window and 1 after it.
    const fade = Animation.progress(now, { start: enter, length: "0.4 seconds" }, { easing: Easing.easeOut })
    // A pop: backOut runs a little past 1 and comes back, and the length says how long it takes.
    const pop = Animation.progress(now, { start: enter, length: "0.6 seconds" }, { easing: Easing.backOut })
    // The other windows: the shot's first while, its last, between two edges, up to an edge.
    const enterShot = Animation.progress(now, { length: "0.5 seconds" })
    const leaveShot = 1 - Animation.progress(now, { last: "0.5 seconds" })
    const hold = Video.within(now, { start: enter, end: "3 seconds" }) // whether a window is open
    const t = Video.since(now, enter) // seconds since the mark, below 0 before it
    // A track of points in seconds: from a third of the frame below its place, up into it, held,
    // then off the top, at any size.
    const y = Animation.interpolate(t, [[0, height / 3], [0.8, 0], [3, 0], [3.7, -height]], { easing: Easing.easeInOut })
    const lift = Animation.interpolate(t, [[2.8, 0], [2.9, -0.08, Easing.easeOut], [3.6, 1, Easing.backOut]]) // each point eases the way to it
    const glow = Animation.interpolate(t, glowTrack)
    // A track read with `now` has its points at marks, or at spans into the shot.
    const zoom = Animation.interpolate(now, [["0 seconds", 1], [enter, 1.1, Easing.easeIn], ["4 seconds", 1]])
    const tilt = Animation.random(7, 0) // [0, 1), same for the same keys (numbers)
    const drift = Animation.noise(now.age, 7) // smooth [-1, 1), for drift and shake: a new value every second
    // Placed by layout, in the middle; the motion moves it from there.
    return h.label
      .geometry({ align: "center" })
      .style({
        fontSize: 96,
        fill: "#FFFAED",
        opacity: fade * glow * enterShot * leaveShot * (hold ? 1 : 0.6),
        translate: { x: 40 * drift, y },
        transform: { scale: pop * zoom * (1 + 0.2 * lift), rotation: 4 * tilt },
      })
      .children("Hello.")
  },
})
```

Reuse one curve in animation, transitions and audio. Use presets such as `Easing.easeOut` or
`Easing.cubicBezier({ x1: 0.22, y1: 0.8, x2: 0.3, y2: 1 })`. To combine curves, use
`Easing.piecewise([[0, 0], [0.7, 1.08, Easing.easeOut], [1, 1, Easing.easeInOut]])`.
`Easing.steps(4)` holds through four equal intervals, jumping at the end of each.
`Easing.sample(t => t ** 1.5)` approximates a formula with straight segments. What runs past its
end and comes back is an easing over a window whose length says how long it takes: `Easing.backOut`
goes a tenth past and comes back once, and `Easing.spring({ overshoot: 0.2 })` goes a fifth past,
swings back under and is at rest when the window closes.
Where nothing should pass its end, as opacity, use `Easing.easeOut`. Stagger a row by moving each
window's start: `{ start: Moment.add(mark, Duration.seconds(index * 0.1)), length: "0.4 seconds" }`.

What is a frame's own reads the frame, and nothing else does: `Video.frame(now)` for grain that
changes on every frame (`Animation.random(seed, Video.frame(now))`) or a frame counter, and
`Video.posterize(now, { frames: 2 })` for a `now` held on twos, read like any other.

## Sounds, voices, captions

```ts
import { Assets, Film, Mix, Sound, Speech } from "corte-video"
import { Foley } from "corte-video/kit"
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

- **`Sound.play(sound, options)`** starts a sound where the timeline is and goes on at once.
  `sync` names the point that plays now (`"start"`, `"end"`, or one the sound names, a whoosh's
  `"peak"`), so a whoosh with `sync: "peak"` peaks on the cut; `offset` moves it. **A sound isn't
  cut at its shot's end**: a J-cut, an L-cut or a tail rings on. `Sound.loop` repeats until its
  Scope closes.
- **Where a sound sits in the mix** (on `play`, `loop`, `Footage.play` and `say`): `gain`, `pan`,
  `fadeIn`, `fadeOut`, `filters`. `gain`, `pan` and a filter's numbers may be envelopes, points
  `[at, value, easing?]`, best put at a sound's points by name so they follow a new take or rate:
  `pan: [["start", -1], ["end", 1, Easing.easeInOut]]`.
- **`Foley`** synthesizes effects, nothing to license: `impact`, `chop`, `clack`, `click`, `snip`,
  `pop`, `shing`, `zap`, `powerDown`, `kaching`, `whoosh` (with its `peak`), `riser`, `chime`,
  `sweep`.
- **Sounds of your own:** `Sound.synth(name, { length, render: (age, noise) => sample })`,
  `Sound.fromSamples(name, { sampleRate, channels })`, `Sound.make(name, { args }, (args) => …)`
  for a kind that differs by a value. Files: `Assets.sound(name, url, { role, points })`. Pass the value
  directly to `Sound.play` or `Sound.loop`. Give distinct sounds distinct names.
- **Roles:** `effects` (default), `music`, `ambience`, `dialogue`. Each keeps its level by default.
  For ducking, wrap the timeline with `.pipe(Futz.underDialogue())` from `corte-video/kit` or
  `.pipe(Mix.insert("music", Mix.compress({ sidechain: "dialogue" })))` for music alone.
  A group or voice can trigger a compressor too.
- **Groups:** `const Church = Mix.group("Church", { role: "music", filters })`, made once; a sound or
  a voice goes `through: Church`, so one reverb is one room for all of it.
  `yield* Mix.stop(Church)` ends current playback through the group, including echo and reverb.
  Future starts still play. Interrupt a running score too if it must stop scheduling notes.
- **Changes** to a role, a group, a voice or the master last while the effect they're piped into
  runs: `Narrator.say("…").pipe(Mix.fade("music", { to: 0.3, release: "0.3 seconds" }))`;
  `yield* Mix.fade(...)` doesn't compile. `Mix.pan` and `Mix.insert(target, filters)` work alike;
  `Mix.fadeScoped` lasts until its Scope closes.
- **Filters:** `Mix.highpass`, `lowpass`, `eq`, `lowShelf`, `highShelf`, `drive`, `crush`,
  `compress`, `gate`, `limit`, `loudness`, `chorus`, `phaser`, `width`, `echo`, `reverb`, `pitch`,
  `tremolo`. `Futz` chains them into devices and spaces: `filters: Futz.radio()`,
  `[...Futz.telephone(), ...Futz.hall()]`.
- **A picture that follows the sound:** `Mix.listen(of, { hz })` in the timeline listens to the
  same targets as `Mix.fade` (a group, a role, a voice or `"master"`) or a playing sound or clip.
  Pass the returned `Mix.Listening` to the view as a prop.
  The view reads it from the cut: `Cut.level(cut, music, now.at, { relative: true })`,
  `Cut.spectrum`, `Cut.waveform`, `Cut.onset`, each an `Option`. **Read `relative`**, 0 at its
  quiet and 1 at its loud, so the picture survives a new mix. Never compute a level from samples in
  a view, or hard-code a beat the music has.
- **Voices** are roles, each a class, cast once in `Film.provide`:
  `Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.95 }))`. An uncast voice
  doesn't compile at `Film.entry`. `Narrator.say(text, options)` waits until the line is
  said and returns `{ start, end, stop, ended }`: give the view `{ start, end }`, not `stop`.
  `wait: false` goes on at once. Each take is said on this machine, cached, trimmed and captioned
  with its text (`caption` changes it). A voice's class takes `gain`, `pan`, `filters` and
  `through` a `"dialogue"` group for every line.
- **A voice that acts** declares `{ acts: ["intensity"] }` and its lines take `intensity` (0 flat,
  1 its own, 2 a shout); its cast must act it, or `toLayer` is a type error. `chatterbox` acts it,
  and copies a voice from a few seconds of WAV (`voice: url`), only one you may use.
- **Cloud and your own engines:** `ElevenLabs.voice("voice-id", { model: "eleven_v3", language })`
  keeps every take (new lines need `ELEVENLABS_API_KEY`); audio tags such as `[whispers]` go in
  the text, with a `caption` without them. An engine of your own is
  `Narrator.toLayer({ language, speak: (lines) => … })`, one WAV per line, kept with
  `Speech.cached("service/model/voice", engine)`. The film trims the silence around every take;
  `trim: false` beside `speak` plays them whole, for takes recorded or made by hand.

| Model | Speaks | Voices |
|---|---|---|
| `supertonic-3` | 31 languages, `language: "es"`, `"fr"`, `"ja"`, … | `F1`–`F5`, `M1`–`M5` |
| `kokoro` | English (US `af_*`, `am_*`; UK `bf_*`, `bm_*`) | `af_heart`, `am_michael`, `bm_george`, … |
| `kitten-nano` | English, the lightest | `Bella`, `Luna`, `Jasper`, `Leo`, … |
| `chatterbox` | 19 languages; acts `intensity`; no `speed`; 1.6 GB | `default`, or a WAV to copy |

  Install with `corte install speech kokoro` and `bun add onnxruntime-node phonemizer`
  (chatterbox needs `@huggingface/tokenizers`). Supertonic's license asks you to say the voice is
  machine-generated.
- **Captions** come from the lines. Burn them in with `captions: { linger: "0.4 seconds", view: Captions.box({ fontSize: 46 }) }`
  or `view: Caption` with a view of your own. Give it `props: Captions.Cue` for `h.props.text` and
  `h.props.speaker`. Its `Video.Time` starts at zero with each caption. `now.at` stays in film time.
  `corte captions Film.ts --output film.srt` writes SRT or VTT with or without a view.
- The mix alone: `corte render Film.ts --output out/mix.wav`, or `Movie.soundtrack` in a script;
  `--loudness -14` (or `loudness: -14`) sets a whole-film target. Read `audio.loudness` and `audio.truePeak` from the render for the levels after encoding.

## Footage

```ts
import { Assets, Film, Footage, Video } from "corte-video"
import { Effect, Schema } from "effect"

const Demo = Assets.video("Demo", new URL("./demo.mp4", import.meta.url))

const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip, title: Schema.String }),
  reads: { time: Video.Time },
  view: (h) => {
    const { clip, title } = h.props
    return h.group(
      h.video.clip(clip, h.reads.time).geometry({ width: "fill", height: "fill" }),
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ padding: 80, align: { x: "start", y: "end" } })
        .children(h.label.style({ fontSize: 64 }).children(title)),
    )
  },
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

- **One mapping:** the clip's picture and sound follow the same values, so a new trim moves both.
  Never compute the clip's time in the view, and never `Sound.play` the same file for its sound.
- `from`/`to` are the video's in and out points, `length` how long it plays instead of `to`, in
  words. `rate` from 0.1 to 10, pitch following. Its sound takes `gain`, `pan`, `filters` as
  `Sound.play` does.
- `clip.at("15.2 seconds")` is the film's moment for the video's 15.2 s: wait for it to time a
  callout to the recording. `corte find screen.mp4 --text "Allow once"` gives that time.
- A shot that ends before the clip cuts its sound; `stop` cuts it sooner: then end the shot with
  `yield* clip.ended`. `corte check` warns of a picture without its sound (`footage_silent`) and a
  clip with sound scheduled that no frame references (`footage_unseen`).

## Pixels and 3D

- `Pixels.source(name, { params: Schema, draw: ({ width, height, rgba }, params, inputs) => void })`
  draws straight RGBA. Show it directly with
  `h.pixels.source(Source.with(params)).geometry({ width: "fill", height: "fill" })`. `draw` is
  pure: pass the frame or seconds as a param, and a seed instead of `Math.random()` (it runs on
  `corte render`'s threads). A source that reads a file or a film's service first adds
  `load: Pixels.load(dataSchema, effect)`. Use `const source = yield* Source.prepare` in the
  timeline whenever the source or filter has a `load`. It runs once. `draw` gets what it loaded last,
  `(canvas, params, inputs, data)`, on every thread alike.
  `resolution: 0.5` makes a costly source cheap while you iterate.
- **A filter of your own** is `Pixels.filter`, run in a layer's `filters` with `Own.with(params)`;
  use `Filters.Grain.with({ amount: 0.08 })` the same way. Both sources and filters accept
  `sksl` instead of `draw`, with numbers, colors and vectors as uniforms. For JavaScript filters,
  measure from `canvas.box` in `canvas.scale` units so the effect stays on the layer as it moves.
- **A shader over any scene: `Pixels.source`**, SkSL in Skia. Its `inputs` name the drawings passed to `h.pixels.source`, so it can bend whatever a shot draws (the trip in
  `examples/turbina`):

```ts
import { Pixels, Video } from "corte-video"
import { Effect, Schema } from "effect"

const Bend = Pixels.source("Bend", {
  // One uniform per param: numbers are float, tuples float2 to float4, colors float3.
  params: Schema.Struct({
    t: Schema.Finite,
    swirl: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(1))), // may be left out
  }),
  inputs: ["picture"],
  sksl: `
  uniform shader picture;
  uniform float2 canvasSize;
  uniform float2 pictureSize;
  uniform float t;
  uniform float swirl;
  half4 main(float2 xy) {
    float2 p = (xy - canvasSize * 0.5) / canvasSize.y;
    float turn = swirl * length(p) + t;
    float2 q = float2(p.x * cos(turn) - p.y * sin(turn), p.x * sin(turn) + p.y * cos(turn));
    return picture.eval((q * canvasSize.y / canvasSize + 0.5) * pictureSize);
  }`,
})

// In a shot: draw the scene into the texture "picture", and the shader bends it.
export const Swirl = Video.view({
  name: "Swirl",
  reads: { time: Video.Time },
  view: (h) =>
    h.pixels
      .source(Bend.with({ t: h.reads.time.age, swirl: 1.5 }), {
        picture: h.label.geometry({ align: "center" }).style({ fontSize: 240, fill: "#FFFAED" }).children("SWIRL"),
      })
      .geometry({ width: "fill", height: "fill" }),
})
```

  `main(float2 p)` receives raster pixels from the top left and returns premultiplied RGBA.
  Declare uniforms for params and `canvasSize` for the output size. Sample each input in its
  own pixels with `picture.eval(p)`. A drawing follows the source box and resolution.
  Declare fixed input names with `inputs: ["picture"]` on JavaScript or SkSL sources.
  Use distinct `.key(...)` values for repeated instances of a source with the same input names.
  For an independent size, pass `{ screen: Video.texture({ width: 640, height: 360 }, scene) }`. A compile error names the line in `sksl`.
- **`Material.shadowCatcher({ opacity: 0.6 })`** from `corte-video/kit` shows shadows over footage. Leave the world background clear, enable `light.shadow: {}` or `shadow: true` on a point light or spot and apply the material to the floor or wall. Optional `color` is opaque CSS, black by default. Custom shaders read `input.shadow` after lighting in ``composite: { alpha: "blend", wgsl: Space.wgsl`pixel = vec4f(0, 0, 0, input.shadow);` }``. Use `alpha: "preserve"` to edit RGB alone and keep depth and casting.
- **`h.group.reflections("surroundings").children(car)`** makes the group's shiny surfaces, base and coat, reflect the world round it as it is at each moment, things behind the camera included, instead of only the sky: tunnel lights sliding over a car's paint, studio cards in chrome. It leaves its own things out, so group one whole object and keep the floor outside it. It's seen from the middle of its things, corrected for distance; an inner group can say `"sky"`; `h.instances` takes it too, each copy seeing the others. One bounce. Each such group costs six extra draws a frame. `corte frame` lists them. See `examples/features/Reflections.ts`.
- **`h.group.ambient("surroundings").children(housing)`** lights the group's matte surfaces with what's round them as well as the sky: a lit red panel beside a white housing tints the face toward it red, whether the camera sees the panel or not, fading with distance, blocked by what stands between, and a screen's glow falls on a face. It hides the sky behind what's round it, so a thing in a dark room gets darker. It leaves its own things out, as `reflections` does, and shares the view with them: keep the panel outside the housing's group. A part or a named surface can say `"sky"`. One bounce, six small extra draws a frame. `corte frame` lists them.
- **`.reflections(...)`** selects `"sky"` (the default), `"surroundings"` for local reflections on shiny objects, or `"mirror"` for a flat mirror. Try `h.plane.rotation([-90, 0, 0]).reflections({ kind: "mirror", strength: 0.8, roughness: 0.2, blur: 2 })`. Strength and distance softening run from 0 to 1. Blur adds a radius in pixels. Surface mirrors skip one another. Pass `exclude: [layer]` to hide a monitor. A named surface overrides the mesh, which overrides the group. Custom shaders can read `Space.pass` directly.
- **`Space.pass("Floor", { mirror: "surface" })`** follows the flat reader for a custom reflection shader. Use `input.screenSize` for offsets in raster pixels. Supply `mirror: { point, normal }` or `mirror: { placements: [floor] }` for an independent plane. For a monitor use `{ camera }`. With no options, use the main view. Read one with `const room = Space.input.pass("room", "color")` (or `"depth"`, `"normal"`, `"mask"`) as `${room.sample}(input.screenUV)` in a shader's surface or composite block, and give `.with({ room: shot.color })` (`shot.depth`, `shot.normal`, `shot.mask(product)`). Use `input.screenUV` for a mirror and `input.uv` for a monitor. Mark surfaces with `.material({ layer: product })` for `const product = Space.layer("Product")`. Each view omits its readers and any layers in `exclude`. Inspect `passes` in `corte frame --json`. See `examples/features/Passes.ts`.
- **`const subject = Space.input.layer("subject")` and ``Space.post("Tint", { wgsl: Space.wgsl`pixel = vec4f(pixel.rgb * (1.0 + ${subject.sample}(input.screenUV)), pixel.a);` })``** edits straight linear RGBA on the main camera. Chain effects in order with `h.world.camera(camera).post(Tint.with({ subject: hero }))`. Assign `hero = Space.layer("Hero")` with `.material({ layer: hero })`. Read previous color with `colorAt(uv)`. Masks, `normalAt(uv)` and `depthAt(uv)` read the nearest solid. Check `.hit` before using `.distance`. Runs before lens effects and tone mapping. See `post[0]` in the frame's `shaders` list.
- **``Space.shader("Rim", { params: Schema.Struct({ gain: Schema.Finite }), surface: Space.wgsl`surface.emission += vec3f(params.gain * (1.0 - abs(dot(surface.normal, input.viewDirection))));` })``** defines a GPU finish. Use `.material(Rim.with({ gain: 2 }))`: `.with` takes parameters, attributes and inputs by name in one object, or nothing when the program takes none. Pass time explicitly. A parameter is read in the WGSL type its schema says: `Schema.Finite` an `f32`, `Schema.Int` an `i32`, `Schema.Int.check(Schema.isUint32())` a `u32` (a seed for `random`), `Schema.Boolean` a `bool`, a CSS color a linear `vec3f`, a tuple of two to four a vector, tuples of number tuples a matrix (a tuple a column), and `Space.Matrix` a `mat4x4f`, made with `Space.matrix(placements)` (or `Space.matrix([], { in: [placement] })` for the world into a part's coordinates). In SkSL, whole numbers and booleans are `int` uniforms and matrices `float4x4`. Write every block with the `Space.wgsl` tag. WGSL `vertex: { wgsl, maxDisplacement: p => Math.abs(p.amount) }` edits local positions and normals after skinning. Put `discard` in `cutout` for matching shadows. A program reads what its blocks interpolate, in a shader, a post effect, a compute or a simulation alike: make each input once, `const grain = Space.input.picture("grain", { read: "data" })` (`"color"` for linear light), read `${grain.sample}(input.uv)` and give `.with({ grain: Assets.image("Grain", url) })` (or `Video.texture(size, h.slots.logo)` for a drawing). `Space.input.grid("field", { dimensions: 1 | 2 | 3, size, edge })` (`edge` past the box: `"clamp"`, `"repeat"` or `"zero"`) takes `Space.grid(values, { cells: [nx, ny, nz], low, high, size })` over a box of the world, each number at its cell's middle or, with `at: "corners"`, on a lattice from `low` to `high` (a LUT), read with `${field.sample}(point)` between cells, `${field.load}(cell)` and `${field.cells}()`; `Space.input.grids` takes `Space.grids([...])`, read with `${g.sample}(i, point)` and `${g.count}()`. `Space.input.list("path", { size })` takes `Space.list(values, { size })`, read with `${path.load}(i)` and `${path.count}()`; a read past its end fails the frame. Values can be arrays or a `Space.compute` output. Share a function with ``const noise = Space.declare`fn noise(p: vec3f) -> f32 { ... }` `` and call it as `${noise}(p)`. Camera reads (`Space.input.pass`) work only in `surface`, `composite` and `Space.post`. Check `shaders` in `corte frame --json` for values and input keys. See `examples/features/Shaders.ts`.
- In `Space.shader`, declare up to four `attributes: { phase: { step: "instance", size: 1 }, bend: { step: "vertex", size: 2 } }`. Bind packed arrays with `.with({ time, phase, bend })`. Use `attributes.phase` or `attributes.bend` in any material stage. Size is 1–4 floats per row. Follow the nearest placements in order, hidden rows and other variants included, or the original mesh's vertex order. Inspect `shaders[].attributes` with `corte frame --json`.
- **`Space.view({ name, props, reads, slots, view })`** defines a 3D part or world. Draw `h.text.geometry({ font, depth: 0.2 }).material({ color: "gold" }).children(h.props.title)` with the same `Assets.font` or `GoogleFonts` face as a label. Use `h.box`, `h.plane`, `h.sphere` or `h.cylinder` directly or call `.geometry(...)`. Give `h.lathe`, `h.extrude`, `h.tube` and `h.sweep` their profile, polygon or path in `.geometry(...)`, and `h.loft` its `sections`, loops of 3D points with point i of each joined to point i of the next, for a surface whose outline changes along it (a car body, a palm, a bottle). Give a procedural shape a wall with `h.loft.geometry({ sections, caps: false }).wall({ thickness: 0.02, names: { rim: "Lip" } }).materials({ Lip: { color: "red" } })`. Thickness is perpendicular to the surface in local units. Check `shapes[].wall` in `corte frame --json`. For raw triangles use `Space.thicken(mesh, wall)`, a `Result` whose `ThickenError` gives `reason`, `at` and, for a tight curve, `fits`. Cut, join and intersect closed solids in the tree with `h.subtract(base, ...cutters)`, `h.union(...parts)` and `h.intersect(...parts)`: operands are shapes, walled surfaces, `h.mesh(mesh)` and other booleans, each placed in the boolean's coordinates, and a cutter's `.material(...)` paints the faces of its cut. A surface without a wall is open and refused with where and what to add. Check `shapes[]` of kind `piece` in `corte frame --json` for each operand's faces. For the triangles use `Space.union(parts)`, `Space.subtract(base, cutters)` or `Space.intersect(parts)` with `Space.combine`'s parts, an `Effect` whose `SolidError` gives `reason`, `part` and `at`. Close a loft to a point with a last section of size 0 to avoid a tiny opening. Check `shapes` in `corte frame --json` for solid text, font and copies.
- **`Space.view({ name, props, reads, slots, view })`** defines a 3D part or world. Draw `h.text.geometry({ font, depth: 0.2 }).material({ color: "gold" }).children(h.props.title)` with the same `Assets.font` or `GoogleFonts` face as a label. Use `h.box`, `h.plane`, `h.sphere` or `h.cylinder` directly or call `.geometry(...)`. Give `h.lathe`, `h.extrude`, `h.tube` and `h.sweep` their profile, polygon or path in `.geometry(...)`, and `h.loft` its `sections`, loops of 3D points with point i of each joined to point i of the next, for a surface whose outline changes along it (a car body, a palm, a bottle). Give a procedural shape a wall with `h.loft.geometry({ sections, caps: false }).wall({ thickness: 0.02, names: { rim: "Lip" } }).materials({ Lip: { color: "red" } })`. Thickness is perpendicular to the surface in local units. Check `shapes[].wall` in `corte frame --json`. For raw triangles use `Space.thicken(mesh, wall)`, a `Result` whose `ThickenError` gives `reason`, `at` and, for a tight curve, `fits`. Close a loft to a point with a last section of size 0 to avoid a tiny opening. Check `shapes` in `corte frame --json` for solid text, font and copies.
- **`h.detail.levels([{ pictureHeight: 15, children: fine }, { pictureHeight: 60, children: middle }, { children: coarse }])`** draws a part in versions of less detail as it looks smaller: finest first, each drawn while the picture where the part stands is shorter than `pictureHeight` of the part's own units (the next level at exactly that), so the lens, an orthographic `height` and the part's scale all count; a last level without it is drawn however small the part looks, and with one, smaller views draw nothing. Each view (the camera, each `Space.pass`) chooses per copy at each shutter sample; shadows follow the camera's choice; no lights inside levels. Check `details` in `corte frame --json` for each view's levels and picture heights. Make the simpler versions yourself; corte doesn't simplify meshes. See `examples/features/Detail.ts`.
- Use `const car = Assets.model(url, { size: 4 })` for OBJ, glTF and GLB, `Space.combine` for multiple meshes and `Assets.image("Paint", url)` for pictures, the same value `h.image` draws flat. Use `h.mesh(car).position(p).material({ texture: paint, normalMap: grain })`; `{ source: paint, sampling: "pixelated" }` keeps a picture's texels square, `.deform(Bend.with(params))` and `h.group.rotation(turn).children(...parts)`. Pass a panorama directly in `.environment({ sky: { kind: "panorama", panorama: room } })`. Reuse immutable resources. Helpers take `Space.H`. Outside a spatial view use `Space.tags` for the same builders.
- `h.world.camera(camera).environment({ light, sky, fog, bloom, outline, tone, exposure }).children(...parts)` draws a world. Put `h.pointLight.position(p).style({ color, range })`, `h.spotLight.position(p).target({ local: q }).style({ color, range, angle })` or a softbox, `h.rectAreaLight.position(p).target({ local: q }).style({ width, height, color, intensity })`, in any group. Use `{ world: q }` when the target stays fixed. A rectangle light's `intensity` is how bright it lights its target (1: a white card there as bright as its color), so its size only says how soft the light is; turn it round its aim with `.up(direction)`. It casts no shadow and isn't drawn.
- Use `shadow: true` on the sun, a point or a spot, or use a `Space.Shadow` such as `shadow: { resolution: 1024, softness: 0.08, intensity: 0.9 }`. Resolution is per face (six for points), softness in world units, intensity the share of blocked direct light to remove. Keep `bias` and `normalBias` automatic unless there's a depth artifact. On a solid use `.shadow({ cast: false, receive: true })`. A boolean changes casting only. Check `lights` and `shadowSurfaces` in `corte frame --json`.
- For a beam in the air (headlights, a lighthouse, god rays, a projector), let the fog scatter the light instead of drawing cones: `fog: { color, near, far, scatter: { strength: 1, forward: 0.2 } }`. Every lamp and the sun then show in the fog where they reach, the lamp in the frame or not. Give a point light or spot `shadow: true` (the sun a `shadow`) so what's in the way shadows the air behind it; a lamp's or the sun's `scatter: 0` keeps it out of the air. `corte frame` lists each light the fog shows under `fog`, and says when one lights it through things.
- For spray or sparks, supply live births from `Animation.emit` to `Space.particles(births, { seed: 7, from: [0, 0, 0], velocity: [0, 3, 0], spread: 20, acceleration: [0, -9.81, 0] })`. Sample a moving source with `placement: ({ born }) => poseAt(born.age)`. Keep the group fixed. Draw `h.instances.placements(drops.map(Space.streak("8 millis"))).children(h.sprite.scale(0.02))` or map each drop to `{ position }` for meshes. Inspect `shapes[].travel` for the projected width added in each view.
- For bodies that fall, hit and stack, group `h.rigidBody.name("ball").position(start).velocity(speed).children(h.sphere.geometry({ radius }))` and a `h.rigidBody.type("fixed").children(...)` floor in `const scene = h.group.children(...)` with `const h = Space.tags`. Each body gets its collision shapes from its meshes. Use `.collider(shape)` or `.collider([shape, ...])` to override them. Simulate in the timeline with `const fall = yield* Physics.simulate({ length: "6 seconds", scene })` and give the film `Film.provide(Physics.layer)`. Draw it in any Space view with `h.world.camera(camera).children(Physics.at(fall, h.reads.time))`. To track it, `const ball = yield* Physics.follow(fall, "ball")` in the timeline gives the view `ball(h.reads.time).position`. For poses alone, pass `bodies` instead of `scene` and read `Physics.at(fall, h.reads.time).ball`. It starts at the film moment the timeline runs it at, so every shot after reads the same fall. Time hits from `fall.contacts` (`at` is a `Moment`: `Film.until(hit.at)`, plus `between`, `speed`) and end the shot from `fall.settled` (`Option` of a `Moment`) or `fall.end`. To hold bodies together, put a joint in the body that's held: `h.joint.hinge({ to: "post", anchor: [-0.6, 0, 0], axis: [0, 0, 1], min: -60, max: 0 })` turns round `axis` between stops in degrees, `.slide({ to, axis, min, max })` runs along it in units, `.ball({ to, anchor })` turns any way and `.weld({ to })` holds it as placed; leave `to` out to hold it to the world. `anchor` and `axis` are in the body's own coordinates and axes (turn the body, and they turn with it). Place the bodies at rest, joined (a chain hanging straight, a door closed): the other side is wherever the anchor is then, and a hinge's `angle` or a slide's `travel` opens it from there, carrying what hangs from it, with stops counted from the rest. Read a joint with `const lid = yield* Physics.joint(fall, "lid", "hinge")` (its body's name, or its `name`, and its kind): `lid.at(h.reads.time)` gives `angle` (or a slide's `travel`), the anchor's world `position` and `gap` (about 0 while it holds); `lid.stops` lists when it reached a stop (`at`, `end`, `speed`), to sound a slam. A joint is simulated; for a turn the film dictates, use a part's `.hinge({ axis, angle, min, max })` instead. Never step a simulation inside a view or keep state between frames; for a state of your own (a rope, a flock), `Animation.simulate` steps it and `Animation.sample` reads it.
- For many points, use `h.points.geometry({ positions, colors, diameter: 0.02 })` with `Float32Array`s: positions three a point in local units, colors linear RGB a point, `diameter` for all (1 by default) or `diameters` one a point, optional `opacities` and `shape: "square"`. The cloud holds what the arrays held at the call. Turn `Space.particles` samples into `new Float32Array(drops.flatMap((d) => d.position))`. Check `shapes[]` for `count`, `diameter`, `colored`, `faded`, `low`, `high` and `bytes`.
- For a population that changes every frame (a flock, dust, a galaxy, thousands of swaying blades), compute it on the GPU: ``const Swirl = Space.compute("Swirl", { params: Schema.Struct({ time: Schema.Finite, seed: Schema.Finite }), outputs: { position: { size: 3, bounds: { low: [-3, -1, -3], high: [3, 1, 3] } }, color: { size: 3 } }, wgsl: Space.wgsl`output.position = ...;` })``, then `const s = Swirl.with({ time: now.age, seed: 5, count: 1_000_000 })` (parameters, attributes, inputs and `count` in one object) and `h.points.geometry({ positions: s.position, colors: s.color, diameter: 0.01 })`. The block reads `input.index`, `input.count`, `params`, `attributes.NAME` and `random(index, seed)` and writes `output.NAME`. Give time and seed as params: nothing carries between frames. Outputs also feed `Space.shader` attributes and other runs' attributes. Computed positions and diameters need `bounds`. A non-finite or out-of-bounds output fails the frame, naming the program and output; `corte frame` lists each run under `computes`.
- For motion that depends on where things were (rain that bounces and starts again, sparks, a flock steering by its neighbours), step a state on the GPU: ``const Rain = Space.simulation("Rain", { params, state: { position: { size: 3, bounds }, velocity: { size: 3 } }, init: Space.wgsl`output.position = ...;`, update: Space.wgsl`output.velocity = state.velocity + ...; output.position = state.position + output.velocity * input.seconds;` })``, run it in the timeline with `const rain = yield* Rain.simulate({ seed: 4, wind: 0.6, count, rate: 120, length: "6 seconds" })` (parameters, attributes, inputs and the run's `count`, `rate` and `length` in one object) and read it in a Space view with `Space.sample(rain, h.reads.time).position`. `update` reads `state` (the last state), `stateAt(i)` and `input.step`/`time`/`seconds`; a parameter can be a function of each step's `now`: `{ seed: 4, wind: (now) => gustAt(now) }`. Between steps each field blends; give `between` to keep a jump (a respawn). Never carry state yourself between frames: any frame steps to its own moment. Choose it over `Animation.simulate` when elements are many (thousands and up) or read each other's state, since it stays on the GPU; keep `Animation.simulate` for a few values a view reads in JavaScript. Time the shot by the run, `Film.shot(Shot, Film.until(rain.end))`: past its end it holds its last step. To make drops meet a model, measure it once standing still, `const field = yield* Effect.fromResult(Space.hittable(train).pipe(Result.flatMap(Space.distanceField({ cell: 0.1 }))))`, give it to a `Space.input.grid("train", { dimensions: 3, size: 4 })` and in `update` read `let out = ${train.sample}((params.toTrain * vec4f(p, 1.0)).xyz);` (`out.xyz` the way out in the train's coordinates, `out.w` the distance, below 0 inside), with `toTrain: (now) => Space.matrix([], { in: [trainAt(now.age)] })` a `Space.Matrix` parameter; the same `trainAt` places the drawn train. See `examples/features/Train.ts`.
- Use `h.sprite` for a card facing each camera or `h.sprite.geometry({ shape: "circle", diameter: 0.1 })` for a point. Repeat with `h.instances`. Group rotation moves the centers, while `.roll(degrees)` and each placement's `spriteRoll` turn the picture. For a trail, build ordered local samples from film time with `Animation.emit`. Use `Predicate.isTupleOfAtLeast(points, 2) && h.ribbon.geometry({ width: 0.05, points })`. Each point has a position and optional full width, tint and opacity. Check `shapes` for copies and point counts.
- For tens of thousands of copies that move every frame (grass in the wind, a forest, a crowd), give `h.instances.placements` columns instead of rows, named as a row's fields: `h.instances.placements({ position: gust.position, rotation: gust.rotation, scale: gust.scale, tint }).children(blade)`, or `h.instances.placements(gust)` when the run's outputs are exactly those, one element a copy, each a `Float32Array`, a `Space.compute` output or a field of `Space.sample(simulation, time)` (rotation in degrees, scale 1 or 3 a copy, 0 or more; tint in linear light). The GPU places the copies, with no row a copy built in JavaScript: 50,000 moving boxes draw in about 4 ms where rows take about 80 (on an M5 Max). A computed position and scale need `bounds`. Copies stay lit, shadowed, depth tested, and a `Space.shader` instance attribute reads each copy's row. Columns refuse, saying what to change, what needs each copy's place on the CPU: clear surfaces, sprites, ribbons, points, `"surroundings"`, surface mirrors, lamps, `.variants`, and columns inside columns; use rows for those. An `h.detail` among the copies chooses each copy's level on the GPU, for each view. See `examples/features/Grove.ts`.
- Inside a Space view, `h.instances.placements(rows).children(Tree(h, {}))` repeats the whole subtree. Each `Space.Instance` can set position, rotation, scale, target, up, tint and opacity. Children share one pose per shutter sample. Lamps follow each copy. In a Video view use the same call with `Scene.Placement` rows and a drawing sized by its content, geometry or `Video.sized`. In either vocabulary use `h.instances.variants({ a, b }).placements(rows)` to select a drawing per row with `variant: "a"` or `variant: "b"`.
- In a Video view use `h.space(World(h, {}))`. For a live texture, size a drawing and give it to the material: `const program = Video.texture({ width: 640, height: 360 }, drawing)`, then `.material({ texture: program, unlit: true })` on every surface that shows it; it's drawn once. A spatial view takes it from its caller through a slot: `Video.texture(size, h.slots.program)` in the view, `World(h, { slots: { program: drawing } })` in the call. A slot is placed once, so make one drawing of it. To show it on screens that are views of their own, paint each screen with it and give the screen as a part: `Monitor(h, { key: "left", slots: { screen: h.plane.material({ texture: program, unlit: true }) } })`, where `Monitor` places `h.slots.screen` in its casing; the drawing is still drawn once. Give `Video.texture` the slot itself, not a group around it, so the call's types check what it takes. Type a helper's picture argument as `Space.Paint["texture"]`, or make the helper generic, `<const P extends Space.Paint<unknown>["texture"]>(picture: P)`, so a still image doesn't ask for a clock. Check `drawings` in `corte frame --json` for each drawing's size, whether it paints color or relief (`as`), its `sampling` and the things it shows on.
- **Color is linear light**, as in Blender: half the light shows as `#BCBCBC`, so `ambient` (0.07)
  and bloom's `threshold` are small. Light past white clips: `tone: "agx"` with `exposure` in
  stops, or `"neutral"`, rolls it off.
- **Turning:** scale, then turn, then move; `rotation` is degrees round x, then y, then z. +y is
  up and a mesh's front is +z. Don't guess degrees to face something: give the thing a `target`,
  a world point, and its front faces it; animate a look by moving the target.
  `Space.between(a, b, 0.1)` on a cylinder is a rod from `a` to `b`.
- **Along a curve:** don't sample a path by hand. `Space.curve(points, { closed, level })` is a
  smooth path through a few points (a point given twice is a corner). Sweep it with
  `h.tube.geometry({ curve, radius })` or `h.sweep.geometry({ curve, shape })`, and ride it with
  `.placement(Space.onCurve(curve, { distance: speed * h.reads.time.age }))`: equal distances are
  equal steps, its front faces along the curve and its top is the tube's. `{ fraction: 0.5 }` is
  halfway, whatever the length; `Space.curveLength(curve)` times a lap or spaces ties. A camera
  rides with `position: Space.placement([cart])([0, 1, 0])`, `up: cart.up` and a `target` on the
  curve further on. `level: true` keeps a road's or a gentle track's top up; leave a loop unlevel.
- **Attaching parts:** don't work out an origin from where two parts meet. Give the part its
  parent's point as `position` and its own point as `anchor`; it turns and scales round the
  anchor. `slide: { axis, travel, min, max }` runs it along the parent's axes and
  `hinge: { axis, angle, min, max }` turns it in degrees round a line through the anchor, each
  resting exactly on a stop when driven past it: drawers, lids, lens barrels, parts fed through a
  slot. Model nodes take the same in `.nodes({ Lid: { ... } })`. Aim a camera at a part with
  `Space.placement([...parents, part])(point)` from the same placements, and read `anchors` in
  `corte frame` for where each anchor landed and which stop held it.
- **Holding a tip on a moving part:** a fingertip on a key that goes down, a foot on a platform
  that slides. Don't compute the key's tilted plane or offset the tip by hand. Take the surface
  with `Space.surfacePoint([...parents, key], { in: [hand] })({ point, normal })`, from the
  placements that draw the key, in the coordinates of the part the chain hangs from. Time the
  touches with `Gesture.touch({ time, clearance: pad, hover, holds: [{ on: (pressure) => surface,
  down, up }, ...] })` from `corte-video/kit`, which lands, holds while the key gives and comes
  back, then lifts and crosses to the next hold, and turn each key by its `pressures`. Pose the
  chain with `Kinematics.reach3D({ root, lengths, joints: [{ min, max, share }], bend, target:
  tip.target })` and draw it inside the hand's group: `points` for a tube, `links` as placements
  for parts on a link. Read `reached`, `miss`, `contact.gap` and `contact.slip` to check it holds;
  a link never stretches, so a key out of reach shows up as a miss.
- Materials: chrome `{ roughness: 0.15, metalness: 1 }`, glass `{ roughness: 0.05, transmission: 1, ior: 1.5, thickness: 0.4 }`,
  car paint `{ roughness: 0.5, metalness: 0.8, coat: {} }`, neon `{ emission: 4 }` with `bloom`,
  cel shading `{ toon: 3 }` with `outline`, clay `{ matte: true }` whatever else says it shines,
  under whatever coat it has. Brushed steel `{ metalness: 1, roughness: 0.3, anisotropy: { strength: 0.8 } }`
  stretches highlights along the texture's u (`rotation: 90` across it: a spun lid, a can's side);
  soap or oil `{ iridescence: { thickness: 380, ior: 1.33 } }` (nanometres; strongest on a dark base
  or metal); velvet `{ matte: true, sheen: { color: "#FFB0C8", roughness: 0.6 } }` glows at the
  edges; a prism `{ transmission: 1, thickness: 0.5, ior: 1.6, dispersion: 0.6 }` splits colors
  (20/Abbe: crown glass 0.33; needs transmission and thickness). Each layer is an object like
  `coat`: present means on, `strength: 0` off. `corte frame --json` lists `layers` per surface
  (and `along: "none"` when a mesh has no uvs to stretch along) and `effectiveDispersion` in `optics`.
  See `examples/features/Materials.ts`.
- `opacity` fades the entire material. `transmission` lets light through the nonmetallic base. Use `thickness` in local mesh units to bend the background, zero for thin glass, and raise `roughness` for frost. Put a drawing or footage on an unlit plane behind it inside the world. Refraction can only sample that camera's earlier draws. Inspect `optics` in `corte frame --json` for inherited settings. Set a material field to `undefined` to remove an edit.
- For a glTF studio, use `const studio = h.scene(file).animation({ clip: "Intro", time })` and `h.world.camera(studio.camera("Main")).children(studio, studio.lights())`. Select by node name. Omit the scene child when only using its camera and lights. `studio.lights(["Key"])` selects a subset and `studio.lights([])` turns them all off. Imported lights replace the default sun and ambient light. Use `Space.nodeCamera(mesh, "Main", pose, placements)` with `Space.project` for labels. Read `importedCameras` and `importedLights` in `corte frame --json`.
- Use `h.mesh(model).animation({ clip: "Open", time: seconds, loop: false }).nodes({ Keyboard: { visible: false } })` for glTF. Either method works alone. Clips loop by default. Each animation replaces the previous one. Node edits merge by name and field and override local channels after animation. Use `visible: false` to hide a subtree. Clear a node edit with `.nodes({ Head: { rotation: undefined } })` to let the clip drive it again. Inspect `mesh.scene?.nodes` and `mesh.scene?.clips` on a mesh from `Space.read`. Share a `Space.Pose` between `h.mesh(mesh).pose(pose)` and `Space.nodePlacement(mesh, "Lid", pose)` for a point on the moving part, then apply the enclosing placements.
- Mix clips with `.animation([{ clip: "Walk", time, weight: 1 - run }, { clip: "Run", time, weight: run }])`. Layer a gesture with `.nodes({ Arm: { animation: { clip: "Wave", time } } })` on that subtree. Weights run from 0 to 1 and default to 1. Each animated channel keeps unused weight from the underlying pose and normalizes totals above 1. Explicit transforms and morph edits win. Check `animations` in `corte frame --json` for each sampled time, requested weight and matching track count.
- For imported shape keys use `.nodes({ Face: { morphs: { Smile: 0.8 } } })` or the same node edit in a shared pose. Read the exact keys and rest weights from each node's `morphs`. Clip weights play with the skeleton. Edits merge per target. On a builder, zero suppresses a target and `undefined` releases it. Check effective weights with `corte frame`. A node placement follows its pivot. A morph can move a vertex relative to it.
- On a dark monitor use `.materials({ Display: { color: "white", texture: program, unlit: true } })`.
  Changing only the texture keeps the original base color. A named `color` overrides the whole
  model's `color`, which overrides each surface's base color. Pass `color: undefined` to clear
  that edit. Texture and vertex colors still multiply the chosen color. Use `tint` on a placement
  to multiply the colors of a copy.
- A glTF model is drawn as its materials say, part by part: its pictures, metal, roughness, glow,
  coat, anisotropy, iridescence, sheen, transmission, dispersion, alpha and sides. What it can't
  draw (a texture on a second uv set, a texture transform, occlusion, `KHR_materials_specular`)
  `corte frame` lists under `unread`, and `Space.read` keeps in each surface's `unread`. A thing's `.materials({ Tires: { matte: true, coat: { strength: 0 } } })`
  restyles the parts of one name, here rubber tires under a lacquered body's
  `.material({ coat: {} })`; `Space.read(file)` lists the names in its mesh's `surfaces`, and a
  misspelled one fails with `InvalidPartError`, naming the ones there are. A model with holes
  where its faces point the wrong way can take `.material({ doubleSided: true })`, or
  `.materials({ Leaves: { doubleSided: true } })` just for the leaves.
- **Resting on a surface, picking what the camera sees:** don't compute a wave's or a terrain's
  height by hand. `Space.hittable(parts)` takes the parts the view draws, as values, placed as the
  renderer places them (deformations and posed rigid nodes included); `Space.hit(parts, { origin,
  direction })` is the first surface met, `Space.hits` all of them, `Space.nearest(parts, point)`
  the nearest point. A `Space.Hit` has `point`, `normal` (as lit), `faceNormal`, `distance`,
  `front`, `local` (for `Space.surfacePoint`), and `keys`, `rows`, `surface`, `node`, `triangle`,
  `uv` to tell which part. `Space.ray(camera, box, { x, y })` is the camera's ray through a pixel.
  Pass the world, or parts it holds as they are: hits are in the coordinates the parts are given in.
  Stand a thing on a hit with `.position(hit.point).target(ahead.point).up(hit.normal)`.
  Unwrap `Space.hittable` with `Result.getOrThrow` in a view; it fails with
  `UnhittablePartError` for skinned models, unread model files, sprites, points, text, vertex shaders.
- Use `.shutter({ samples: 8, open: 0.5 })` on `h.space(...)` to sample views reading `Video.Time` before tone mapping. `Space.project(camera, box, point)` pins a sharp 2D label to a 3D
  point. A world with `antialias: false` in a pixelated, dithered `h.layer` is a 1-bit world.

## The moment and marks

Every shot's view sits under `Video.Time`, a `Video.Now`: `age`, seconds since the shot began,
`remaining`, seconds until it ends, `fps`, and `at`, the instant in the whole film, a `Moment`. A
`Moment` is an opaque point in the film, never a number, read with the `Moment` module:
`Moment.toSeconds`, `distance`, `add(mark, "0.5 seconds")`, `subtract`, `between`, `min`, `max`,
`clamp`. A stretch between two moments, as a line's or a shot's `{ start, end }`, is a
`Moment.Range`.

**Marks** are the moments a script returns for its shot's picture to key to: `Film.now` at a hit,
a line's `{ start, end }`. The view takes them as props and names its windows from them, so a line
said later moves the picture with it:

```ts
import { Animation, Easing, Moment, Video } from "corte-video"
import { Schema } from "effect"

export const Reveal = Video.view({
  name: "Reveal",
  props: Schema.Struct({ slam: Moment.Moment, line: Moment.Range }),
  reads: { time: Video.Time },
  view: (h) => {
    const { slam, line } = h.props
    const now = h.reads.time
    const pop = Animation.progress(now, { start: slam, length: "0.4 seconds" }, { easing: Easing.backOut }) // from the hit on
    const read = Animation.progress(now, line) // through the line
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

- **A window** says when, in one of four forms: `{ start, end }` (either may be left out: the
  shot's own), `{ start, length }`, `{ end, length }` (a lead-in), `{ last }` (the shot's last
  while). A `start` or an `end` is a mark or a span into the shot, `"2 seconds"`; a length is in
  words. A range passes whole: `Animation.progress(now, line)`.
- `Animation.progress(now, window)` is 0 until the window opens, on the frame its start falls in,
  and 1 from where it closes, so a motion waits for its mark with no `if`.
  `Video.within(now, window)` is whether it's open: `Video.within(now, { start: hit })` is whether
  the hit has happened. An end left out is the shot's, and stays open while the shot is drawn, so
  what was on at its last frame is still on through a fade out.
- `Video.during(h, line, (now) => ...)` draws only in that window, and its `now.age` counts from
  where it opens. Read the moment once as `now`, and call each window's `now` too.
- `Video.since(now, mark)` is seconds since a mark, 0 on the frame it falls in and below 0 before
  it: for arithmetic, such as a turn of `Video.since(now, mark) * 90` degrees.
- **The cut**, `reads: { cut: Cut.Cut }`: `Cut.beat(cut, now.at)` is where the moment falls on the
  beat (`bar`, `beat`, `phase` 0 to 1, `from`, `to`), so a pulse needs no bpm in the view;
  `Cut.at(cut, moment)` is the shot on screen, `Cut.is(View)` tells it by view.
- To check one shot, `corte frame Film.ts --shot Night --at 0.5s`, or in code
  `Film.still(yield* Film.prepare(film), Night, { at: "0.5 seconds" })`.

## Frames of the film inside the film

Every frame is a function of its moment, so any shot can draw any other at any moment: a cold open
from the peak, a recap that tiles earlier shots, a screen that shows another shot live, a TV that
shows itself. `Cut.find(h.reads.cut, Hook)` gives a shot's `{ start, end, props }`; draw it
`Video.at` its own moment, which `Cut.time` gives:

```ts
import { Cut, Video } from "corte-video"
import { Option, Schema } from "effect"

// The film's opening shot, and the backdrop the closing one draws it over.
const Hook = Video.view({
  name: "Hook",
  props: Schema.Struct({ title: Schema.String }),
  view: (h) => {
    const { title } = h.props
    return h.label.geometry({ align: "center" }).style({ fontSize: 120, fill: "#FFFAED" }).children(title)
  },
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

`Video.sized(h, { key, width, height }, draw)` lays out what it draws at a size of its own: a split
screen of two halves. `Video.room(h, (room) => …)` draws with the room layout gives it (a grid cell,
a column, what a row leaves), `room.width` by `room.height`, and `Video.Size` read inside it is the
room. Use it for a number layout doesn't decide: a type size, or `Text.layout(text, { …, width:
room.width })`. A label wraps to its cell without one. It fills that room; its contents can't grow it.

**A segment played once at a time** (an intro, a recurring bit) is just a function that returns its
shots' Effect, called where it plays. **A nest** is for one edit shown at once in several places,
at another rate or size: `Film.nest(name, program, { size })` lays it out as a cut of its own, with
its own sound, and the film plays it with `Footage.play`, as often as it likes:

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
  view: (h) => {
    const { left, right } = h.props
    return h.group.row().children(
      h.video.clip(left, h.reads.time).geometry({ width: "50%", height: "fill" }),
      h.video.clip(right, h.reads.time).geometry({ width: "50%", height: "fill" }),
    )
  },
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

A nest's time, shots and sound are its own: it can't wait on the film's marks or tempo
(a `LayoutError` that names the nest), and every command takes `--nest replay` to work on it alone.
From code, `yield* Film.nestOf(prepared, "replay")` gives a prepared film in its own time.
Use `Film.nestOf` again on that result for any cut it plays at any depth. Its `layout.nests.keys()`
lists the choices. Use the root prepared film to find any definition, even an unused one.

## The CLI

Run it as `bunx corte <command>` in a project (`bun run corte <command>` in the corte repo).
`--help` gives each command's flags, and `--json` one object to read: `ok` and what it made, or a
`code`, a `message` and `next`, the command that fixes it.

| Command | Use it to |
|---|---|
| `corte new <dir> [--template film]` | Start a project: one shot, or the film template (`project.md`) |
| `corte preview Film.ts` | A live preview that redraws on save; start it in the background |
| `corte frame Film.ts --at 1.6s --output out/f.png` | One frame to look at; `--focus Hand` crops round a view, `--region 560x420+0+340` a region (width x height + x + y), `--measure` times it |
| `corte strip Film.ts --frames 0,12,1.5s --output out/s.png` | A contact sheet: the fastest review of motion; given `out/film.mp4`, or any video, its frames labeled with their timecodes; `--focus` and `--region` crop each frame as `corte frame`'s do |
| `corte timeline Film.ts` | Every shot, sound and line where it lands, and warnings. With `--json`, the last frame of a shot is `endFrame - 1` |
| `corte check Film.ts` | Every frame built, not drawn: undeclared assets, text that doesn't fit, off the frame or the safe area, footage not shown |
| `corte inspect Film.ts --at 120 --json` | One frame's scene: each node's box and text |
| `corte motion Film.ts --view Ball` | How a view moves: its path, speed, entrances, exits, jumps |
| `corte snapshot save \| check \| forget Film.ts` | Approve frames, then check which changed |
| `corte render Film.ts --output out/film.mp4` | `.mp4`, `.mov`, `.webm`, `.gif`, or `.wav` for the sound alone |
| `corte captions Film.ts --output out/film.srt` | Subtitles as SRT or VTT |
| `corte listen Film.ts` | The mix: loudness, each line over the music, and the words a recognizer hears; given a video, its loudness, true peak and words, phrase by phrase |
| `corte rhythm Film.ts out/film.mp4` | A render's pacing and loudness second by second, cuts against beats, and flags |
| `corte find screen.mp4 --text "Allow once"` | When words show in a recording, or `--changes`; `--footage Screen` on a film |
| `corte generate image "<prompt>"` / `images plan.json` | Pictures from a generator on this machine (`tools.md`) |
| `corte install speech \| hearing \| reading \| skill` | Voices, the recognizer `listen` uses, the readers `find` uses, the skills |
| `corte doctor` | What this machine can do, and how to get what's missing |

Commands that take a film take `--shot Hook` (frames counted from the shot's start), `--range
1s:3s` where it makes sense, and `--nest replay`. For a long render, `--processes 4` splits it,
and `--incremental` on a revision draws and encodes only the frames that changed.

## Errors you will meet

Every error says what's wrong and what to change; under `--json` it's a `code`, a `reason` and
`next`. The ones that need more than their message:

| Error | Means |
|---|---|
| `LayoutError` | The timeline can't be laid out, before any frame: nothing on screen, two shots at once, a shot of no time or overrunning its `length`, a transition longer than its shots. The reason names the shot |
| `Film.InvalidValueError` | A value the film can't keep (a point the sound lacks, a gain below 0, a recording with conflicting definitions), ending with the shot and second. Caught in the shot, the film plays on without it |
| `DuplicateNameError` | Two views, sounds or voices share a name: make each once, as a value |
| `WaitsOutsideError`, `WaitsForeverError` | The timeline waited on a file or a promise (load it in a Layer), or on something that never happens |
| `UnsaidError` | A voice failed to supply playable takes. Check `voice`, `lines` and `message`. Narrow `cause` to inspect the original error. |
| `SceneTreeError` | A view drew a `NaN` (often a division by a length that can be 0), or threw; it names the view |
| `SceneTreeError` with `UndeclaredAssetError` | Two files share a name. The error names the view and both files. Give each file its own name |
| `AssetError`, `MissingAsset` | A file failed to load during preparation or on the first frame that draws it, or a raw scene names a missing asset |
| `SourceError`, `SpaceError` | A pixel source or 3D world failed, or a model file can't be read |
| `RasterError`, `EncoderError` | Skia or FFmpeg is missing or failed: `corte doctor` says which |

A view that reads something its place doesn't give fails at the call with a property named for
what to do ("a shot's view reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut: share the
rest, …"). A wrong style field can surface the same way: look inside the view first.
