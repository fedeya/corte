---
name: corte
description: Make, edit, check and render videos in TypeScript with corte. Use for films, animation, motion graphics, product shots, explainers, title cards, ads, music videos and social clips, even when the user doesn't name corte. Covers 2D, 3D, sound, speech, captions, and debugging a corte film or render.
license: MIT
compatibility: Bun, FFmpeg and corte-video. Spoken lines need corte install speech.
metadata:
  version: "0.3.0"
---

# Making a film with corte

Keep the film editable. A short film fits in `Film.ts` beside `assets/`. For a new project run
`bunx corte new <dir>` and work inside it. For several shots use `--template film`. In an existing
project read the film first. Run commands as `bunx corte …` there or `bun run corte …` inside
the corte repo. Use `corte doctor` for setup and `corte <command> --help` for flags.

## Decide what the viewer should notice

- Take the subject, tone, format, length, language and assets from the brief. Check claims about
  real subjects. Default to the user's language, 1920×1080 at 30 fps, or 1080×1920 for vertical.
  Add narration only when wanted. If speech or music leads, lay it down before timing the picture.
- Pick the moment that sells the idea. Compose that frame first, including space for any text.
  Decide what changes on either side and where the eye lands across the cut. Let the brief
  override stylistic defaults. Question any generic intro, decorative card grid, repeated
  fade-and-slide, unmotivated camera shake or voice reading the screen aloud.
- Keep captions and information legible at delivery size. Check contrast over moving backgrounds
  (4.5:1 for normal text, 3:1 for large) and platform safe areas. Avoid rapid flashes, especially
  saturated red. Never exceed three high-contrast full-frame flashes in a second.

## Open only the guides this shot needs

| When deciding how to… | Read |
|---|---|
| Match a supplied clip or still | `references/reference-analysis.md` first |
| Frame, light and shade a 3D scene, diagnose a flat render | `references/3d.md` |
| Stage movement, land type, time cuts or a camera | `references/motion.md` |
| Spot sounds, cast voices, sync and mix | `references/sound.md` |
| Compose a score in code | `references/score.md` |
| Choose typography, palette, safe areas or delivery format | `references/design.md` |
| Structure several shots, credits, beat grids or long renders | `references/project.md` |
| Source assets, transcribe, use fonts or external tools | `references/tools.md` |
| Inspect a problem, profile a render or verify delivery | `references/review.md` |

For competing creative approaches or a long narrative (roughly 45 seconds or more), pair with
`corte-director`.

## Look up just what you'll write

`corte docs` reads the installed package's TSDoc. Start with the narrowest question.

- Know the name? `corte docs Video.H.label.style` gives its signature, examples when present
  and an index of fields. Append a field to read it. Add `--full` to compare all siblings.
- Know the effect? Search for it before writing your own version or ruling it out. Try
  `corte docs rain` or `corte docs "area light"`. Follow the examples to see which pieces work
  together. A miss means the words didn't match. Try another term or the underlying technique.
  In this repo the first query builds the index, including local films in `examples/`.
- Exploring? `corte docs` lists modules. `corte docs Space` groups exports by category.
  `Video.H` and `Space.H` index the two views' builders, called `h` in code.

Start with `Film` for shots, `Video.H` for layout, text and images, `Path` for drawing,
`Animation` and `Easing` for motion, `Camera` for a move over a drawing, `Space` for 3D,
`Physics` for collisions, `Assets` for files, `Sound`, `Tempo` and `Mix` for audio,
`Speech` and `Captions` for lines. Import these from `corte-video`. Editable recipes
(`Foley`, `Futz`, `Look`, `Typography`, `Material`, `Gesture`) come from `corte-video/kit`.

## Write the edit once

The timeline places shots and sounds. A shot stays on screen while its program runs.
Return marks from that program as props. A view draws any frame from its props and clock.

```ts
import { Animation, Easing, Film, Moment, Sound, Video } from "corte-video"
import { Foley } from "corte-video/kit"
import { Effect, Schema } from "effect"

const click = Foley.click()
const Title = Video.view({
  name: "Title",
  props: Schema.Struct({ hit: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const reveal = Animation.progress(h.reads.time,
      { start: h.props.hit, length: "0.3 seconds" }, { easing: Easing.easeOut })
    return h.group.overlap({ align: "center" }).style({ fill: "#18241F" }).children(
      h.label.style({ fontSize: 112, fill: "#F3EEDB", opacity: reveal }).children("Field notes"),
    )
  },
})

export default Film.entry(Film.make({
  video: { width: 1920, height: 1080, fps: 30 },
  timeline: () => Film.shot(Title, Effect.gen(function* () {
    yield* Effect.sleep("0.4 seconds")
    const hit = yield* Film.now
    yield* Sound.play(click)
    yield* Effect.sleep("2 seconds")
    return { hit }
  })),
}))
```

- Change the pause once and the click and title move together. Write lengths with units.
  `Sound.play` continues immediately, a voice's `say` waits and returns the line's range.
  Use `Film.provide` to cast voices and set tempo. The picture sets the film's length, so
  leave room for the last tail. For a fixed shot use `Film.shot(View, { length: "2 seconds" })` or
  `Film.shot(View, program, { length: "8 seconds" })` to hold after its program finishes.
- Create named views, sounds, voices and assets once at module scope. Timeline layout can
  repeat. Keep I/O out of it and provide external data through layers. Frames can render in
  any order. Use seeded `Animation.random`, read simulations by moment and never depend on
  a previous frame, wall time or mutable globals.
- Groups lay out their children. Use rows, columns, grids and alignment for relationships,
  `.geometry` for size and placement, `.style` for paint and transforms. Move from the laid-out
  position with `translate`. Put styled words in spans of one label. A span contains text.
  Use static font faces and set fallbacks for missing glyphs.

## Check what ships

1. Run `bunx tsc` and `corte check Film.ts`. For a local edit restrict checks to the touched
   shot with `--shot`. Fix missing assets, glyphs and unintended overflow.
2. Run `corte strip Film.ts --samples 8 --output out/strip.png` or use `--frames` for key poses
   and both sides of cuts. **Open every PNG you make.** Inspect a detail with `corte frame`,
   boxes with `corte inspect`, trajectories with `corte motion`. Use `--json` for measurements.
3. Check timing with `corte timeline` for beats, lines and cuts. For a mix run `corte listen Film.ts`.
   Keep speech clear, sync transients to contact and match loudness to the destination.
4. Render with `corte render Film.ts --output out/film.mp4`. Check the encoded file with
   `ffprobe` and sample it with `corte strip`. For music-led or long edits run
   `corte rhythm Film.ts out/film.mp4`. Investigate flags against the brief before changing the cut.
5. Deliver the local video and editable source with assets. Keep revisions in the source.
   Start `corte preview` only when the user asks for live playback.
