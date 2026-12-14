---
name: corte
description: Writes, checks and renders videos in TypeScript with corte (Effect UI views drawn frame by frame, a timeline in film time, FFmpeg encoding). Use whenever the user wants a video, animation, motion graphic, explainer, launch or product video, ad, social clip, title card, music video, data story or any rendered MP4 made with corte, or asks to change, fix, check, speed up or render a corte film (Video.view, Film.make, corte preview, corte render), even if they don't name corte. Covers starting a project, how a film is written, reading the API with `corte docs`, anti-slop craft, sound, voices, music, captions and 3D, and verifying renders with frames, contact sheets, loudness and rhythm. For multi-director exploration or films over ~45 s, pair with the corte-director skill.
license: MIT
compatibility: Requires Bun, FFmpeg and the corte package. 3D (Space) draws on macOS, Linux (Vulkan) and Windows. Spoken lines need `corte install speech`.
metadata:
  version: "0.3.0"
---

# Making videos with corte

A corte film is a TypeScript file: a **timeline**, an Effect in film time that puts shots on
screen, plays sounds and says lines, and **views**, Effect UI functions that draw a frame from the
moment and the props the timeline gave them. Run commands with `bunx corte <command>` (`bun run
corte <command>` inside the corte repo); every command takes `--json`.

**This skill says how a film is written. The API is in `corte docs`,** read from the TSDoc of the
corte you have installed, so it is never out of date:

- `bunx corte docs`: every module, with what it's for.
- `bunx corte docs Space`: a module's exports, each with its first line.
- `bunx corte docs Space.Material`: one export, its signature, its whole TSDoc with examples, and
  what goes inside it (fields, options, methods), each with its own TSDoc.
- `bunx corte docs Video.H.label.style`: deeper, down any field or method. `Video.H` is `h` in a
  `Video.view`, `Space.H` is `h` in a `Space.view`.
- `bunx corte docs "area light"` or `bunx corte docs softbox`: text that isn't a name searches
  names and TSDoc, so you can start from what you want to make.

Read the docs of what you're about to use before writing it, and let `bunx tsc` and the errors
tell you the rest: every error says what to change.

## Decision precedence

1. **Technical & safety (mandatory)**: pure deterministic frames, readable files, truthful facts
   about real subjects, ≤ 3 high-contrast full-frame flashes/s (WCAG 2.3.1), readable contrast on
   informational text and captions (≥ 4.5:1 normal, ≥ 3:1 large, WCAG 1.4.3), platform codecs,
   safe areas and loudness when delivering to a platform.
2. **Brief & references**: the user's direction and references override every stylistic default
   here (minimalism, silence, small subjects, slow holds, off-beat cuts, dense copy).
3. **Perceptual basics**: legible at viewing size, clear hierarchy, A/V sync (no early impact
   transients), speech clear over music when it must be understood.
4. **Adaptable craft**: derive look, pacing, motion and sound from the subject and genre; never
   apply one house style to every film.

## Plan fast, avoid slop

1. Confirm the essentials from the brief: purpose, audience, format, length, tone, supplied assets
   or references. **Never invent facts** about a real product or person.
2. A reference video or stills: run the lean check in `references/reference-analysis.md` first.
3. Unspecified: 1920×1080 at 30 fps (1080×1920 for vertical short-form), the user's language,
   narration only if wanted. When the cut follows sound, set voice and music timing first.
4. Long narrative films (> ~45 s) or competing creative pilots: pair with **corte-director**.

Red flags when they appear by default, without a reason in the brief: an unmotivated fade from
black or logo sting; everything entering with the same fade-and-slide-up, or moving at once; the
whole frame pulsing or shaking on every beat; crossfades on every cut; styling unrelated to the
subject (default Inter, centered white on flat dark, purple gradients, rounded card grids,
decorative grain and glow); marketing filler ("Introducing", "Unleash") or narration reading the
screen aloud; drift on settled titles; a film about corte itself.

Keep timing, marks, voices, captions, music and mix in TypeScript and `assets/`, so a revision
re-times everything downstream. Don't cut, retime or grade the rendered MP4 in FFmpeg beyond
delivery.

## How a film is written

```ts
import { Animation, Captions, Easing, Film, GoogleFonts, Moment, Sound, Speech, Tempo, Video } from "corte-video"
import { Foley } from "corte-video/kit"
import { Effect, Schema } from "effect"

// Voices, sounds and views are made once, at module scope, each with its own name.
class Narrator extends Speech.Voice<Narrator>()("film/Narrator", { speaker: "NARRATOR" }) {}
const drone = Sound.synth("drone", { length: "6 seconds", render: (age) => 0.05 * Math.sin(2 * Math.PI * 110 * age) })

// A view: a pure function of the moment and its props, drawn on every frame of its shot.
const Hook = Video.view({
  name: "Hook",
  props: Schema.Struct({ punch: Moment.Moment, line: Moment.Range }),
  reads: { time: Video.Time },
  view: (h) => {
    const { punch, line } = h.props
    const now = h.reads.time
    // 0 until the punch, up to 1 in 0.4 seconds from it, a little past and back.
    const pop = Animation.progress(now, { start: punch, length: "0.4 seconds" }, { easing: Easing.backOut })
    const read = Animation.progress(now, line) // through the line, as it's said
    return h.group
      .overlap({ align: "center" })
      .style({ fill: "#141222" })
      .children(
        h.label.style({ fontSize: 120, fill: "#FFFAED", transform: { scale: pop } }).children("Hook."),
        h.rect.geometry({ align: { x: "start", y: "end" }, width: `${100 * read}%`, height: 12 }).style({ fill: "#FFFAED" }),
      )
  },
})
const Reveal = Video.view({ name: "Reveal", view: (h) => h.group.style({ fill: "#FFFAED" }) })

// The timeline: `yield*` is "then", `Effect.sleep` a pause, and a shot lasts while its program runs.
const timeline = () =>
  Effect.gen(function* () {
    yield* Sound.play(drone, { gain: 0.5 }) // from the film's start, under every shot
    yield* Film.shot(
      Hook,
      Effect.gen(function* () {
        const punch = yield* Film.now // a mark: this moment
        yield* Sound.play(Foley.impact())
        yield* Effect.sleep("0.3 seconds")
        const line = yield* Narrator.say("This is the hook.") // waits until it's said
        yield* Tempo.next("bar")
        return { punch, line: { start: line.start, end: line.end } } // the view's props
      }),
    )
    yield* Film.shot(Reveal, { length: "2 seconds" })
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

What that shows, and what holds for every film:

- **A frame is a function of where it falls.** Frames are drawn in any order, several at once. A
  view never reads a clock, `Math.random()`, a counter or anything a previous frame left:
  randomness is `Animation.random(seed, ...keys)` and `Animation.noise(t, seed)`, and a state that
  evolves is stepped by the timeline or by `Animation.simulate`, then read by moment. Seeking is
  free, so `corte frame --at 900` costs what frame 0 costs.
- **The timeline returns marks; views key to them.** Return the moments things happen (`Film.now`,
  a line's `start` and `end`, a sound's points) as the shot's props, and animate over a **window**
  that opens on one: `{ start: mark, length }`, `{ start, end }`, `{ end, length }` (a lead-in) or
  `{ last }`. Never write a time of the film inside a view: a revision moves the mark and the
  picture follows. `Video.within(now, window)` says whether a window is open, `Video.since(now,
  mark)` gives seconds since a mark.
- **Lengths are words**, `"0.4 seconds"`, `"66 millis"`, `"1 frame"`: a bare number doesn't
  compile. Choose the unit the edit should keep: time for a pause or a sound, frames for a flash,
  beats for music (`Tempo.next("bar")`, `Tempo.beats(8)`), a mark for anything lined up with
  something else. A view computes in seconds: `now.age`, `now.remaining`.
- **The timeline is laid out before any frame**, and may run several times while voices are said.
  It only places shots, sounds and lines: nothing in it waits on a file, the network or a promise.
  Data from outside comes in a Layer the film provides (`Film.provide([..., script])`), read with
  `yield*`. Make views, sounds, voices and assets once, at module scope, each with its own name.
- **A shot is a view on screen while its program runs.** `{ length }` makes it exactly that long,
  `{ atLeast }` at least. The film lasts as long as its picture. Sounds and lines play on past a
  cut (J and L cuts, tails); what a shot's Scope started, a `Sound.loop` or a fork, stops at it.
  Most shots cut; `transition` blends one over the cut without changing the film's length.
- **The film's module exports `Film.entry(film)` as default.** There, a voice nobody cast, a tempo
  nobody gave or a service nobody provided is a type error that names it.

### Views and layout

- A view reads what the film shares through `reads` (`Video.Time`, `Video.Size`, `Video.Fonts`,
  `Cut.Cut`) and everything else as `props` with a Schema. Parts of a view are view functions, as
  in Effect UI: CapitalCase, `h` first, returning the builder with no return type, so the caller
  can chain on it: `const Card = (h: Video.H, title: string) => h.group…`, then
  `Card(h, "Brief").style({ opacity: 0.8 })`. A component is drawn inside another as a child.
- `.geometry(...)` places and sizes, `.style(...)` paints; a later `.style` adds to an earlier one.
  Layout works as Flutter's: a group gives each child its room, the child says its size, the group
  places it. Lay frames out with groups, `align`, `.row`, `.column` and `.grid`, sized in `"%"` and
  `"fill"`, so the same view makes 16:9 and 9:16; pin with `at` only what moves on its own path.
  `translate` and `transform` move a child from its laid-out place without moving the others.
- Text goes only in `h.label` (spans inside it). Fonts are values: `GoogleFonts.Lora({ weight })`
  or `Assets.font`, one face per value. Unstyled text is 16 px black, as in CSS. Split kinetic type
  into spans of one label, never into labels placed by hand.
- Files are values declared once (`Assets.image`, `Assets.video`, `Assets.sound`, `Assets.model`)
  and drawn directly; an SVG is drawn as vectors.

### Sound, voices, captions

- `Sound.play` starts a sound where the timeline is and goes on at once; `sync` names the point that
  lands now (a whoosh's `"peak"` on the cut). Every sound has a role, `effects`, `music`,
  `ambience` or `dialogue`, and a place in the mix: `gain`, `pan`, `filters`, `through` a group.
- A change to the mix lasts while the effect it's piped into runs:
  `Narrator.say("…").pipe(Mix.fade("music", { to: 0.3 }))`. Wrap the timeline in
  `Futz.underDialogue()` to duck music under speech.
- Voices are roles, each a class, cast once in `Film.provide`. `say` waits until the line is said
  and returns its marks. Captions come from the lines.
- A picture that follows the music reads it, never guesses it: `Mix.listen` in the timeline, then
  `Cut.level(cut, listening, now.at, { relative: true })` in the view.

### 3D

A `Space.view` draws a world with `h.world.camera(camera).environment(...).children(...)`, and a
`Video.view` mounts it with `h.space(World(h, {}))`. Color is linear light, as in Blender: half
the light is `#BCBCBC`, so ambient and bloom thresholds are small, and `tone: "agx"` rolls off what
passes white. Scale, then turn, then move; +y is up and a mesh's front is +z. Don't guess angles or
compute positions: give a thing a `target` to face, an `anchor` to turn round, a `Space.curve` to
ride, a hit (`Space.hit`) to stand on, and let `corte frame` say where everything landed. A beam
in the air is fog that scatters the light, not a cone you draw. Motion that depends on where
things were is stepped in the timeline (`Physics.simulate`, a `Space.simulation` for thousands of
elements, `Animation.simulate` for a few values) and read by moment. Parts of a world are view
functions taking `Space.H`; outside a view, `Space.tags` makes the same builders. Start from
`corte docs Space` and `corte docs Space.H`.

## Where things are in the API

| To | Read |
|---|---|
| Lay out a film, shots, overlays, nests, props from JSON | `Film`, `Footage` (a nest plays as footage) |
| Animate: progress, interpolate, random, noise, easings | `Animation`, `Easing`, `Video.within`, `Video.since`, `Video.during` |
| Draw 2D: shapes, text, images, video, layers, masks | `Video.H` (and each tag: `Video.H.label`, `Video.H.layer`, …), `Text`, `Path` |
| Move a camera over a drawing or footage | `Camera`, `Video.ref` |
| Shaders, pixel art, filters, looks | `Pixels`, `Filters`, `Look` (kit) |
| 3D: shapes, models, materials, lights, GPU programs | `Space`, `Space.H`, `Space.Material`, `Space.Environment` |
| Bodies that fall and collide; limbs that reach | `Physics`, `Kinematics`, `Rig2D`, `Gesture` (kit) |
| Sound, music, the mix | `Sound`, `Mix`, `Tempo`, `Foley` and `Futz` (kit) |
| Voices and captions | `Speech`, `ElevenLabs`, `Captions` |
| Read the film from a view: other shots, the beat, levels | `Cut`, `Moment` |
| Titles, typing, karaoke, text morphs | `Typography` (kit) |
| Test or render from code | `Movie`, `Film.prepare`, `Film.still` |

Catalogs (`Foley`, `Futz`, `Look`, `Typography`, `Material`, `Gesture`) import from
`corte-video/kit`; everything else from `corte-video`.

## Verify, in proportion

Always read any PNG you generate. Keep checks proportional (`references/review.md`):

- **Small edit** (copy, color, one tweak): `bunx tsc` → `bunx corte check Film.ts --shot <Shot>` →
  `corte frame` or `corte strip` on the touched frames → render.
- **New film or shot**: `bunx tsc` → `bunx corte check Film.ts` → `corte strip` on key moments and
  cuts (read it) → `corte render Film.ts --output out/film.mp4`.
- **When relevant**: `corte timeline` (multi-shot timing, voices, beats), `corte listen
  --loudness -14` (speech or a full mix), `corte motion` or `corte frame --focus` (trajectories,
  joints, alignment), `corte rhythm Film.ts out/film.mp4` (long or music-cut films; its flags are
  questions, never verdicts).

Start `bunx corte preview Film.ts` in the background only when the user wants live playback.

| Command | For |
|---|---|
| `new <dir> [--template film]` | A starter, or the multi-shot template (`references/project.md`) |
| `doctor --json` | What this machine has: renderer, GPU, voices, tools |
| `docs [name]` | The API, from this copy's TSDoc |
| `timeline` | Where each shot, sound and line lands, with warnings |
| `check [--safe-area]` | Every frame built: missing assets, overflows, missing glyphs, safe areas |
| `strip --frames … \| --samples n` | A labeled contact sheet, of a film or any video |
| `frame --at … [--focus View] [--region …] [--measure]` | One frame, a crop, or its cost; `--json` says what it shows |
| `inspect --at … --json` | Each node's box and text |
| `motion --view Name` | A view's path, speed, jumps |
| `snapshot save \| check \| forget` | Approve frames, then see which changed |
| `listen [--loudness -14]` | Loudness, true peak, speech over music, the words a recognizer hears |
| `rhythm Film.ts film.mp4` | Pacing, beat sync and loudness over time |
| `find --text … \| --changes` | When words or changes show in footage or frames |
| `render --output film.mp4 [--shot] [--range] [--loudness -14] [--incremental]` | MP4, MOV, WebM, GIF or `.wav` |
| `captions --output film.srt` | SRT or VTT |
| `install speech \| hearing \| reading \| skill`, `generate image` | Voices, Whisper, OCR, skills, pictures (`references/tools.md`) |

Commands that take a film take `--shot`, `--range` and `--nest`. Under `--json`, an error is a
`code`, a `message` and `next`, the command that fixes it.

## Gotchas

- MP4 has no alpha (use MOV or WebM); GIF has no sound. Render with `--loudness -14` for the web or
  `-23` for broadcast unless the film is meant to be quiet.
- `video.fps` is a whole number, or NTSC's as a division, `30000 / 1001`.
- Variable fonts mis-measure: use static faces. Set `defaultFont`, and `fallbackFonts` for glyphs
  it lacks. A label pinned with `at` sits there by its top-left; `anchor: { y: "baseline" }` puts
  its baseline on the point.
- Opacity and color must not overshoot: ease them with a curve that stays in [0, 1].
- Split text into letters with `Intl.Segmenter`, never `[...text]`, which cuts accents and emoji.
- A `SceneTreeError` naming a view and `NaN` is usually a division by a length that can be 0.

## References (open only when needed)

| File | Open when you need |
|---|---|
| `references/reference-analysis.md` | Matching or adapting a supplied reference clip or stills |
| `references/design.md` | Safe areas, platform formats, contrast and flash rules, tokens |
| `references/motion.md` | Timing regimes, easing, overshoot, stagger, cut mechanics |
| `references/sound.md` | Loudness specs, spotting, voice casting, A/V sync, verifying a mix |
| `references/score.md` | A synthesized score: tempo map, instruments as math, mixing without ears |
| `references/project.md` | Multi-shot layout, beat grids vs voice-led timing, long renders, credits |
| `references/tools.md` | Blender, image generation, stock assets, transcription, fonts, FFmpeg |
| `references/review.md` | Perception limits, checking a drawing part by part, `corte rhythm`, render profiling |
| `templates/film/` | The multi-shot scaffold `corte new --template film` creates |
