# corte API, for building

What you need to write a film with corte, with the shapes that the Schemas check. For an exact
signature, read the module's types in `node_modules/corte/dist/<Module>.d.ts` (in the corte
repository, `packages/core/src`). Import every module from `"corte"`:
`import { Animation, Audio, Captions, Composition, Movie, Pixels, Scene, Sequence, Sound, Space, Speech, Video, VideoUI } from "corte"`.

## Contents

- The model: frames are functions
- A view and a composition
- Sequences: shots, transitions, cues
- The vocabulary on `h`
- Style fields that trip people up
- Text and layout
- Animation helpers
- Audio, voices, sound effects, captions
- Pixels and 3D
- Frames of the film inside the film
- The CLI
- Errors you will meet

## The model: frames are functions

A composition is a spec (`width`, `height`, `fps`, `durationInFrames`), its assets, and a function
from a frame number to a picture. Frames are drawn in any order, several at once, on many cores.
So:

- A frame never reads a clock, `Math.random()`, a counter or anything that a previous frame left.
  Randomness is `Animation.random(seed, ...keys)` and `Animation.noise(t, seed)`.
- A frame computes what it needs from its number. To "remember" an event, compute it from its
  frame: `const age = frame - hit` and animate from `age`.
- Seeking is free: `corte frame --at 900` costs what frame 0 costs. Use it to check your work.
- Values that animation pushes past their range are fine: opacities are clamped to [0, 1], sizes to
  0 and up, and a scale of 0 or below is allowed (it mirrors).

## A view and a composition

```ts
import { Animation, Video, VideoUI } from "corte"

const video = { width: 1920, height: 1080, fps: 30, durationInFrames: 150 }

const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const pop = Animation.spring({ frame: now.frame, fps: now.fps, delay: 6, damping: 12 })
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width: 1920, height: 1080 }).style({ fill: "#141222" }),
      h.group.translateBy({ x: 960, y: 560 }).transform({ scale: pop }).children(
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 120, fill: "#FFFAED", anchor: "middle" }).children("Hello."),
      ),
    )
  },
})

export default Composition.entry(
  VideoUI.composition({
    video,
    assets: { fonts: { Body: new URL("./assets/fonts/Inter-SemiBold.otf", import.meta.url) } },
    component: Title,
  }),
)
```

- A composition module **exports its film as default, through `Composition.entry(…)`**. The CLI
  loads films at run time, when their types are gone, so `entry` is where a service the film needs
  and nobody provides becomes a type error; the CLI runs only an entry. It provides
  `Composition.Provided`: the file system, paths, processes, `Pixels.Gpu` and `Speech.Synthesizer`.
- A view reads what every part of the film shares from its owners: `reads: { time: Video.Time }`
  for the moment, `reads: { fonts: Video.Fonts }` for the font metrics (next sections). Anything
  else it gets is a prop with a Schema (`Schema.String`, `Captions.Active`, your own structs).
- Parts of a view live outside it as view functions, as in Effect UI: named in CapitalCase like
  components, `h` first, and returning the builder, with no `: Video.Content` on them, so a caller
  can chain on it: `const Card = (h: Video.H, title: string) => h.group(…)`, then
  `Card(h, "Brief").opacity(0.8)`. Only a recursive one writes its return type out.
  That is how films grow: one function per part, called from a few views.
- `VideoUI.composition` draws one component. A film with shots uses `Sequence.make`.
- `Composition.make({ video, props, assets, prepare })` builds one by hand: `prepare` gets the
  props `--input` decodes to, JSON through the `props` Schema's JSON form (none: `{}`; a key it
  doesn't name fails), and returns the frame function from an Effect, after reading files once.
  Only `Composition.make` takes `props` so far; `Sequence.make` and `VideoUI.composition` take none.
- A film that needs a service of its own, such as data from an API, requires it in
  `Composition.make`'s `prepare` and provides it as an Effect does, a Layer that needs another
  after it: `.pipe(Composition.provide(Stats.layer), Composition.provide(FetchHttpClient.layer))`.
  The Layers are built once and serve every frame. A `Sequence` shot's `prepare` can't require
  services of its own.

## Sequences: shots, transitions, cues

```ts
export default Composition.entry(
  Sequence.make({
    format: { width: 1920, height: 1080, fps: 30 },
    assets,
    scenes: [
      { name: "hook", durationInFrames: 90, render: VideoUI.shot(Hook) },
      {
        name: "reveal", durationInFrames: 120,
        transition: { kind: "iris", durationInFrames: 14 },
        cues: { slam: 40 },
        clips: [Sound.clip(Sound.impact, { at: "slam" }), Speech.say("There it is.", { id: "line", after: "slam", gap: 6 })],
        render: VideoUI.shot(Reveal),
      },
    ],
    audio: { duckMusic: true, clips: [music] },
    captions: { draw: Captions.box({ fontSize: 46 }) },
  }),
)
```

- A shot draws from **its own frame 0**, so shots reorder and trim without touching their
  animation. `VideoUI.shot(View)` draws a view under the shot's moment and the composition's
  fonts; one that takes props gets them from `VideoUI.shot(View, (frame, at) => props)`, where
  `at.global` is the frame in the whole film, `at.scene` the shot's span and `at.video` the format.
- Shot names are unique. `corte render --scene <name>`, `strip --scene` and `frame --scene` take
  them, with frames local to the shot.
- `scenes` must be a non-empty tuple: `[first, ...rest]` when you map an array into it.
- `transition` overlaps the shot with the end of the previous one, and the film gets that many
  frames **shorter**. Kinds: `fade`, `wipe`, `slide`, `iris`, `slice`, `zoom`. A film on a beat
  grid adds the next shot's transition to each shot's length, so cuts still land on the grid.
- **Cues** are moments by name. A shot declares its own (`cues: { slam: 40 }`, in its frames),
  and every clip with an `id` is a cue from where it starts to where it stops, at the length it
  was actually said. Clips start `at` a cue (`offset` frames after its start) or `after` one (`gap`
  frames after its end, which may be negative). A shot reads `at.cue("line").start` and `.end` in
  its own frames. Change a line and everything cued to it moves. A name nobody declares fails the
  frame and lists the names there are.
- A shot that must read files once uses `prepare: () => Effect<render function>` instead of
  `render`.

## The vocabulary on `h`

| Element | Draws |
|---|---|
| `h.group(...)` / `h.group.<method>(...).children(...)` | Children, with `.translateBy({x,y})`, `.transform({...})`, `.opacity(n)`, `.clip(rect or {d})`, `.blur(px)`, `.shadow({x,y,blur,color,opacity})`, `.blend(mode)`, `.grayscale(n)`, `.saturate(n)`, `.brightness(n)`, `.contrast(n)`, `.hueRotate(deg)` |
| `h.stack` | A group that lays children out: `.row()`, `.gap(px)`, `.align("start" \| "center" \| "end")`, `.justify(...)` |
| `h.layer` | A group drawn to its own pixels first: `.resolution(share)`, `.pixelated()`, `.filters({ kind: "dither", palette, pattern, bias }, { kind: "grain", amount, seed })` |
| `h.mask(...)` | Inside a group: shows the group's other children only where the mask draws, by its alpha |
| `h.rect.geometry({ x, y, width, height, radius?, radiusY? })` | Rectangle |
| `h.ellipse.geometry({ cx, cy, rx, ry })` | Ellipse, or a circle |
| `h.path.geometry({ d })` | SVG path data |
| `.style({ fill?, fillOpacity?, stroke?, opacity? })` | How a rect, an ellipse or a path is painted; a path also takes `fillRule` |
| `h.label.geometry({ x, y }).style({...}).children("text", h.span.style({...}).children("styled"))` | Text in lines, or along a curve with `geometry({ x, y, path })` |
| `h.image.source(asset).geometry({ x, y, width, height }).style({ fit, sampling, opacity })` | An image declared in `assets.images` |
| `h.video.source(asset).time(seconds).geometry(box).style({ fit })` | A frame of a clip in `assets.videos`, `time` in seconds into it |
| `h.pixels.source(Source.with(params)).geometry(box).style({ resolution, sampling })` | A pixel source, 3D included |
| `h.texture.name("screen").geometry({ width, height }).children(...)` | Inside `h.pixels`: a scene drawn as a texture the source can use |

What draws needs its `.geometry(...)` (and an image or clip its `.source(...)`, a clip its
`.time(...)`) before it's content: a view that leaves one out doesn't compile. `.style(...)` is
optional, adds to an earlier `.style(...)`, and unsets a key given `undefined`:
`.style({ stroke: selected ? ring : undefined })`. Every method returns the element, so the order
is free and a helper can return `h.rect.geometry(box)` for its caller to style. Groups, stacks,
layers and masks hold no bare text: it goes in an `h.label`.

Transforms: `{ scale, scaleX, scaleY, skewX, skewY, rotation, origin }` (degrees, clockwise,
around `origin`, the group's (0, 0) by default), or `{ matrix: [a, b, c, d, e, f] }`, not both.
For another order, nest groups. `translateBy` moves children; put the transform on an inner
group to scale around a point you moved to.

Blend modes: `multiply`, `screen`, `overlay`, `darken`, `lighten`, `color-dodge`, `color-burn`,
`hard-light`, `soft-light`, `difference`, `exclusion`, `hue`, `saturation`, `color`, `luminosity`.

## Style fields that trip people up

- **Colors are opaque CSS colors:** `#RRGGBB`, `#RGB`, `rgb(...)` or `hsl(...)`; no names, no
  alpha. Transparency is `opacity`, on the node, the group, a gradient stop or a stroke, and
  `fillOpacity` for a shape's inside alone.
- A rect, an ellipse or a path without `fill` leaves its inside clear; with only a `stroke` it is
  an outline.
- Gradients: `{ kind: "linear", from: {x,y}, to: {x,y}, stops: [{ offset, color, opacity? }] }`
  and `{ kind: "radial", center, radius, radiusY?, stops }`, in the node's own coordinates.
- Strokes: `{ color, width, cap, join, miterLimit, dash: [on, off], dashOffset, opacity }`. A line draws on
  with `dash: [length, length]` and `dashOffset: length * (1 - progress)`.
- Path data starts with a move (`M` or `m`) and allows only complete SVG path commands.
- `Scene.AssetId.make("name")` makes the `.source(...)` of an image or video (a branded string).
- Text without a style is 16 pixels and black, as in CSS: give a label its `fontSize` and `fill`.
- `fit` is `contain` (default), `cover` or `fill`. `sampling: "pixelated"` for pixel art.
- Text `y` is the **baseline** of the first line, not its top.

## Text and layout

- Fonts are TTF or OTF files declared in `assets.fonts` under keys you pick; text picks one with
  `family: "Key"`. One file is one face, so weights are keys of their own. With more than one
  font, set `defaultFont`. corte never reads system fonts. A missing key is a typed error.
- `anchor: "start" | "middle" | "end"` aligns each line to `x`; centering needs no measuring.
- `maxWidth` wraps at spaces, `lineHeight` (1.2) spaces lines, `\n` breaks, `baseline: "last"`
  makes `y` the last line's baseline, so text grows upward (subtitles).
- `letterSpacing` in pixels, `stroke` outlines the glyphs.
- `box: { fill, padding: { x, y }, radius, stroke, opacity }` puts a measured background behind
  the label. A boxed `h.span` is a badge that never wraps.
- `path: { d, offset }` sets one line of text along a curve; animate `offset` to slide it.
- `h.stack` lays out children by their bounds, so a title, a subtitle and a row of tags line up
  without measuring.
- When nothing else fits, measure: read the fonts, `reads: { fonts: Video.Fonts }`, and call
  `Video.textWidth(h.reads.fonts, text, fontSize, family)`. Kerning isn't applied.

## Animation helpers

```ts
Animation.progress(frame, start, duration, "easeOut")   // 0..1, eased; holds outside the span
Animation.interpolate(frame, [[0, 720], [24, 360], [90, 360], [110, -200]], "easeInOut")
Animation.spring({ frame, fps, delay, stiffness: 170, damping: 26, mass: 1, from: 0, to: 1 })
Animation.keyframesUnsafe([{ frame: 84, value: 0 }, { frame: 108, value: 1, easing: "backOut" }])(frame)
Animation.stagger(index, each, start)                     // start frame of item `index`
Animation.typewriter(text, frame, { start, perFrame })    // the text typed so far
Animation.random(seed, ...keys)                           // [0, 1), same for the same keys
Animation.noise(t, seed)                                  // smooth [-1, 1), for drift and shake
```

Easings: `linear`, `easeIn`, `easeOut`, `easeInOut`, `backIn`, `backOut`, `elasticOut`, or any
`(t) => number`. A spring with low damping (8 to 12) overshoots; 20 to 30 settles cleanly. Springs
are in physical units, so they feel the same at any fps. `keyframes` (not `Unsafe`) is the Effect
version that fails with a `SchemaError` when frames don't move forward.

## Audio, voices, sound effects, captions

```ts
audio: {
  duckMusic: true,                       // music dips under every voice clip
  clips: [
    { source: { kind: "file", path: new URL("./assets/music.wav", import.meta.url) }, role: "music", gain: 0.5 },
    { source: { kind: "file", path: voUrl }, role: "voice", startFrame: 10, caption: "We just need a title card." },
  ],
}
```

- A clip: `source` (`{ kind: "file", path }` anything FFmpeg reads, or `{ kind: "wav", bytes }`),
  `startFrame`, `trimStartInFrames`, `durationInFrames`, `gain`, `role: "music" | "voice"`,
  `caption`, `speaker`, `filters`, `id`, `at`, `after`. Clips on a shot use the shot's frames.
- **A clip on a shot is cut off at the shot's end.** A whoosh across a cut, a sound that leads
  the next scene in (a J-cut) or trails the last one out (an L-cut), a reverb tail, a riser into
  the next shot: put them in the sequence's own `audio.clips`, at frames of the whole film
  (`startOf("next") - 8` with the template's `timeline.ts`), never on a shot.
- Audio that takes time to build is an Effect: `audio: Effect.sync(() => ({ clips: [...] }))`. It
  runs once, when sound or captions are first needed, so `corte frame` never waits for it.
- **Sound effects**, synthesized, nothing to license: `Sound.impact`, `click`, `clack`, `snip`,
  `shing`, `zap`, `powerDown`, `chop`, `kaching`, `pop`, and `Sound.whoosh({ length })`,
  `chime({ notes })`, `sweep({ from, to, length })`, `riser({ length })`, with lengths as
  `"0.8 seconds"`. Each is a sound; `Sound.clip(sound, { startFrame | at + offset | after + gap, gain })`
  places one in a sequence, and `Sound.custom(seconds, (age, noise) => sample, options)` makes a clip
  of your own.
- **Filters** on any clip: `{ kind: "highpass" | "lowpass", frequency }`, `{ kind: "drive", amount }`,
  `{ kind: "echo", delay, decay }`, and the chains `Audio.megaphone`, `Audio.radio`,
  `Audio.telephone`, `Audio.hall`.
- **Voices**: `Speech.say(text, { model, voice, language, speed, gain, caption, speaker, filters, id, startFrame | after + gap | at + offset })`.
  Each take is said on this machine the first time audio is needed, cached by its text and
  settings, trimmed, and captioned with its words unless `caption` says otherwise (`false` for none).

| Model | Speaks | Voices |
|---|---|---|
| `supertonic-3` (default) | 31 languages, `language: "es"`, `"fr"`, `"de"`, `"pt"`, `"ja"`, … | `F1`–`F5`, `M1`–`M5` |
| `kokoro` | English (US `af_*`, `am_*`; UK `bf_*`, `bm_*`) | `af_heart`, `af_bella`, `af_nova`, `am_michael`, `am_puck`, `bm_george`, `bm_fable`, … |
| `kitten-nano` | English, the lightest | `Bella`, `Luna`, `Rosie`, `Kiki`, `Jasper`, `Bruno`, `Hugo`, `Leo` |

  Install once with `corte install speech supertonic-3 kokoro kitten-nano` and add the runtimes to
  the project: `bun add onnxruntime-node phonemizer` (Kokoro and Kitten need `phonemizer`).
  Supertonic's license asks you to say the voice is machine-generated, in the credits for
  example, and to impersonate no one.
- **Captions** come from voice clips (`caption`, `speaker`). Burn them in with
  `captions: { lingerFrames: 6, draw: Captions.box({ fontSize, fill, speakerFill, family, background, opacity, bottom }) }`,
  or draw your own with `VideoUI.overlay(Caption, (caption) => ({ caption }))`, where `caption` is
  a `Captions.Active` with `text`, `speaker`, `age` and `remaining` frames. A caption that changes
  with the film reads the film's moment, cues included, from `h.reads.time`.
  `corte captions Film.ts --output film.srt` writes the same cues as SRT or VTT.
- `Movie.soundtrack({ prepared, output })` writes the mixed sound alone, as a WAV.
- A script that prepares a composition with `Space` or `Pixels.shader` in it provides
  `Pixels.Gpu.layer` beside `BunServices.layer` (the template's `soundtrack.ts` does); the `corte`
  command provides it already.

## Pixels and 3D

- `Pixels.source(name, { params: Schema, draw: ({ width, height, rgba }, params, inputs) => void })`
  draws straight RGBA. Bind it to its name, as Effect UI binds its definitions:
  `const Bend = Pixels.source("Bend", …)`. Names are unique in a composition, so a source that
  leaves its film takes the film as a prefix, as Effect UI's `"notes/SaveNote"` does:
  `Space.source("cubo/World", …)`. Declare it in `assets.sources`, show it with
  `h.pixels.source(Source.with(params)).geometry({ x, y, width, height }).style({ resolution, sampling })`. `draw`
  must be pure; pass the frame (or seconds) as a param for pixels that move. `prepare` instead of
  `draw` reads files once. `resolution` (a share of the pixels, such as 0.5) makes a costly
  source affordable while you iterate, and `sampling: "pixelated"` keeps its pixels square.
- **A shader over any scene: `Pixels.shader`.** A fragment shader in WGSL on the GPU, declared
  and shown like any source. A source's `inputs` are the `h.texture` children of its `h.pixels`,
  each drawn to RGBA first, so a shader can bend whatever a shot draws: fold it into a
  kaleidoscope, swirl it, ripple it, split its colors, recolor it by brightness, or draw from
  nothing (noise, fields, raymarched shapes). This is how the trip in the corte repository's
  `examples/turbina` (`shaders.ts`, `look.ts`) works:

```ts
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
h.pixels.source(Bend.with({ t: frame / 30, swirl: 1.5 }))
  .geometry({ x: 0, y: 0, width: 1920, height: 1080 })
  .children(h.texture.name("in").geometry({ width: 1920, height: 1080 }).children(scene))
```

  `shade(uv)` gets `uv` from 0 to 1 from the top left and returns straight RGBA from 0 to 1. It
  reads `params.<name>`, `canvas.size` in pixels, and each input by name: `sample(in, uv)` reads
  smoothly (clamped at the edges; mirror or wrap `uv` yourself), `textureLoad` exactly, and
  `bilinear` and `nearest` are samplers. `with` takes the params as the Schema's `make` does: a
  field with a constructor default may be left out, an optional one is 0 in the shader. A compile
  error fails the source with the line in `wgsl`. It's still pure: pass the time as a param, no
  state carries between frames. It runs where `Space` does (macOS on Apple silicon today) and
  costs about 3 ms a 1080p frame; the input's own drawing usually costs more. Keep a
  `Pixels.source` on the CPU for what isn't a pixel at a time (sorting a column) or needs doubles
  (a deep fractal zoom).
- `Space.source(name, { meshes, textures })` is a 3D world drawn on the GPU (native addon,
  macOS on Apple silicon today). Meshes: `Space.box({ width, height, depth, radius })`,
  `plane({ width, height, repeat })`, `sphere`, `cylinder`, `lathe({ profile })`,
  `extrude({ shape, depth })`, `combine(parts)`, `text(text, { font, depth })`,
  `file(url, { size })` for OBJ, glTF and GLB (skins and animation clips included).
  Textures: RGBA from code, or `Space.image(url, { sampling })`.
- Each frame passes a `World`: `camera` (`position`, `target`, `up`, `projection`:
  `{ kind: "perspective", fov }` or `{ kind: "orthographic", height }`, `focus: { blur }`),
  `light` (`direction`, `color`, `ambient`, `sky`, `ground`, `shadow: { softness }`), `things`
  (each `{ mesh, position, rotation, scale, color, texture, material, animation: { clip, time }, shadow }`,
  or a group with `things`), `lights` (`point`, `spot`), `sky`, `background`, `samples`, `fog`,
  `occlusion`, `bloom`, `outline`, `rays`.
- Materials: `{ roughness, metalness, emission, opacity, toon }`: chrome is
  `{ roughness: 0.15, metalness: 1 }`, glass `{ roughness: 0.05, opacity: 0.2 }`, neon
  `{ emission: 4 }` with `bloom`, cel shading `{ toon: 3 }` with `outline`.
- `Space.shutter({ samples, open }, (offset) => worldAt(frame + offset))` is motion blur.
- `Space.project(camera, box, point)` gives where a 3D point lands in the picture, to pin sharp
  labels and captions to 3D things. It is `undefined` behind a perspective camera.
- A 3D world inside `h.layer.resolution(1 / 3).pixelated().filters({ kind: "dither", palette })`
  is a 1-bit or Game Boy world, with sharp text outside the layer.

## The moment: windows and cues

Everything `VideoUI` draws sits under `Video.Time`, which shares the **moment** with the tree
below it, as Effect UI shared state, a `Video.Now`: `frame` (from the shot's start),
`durationInFrames`, `fps`, `at` (the same instant in the whole film, a `Moment`) and `cues` (every
cue of the film, in the shot's frames). A view lists it in `reads` and takes no frame prop.

A `Moment` is a point in the film in flicks, an integer that every common frame and sample rate
divides, so a frame and a sound at the same moment agree exactly. Read it with the `Moment` module:
`Moment.toFrame(now.at, now.fps)` is the film's frame (for the beat), `Moment.toSeconds(now.at)` its
seconds, and `Moment.progress(now.at, { from, to, easing })` how far a motion between two moments
has gone, linear unless eased. A `Moment` is an opaque value, as `DateTime` is, never a number, so
it can't be passed where frames or milliseconds go. `Moment.makeUnsafe("1.6 seconds")` makes one
(`Moment.make` gives an `Option`); spans between moments are `Duration`s. A view that reads the
moment:

```ts
const Reveal = Video.view({
  name: "Reveal",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const line = Video.cue(now, "line")
    return h.group(
      Backdrop(h, now),
      Video.during(h, { key: "title", from: line.start, durationInFrames: 45 }, (now) =>
        h.label.geometry({ x: 960, y: 540 })
          .style({ fontSize: 120, fill: "#FFFAED", anchor: "middle", opacity: Animation.progress(now.frame, 0, 8) })
          .children("THERE")),
      Video.during(h, { key: "credits", from: 90 }, () => Credits(h, {})),
    )
  },
})
```

- `Video.during(h, { key, from, durationInFrames }, (now) => ...)` is a window, as Remotion's
  `<Sequence from>`: it draws only inside its frames, and there its moment counts from `from`,
  frames and cues alike. Components inside read that moment. Windows nest. Each is keyed by where
  it opens and how long it lasts; two that open and last alike need a `key` each, or they fail,
  naming `TimeProvider[key]`. Use one instead of `frame < at ? [] : [...]` and `frame - at` sums.
- **Read the moment once, as `now`, and call each window's moment `now` too.** Inside a window,
  `now` is then the window's; `h.reads.time` is still the view's, so don't read it there.
- Helpers take the moment as an argument, `(h, now: Video.Now) => Video.Content`, and can open
  windows of their own.
- `Video.cue(now, name)` is a cue in the moment's frames. A name the film doesn't have fails the
  frame with a typed `MissingCue`, listing the names it has.
- Rendering a view that reads the moment, or opens a window, with no moment above it doesn't
  type-check.
  `VideoUI.composition`, `shot` and `overlay` provide one, and so do `VideoUI.prerender` and
  `VideoUI.mount` given `{ moment }`.

## Frames of the film inside the film

Every frame is a function of its number, so any frame can draw any other: draw another shot's
`Part` at another moment. That makes devices that cost a video editor a render pass:

- **A cold open**: the first shot draws a moment from the peak (`peak(h, peakFrom + frame, ctx)`),
  then the film starts from its beginning. Turbina opens this way.
- **A recap or a wall of everything**: one frame tiles earlier shots at their best frames, as
  Cuadro's finale does with every era.
- **A film within the film**: a screen, a TV or a projection shows another shot, live
  (`h.texture` on a 3D screen, or a clipped group in 2D); a film's past eras play inside its
  present (Cuadro's `ctx.film(h, frame)`).
- **Recursion**: a TV that shows the shot it is in, zooming into itself on a loop.

Draw the called part `Video.at` its own moment, so its windows and cues count from its start and
not from the shot that draws it. Another stretch of the same film is said by where it starts, in
this shot's frames, how long it lasts and which of its frames to draw; its cues move into its
frames and its `at` follows; a `frame` between two, such as `now.frame / 2`, is slow motion.
Something with a timeline of its own takes its whole `now`, made with `Video.makeNow`, whose `at`
follows from its frame unless given:

```ts
Video.at(h, { key: "callback", from: startOf("hook") - startOf("landing"), durationInFrames: lengthOf("hook"), frame: 0 }, (now) => Hook(h, now, ctx))
Video.at(h, { key: "reel", now: Video.makeNow({ frame, durationInFrames, fps }) }, (now) => Reel(h, now, ctx))
```

The template's `ctx.shot(h, name, frame)` does the first.

## The CLI

Run it as `bunx corte <command>` in a project (`bun run corte <command>` inside the corte repo).

| Command | Use it to |
|---|---|
| `corte preview Film.ts [--port 3210]` | Serve a live preview that redraws on save. Long-running: start it in the background and give the user the URL |
| `corte frame Film.ts --at 45 [--scene hook] --output out/f.png` | Render one frame to PNG, then look at it. `--at` takes a frame, seconds (`1.6s`) or a timecode (`00:00:01:18`), and the answer names the frame and its timecode |
| `corte strip Film.ts [--scene hook] --frames 0,12,1.5s --output out/s.png` | A labeled contact sheet of chosen frames (up to 24, frames or moments), or `--samples 8` evenly spaced: the fastest review of motion |
| `corte timeline Film.ts [--json]` | Every shot's frame range, every clip at the length it was said, every cue, and warnings (voices that overlap, voices cut short) |
| `corte inspect Film.ts --at 120 [--json]` | The scene IR of one frame: positions, sizes and text as the renderer sees them |
| `corte render Film.ts --output out/film.mp4 [--scene hook] [--backend skia-cpu] [--concurrency 4]` | Export `.mp4` (H.264, no alpha), `.mov` (ProRes 4444, alpha), `.webm` (VP9, alpha) or `.gif` |
| `corte captions Film.ts --output out/film.srt` | Subtitles as SRT or VTT |
| `corte install speech [models]` | Download speech models once |

`--backend skia-cpu` (macOS ARM64) decodes images once and is faster on image-heavy films; it is
also what the preview and strips use when passed. A long film renders faster scene by scene in
parallel (`--scene`), joined with FFmpeg's concat demuxer and one soundtrack from
`Movie.soundtrack`: see `project.md`.

## Errors you will meet

Each error says why in a `reason`, which is also its `cause`: match one with
`Effect.catchReason("AssetError", "NoDefaultFontError", (reason) => …)`. Under `--json`, the
command answers with `code` (the error, `asset_error`) and `reason` (`no_default_font_error`), and
with `next: "corte doctor"` when something isn't installed.

| Error | Means |
|---|---|
| `FrameError` with `InvalidSceneError` ("Frame N is not a valid scene: …") | A geometry or style field has the wrong shape: a color that isn't `#RRGGBB`, a NaN from a division by zero, path data that doesn't start with a move or leaves a command unfinished. The message names the field |
| `FrameError` with `FrameOutOfRangeError` or `OutsideSceneError` | A frame past the end of the film or of the `--scene`; frames count from 0 |
| `MissingAsset` | Text names a font key, or an image or video names an id, that `assets` doesn't declare |
| `SequenceError` with `DuplicateScene`, `TransitionTooLong`, `CueOutsideScene`, `DuplicateCue` | The shot list is invalid; fails in `prepare`, before any frame |
| `MissingCue` | A shot asked for `at.cue(name)` that nothing declares; the message lists the known names |
| `SceneTreeError` with `ComponentFailedError` | A view threw: which component and what it threw |
| `AssetError` with `NoDefaultFontError`, `SameFaceError`, `AssetUnreadableError`, `NotAFontError`, `NotAnImageError`, `AssetNameTakenError`, `FfmpegUnavailableError`, … | A declared font, image or video can't load; fails before the first frame, naming the asset and its file |
| `SourceError` with `InvalidParamsError`, `DrawFailedError`, `PartUnreadableError`, `GpuFailedError`, … | A pixel source or 3D world failed, named by `source`. `PartUnreadableError` holds the `SpaceError` of the mesh or texture it couldn't read; `GpuFailedError` holds the `GpuError`, whose `GpuNotInstalledError` means the native 3D renderer isn't on this machine |
| `SpaceError` with `InvalidObjError`, `InvalidGltfError`, `MeshUnreadableError`, `UnknownMeshFormatError`, … | `Space.obj`, `Space.gltf` or `Space.glb` can't read a mesh. In a render it arrives inside a `SourceError`'s `PartUnreadableError` |
| `RasterError` with `RasterFailedError`, `BackendNotInstalledError`, `BackendLoadError`, … | The rasterizer couldn't draw; `BackendNotInstalledError` means the skia-cpu backend has no build here: use `--backend resvg` |
| `SpeechError` | A model isn't installed, a voice doesn't exist for that model, or its runtime package is missing |
| `EncoderError` with `FfmpegFailedError` or `FfmpegUnavailableError` | FFmpeg isn't on `PATH`, or lacks libx264 or libvpx; the end of its log is attached |
