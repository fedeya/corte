---
name: corte
description: Writes, checks and renders videos in TypeScript with corte (Effect UI views drawn frame by frame, a timeline in film time, FFmpeg encoding). Use whenever the user wants a video, animation, motion graphic, explainer, launch or product video, ad, social clip, title card, music video, data story or any rendered MP4 made with corte, or asks to change, fix, check, speed up or render a corte film (Video.view, Film.composition, corte preview, corte render), even if they don't name corte. Covers starting a project from the film template, the API, reference analysis, adaptive design, motion, sound, voices, music, captions and 3D, and verifying the result with frames, contact sheets, motion paths, snapshots, loudness and rhythm (corte rhythm). To develop an idea into a film first (competing pilots screened side by side, story reels, critique, the person's taste), pair it with the corte-director skill.
license: MIT
compatibility: Requires Bun, FFmpeg and the corte package. 3D (Space) draws on macOS, Linux (Vulkan) and Windows. Spoken lines need `corte install speech`.
metadata:
  version: "0.2.0"
---

# Making videos with corte

corte renders video from TypeScript (`Film.composition`): size, frame rate, declared `assets`, and a
**timeline** (an Effect in film time where `yield*` sequences events and `Effect.sleep` pauses).
Shots are Effect UI views (`Film.shot(View, program)`); `corte` previews, renders, and gives you
inspectable evidence (frames, contact sheets, motion paths, timelines, loudness, rhythm).

Run commands with `bunx corte <command>` (or `bun run corte <command>` inside the corte repo).
Load `references/corte-api.md` while writing code, and load **only** the 1–2 additional references
relevant to the current task — skip craft references for localized fixes.

## Decision precedence

When rules or preferences pull in different directions, resolve them in order:

1. **Technical correctness, safety, and delivery constraints (mandatory)**: pure deterministic
   frames, declared valid assets, truthful facts about real subjects, photosensitive flash safety
   (≤ 3 high-contrast full-frame flashes/s), readable contrast for informational text and captions
   (≥ 4.5:1 normal, ≥ 3:1 large), platform codecs/loudness/safe areas when a destination requires
   them.
2. **Brief, audience intent, and supplied references**: user direction — including minimalism,
   silence, wide framing, small subjects, off-beat cuts, dense copy, or a reference's aesthetic —
   always overrides stylistic defaults.
3. **Perceptual principles**: legibility at actual viewing size, visual hierarchy, attentional
   continuity (or deliberate rupture), A/V sync tolerances, and speech-over-bed intelligibility.
4. **Craft conventions**: timing, framing, editing, sound, and score patterns in the references are
   adaptable starting points when the brief is open — never universal laws.

## Plan before writing code

1. **Brief**: confirm purpose, audience, tone, format/platform, length, and existing assets or
   references. Ask for missing essentials once in the user's language. **Never invent facts** about
   a real product or person.
2. **Supplied reference**: if the user gave a video, stills, or brand system, inspect it first
   (`references/reference-analysis.md`) before choosing palette, motion, or cuts.
3. **Derive choices from subject, genre, and audience**:
   - Unspecified fallbacks only: 1920×1080 at 30 fps (1080×1920 for vertical short-form); user's
     language; narration only when the piece wants a voice.
   - Cut to music or voice? Establish the tempo map or voice lines first (`references/project.md`).
   - For long narrative films (> ~45 s) or open multi-direction exploration, pair with
     **corte-director** when installed.

### Defaults that make a film look generated (question, don't ban)

None of these are forbidden — each can be the right choice when motivated by the brief. Treat them
as a smell check only when they appear without a reason: unmotivated fade from black or blank frame
0; every element entering with the same fade-and-slide-up; whole-frame pulsing/flashing on every
beat; crossfades on every cut; generic fallback styling (unexamined default Inter, dark screen with
centered white copy, purple gradients, identical card grids, decorative glow/grain/vignette);
filler copy ("Introducing", "Unleash", "Seamless") or narration that merely reads the on-screen
text aloud; making the film about corte itself.

### The film is its files

Keep timing, marks, voices, captions, music, and mix in TypeScript + `assets/` so revisions re-time
downstream automatically. Do not cut, join, retime, or grade the MP4 in FFmpeg beyond delivery
steps (loudness, platform bitrate cap).

## Start a project

1. `bunx --package corte-video corte doctor --json` — check Skia, FFmpeg, GPU (3D/shaders), voices,
   generators, Blender, `uv`.
2. `bunx --package corte-video corte new my-film --json` (starter) or `--template film` (multi-shot
   scaffold with tempo map, narrator, score, captions). A short single-shot film can live in
   `Film.ts` alone.
3. Render an early contact sheet: `bunx corte strip Film.ts --samples 8 --output out/first.png` and
   read the PNG.

## Proportional verification

Match checks to edit scope (`references/review.md`). Always read any PNG you generate.

- **Localized edit** (copy fix, color tweak, single-element offset): `bunx tsc` → `bunx corte check`
  → `corte frame` or `corte strip` on the touched frames (or `corte snapshot check`). Skip
  full-film `rhythm`, `timeline`, and creative audits.
- **New shot or timing/motion edit**: add `corte timeline`, `corte motion` on moving views, and
  `corte strip` across adjacent cuts. Build the riskiest shot first as a proof.
- **Full delivery**: add `corte listen` (when audio exists), `corte rhythm Film.ts out/film.mp4`
  (diagnose flags against the brief; never auto-"fix" intentional stillness or silence), `ffprobe`
  + `ffmpeg -v error -i out/film.mp4 -f null -`, plus required captions/variants/`assets/CREDITS.md`.

Start `bunx corte preview Film.ts` in the background when the user wants live playback, and
preserve any manual edits they make.

### Commands

| Command | Purpose |
|---|---|
| `new <dir> [--template film]` | Initialize a starter or multi-shot film project |
| `doctor` | Report installed rendering, voice, hearing, reading, and generation capabilities |
| `timeline` | List shots, transitions, sounds, lines, silences, and timeline warnings |
| `check [--safe-area]` | Catch undeclared assets, build failures, overflows, missing glyphs, safe areas |
| `strip --frames … \| --samples n` | Labeled contact sheet (up to 24 frames) |
| `frame --at … [--focus View] [--measure]` | Single frame, zoomed crop for fine alignment, or perf measurement |
| `motion --view Name [--output paths.png]` | Inspect view trajectories, speeds, and unexpected coordinate jumps |
| `inspect --at … --json` | Layout boxes, drawn font sizes, and off-frame geometry |
| `snapshot save \| check \| forget` | Pixel-diff approved frames across revisions |
| `listen [--loudness -14]` | Loudness, true peak, speech-over-bed margins, Whisper transcription |
| `rhythm Film.ts film.mp4` | Diagnostic motion, beat/onset sync, loudness, and intensity profile |
| `find --text … \| --changes` | Locate text or pixel changes in footage or rendered frames |
| `preview` | Live browser preview reloading on save |
| `render --output film.mp4 [--scene] [--range] [--loudness -14] [--processes n] [--incremental]` | Encode MP4/MOV/WebM/GIF or `.wav` audio only |
| `captions --output film.srt` | Export SRT/VTT subtitles |
| `install speech \| hearing \| reading \| skill` | Install voices, Whisper, OCR, or skills |
| `generate image "<prompt>" \| images <plan>` | Generate images (`references/tools.md`) |

All commands accept `--json` (`{ ok: true, ... }` or `{ ok: false, code, next | ask }`). Positions
accept frames or timestamps (`45`, `1.6s`, `00:00:01:18`); `--scene` scopes to a shot.

## Technical invariants & gotchas

- **Pure, deterministic frames**: frames render in parallel in any order. Use `Animation.random(seed, ...keys)`
  and `Animation.noise(t, seed)` — never wall-clock time, `Math.random()`, or mutable state.
- **Mark-driven timing**: return moments (`Film.now`, line starts/ends) from shot programs and
  animate from `Video.since(now, mark)` or `Moment.progress(now.at, { from, to })`.
- **Colors**: any opaque CSS Color 4 (`#RRGGBB`, `#RGB`, `oklch(...)`, `rgb(...)`, named colors);
  use `opacity` for transparency.
- **Fonts**: declare each weight in `assets.fonts` (`GoogleFonts.<Family>({ weight })` or static
  TTF/OTF/WOFF/WOFF2 via `Assets.font`; variable fonts mis-measure). No system fonts; fallback is
  Inter. Text `y` is baseline.
- **Media & 3D**: OBJ/glTF/GLB (Draco/meshopt ok; PNG/JPEG/WebP textures; no KTX2 or morph
  targets); sounds via `Assets.sound` (anything FFmpeg decodes); Space (3D) uses native GPU/Vulkan.
- **Audio & transitions**: sounds continue across shot cuts (use for J/L cuts and tails).
  `enter: { kind, over }` centers on the cut so total length and beat grids stay intact.
- **Identity & bounds**: create each view, sound, and voice once at module scope; keep shot prop
  schemas compact; export `Composition.entry(film)`; check shot end frames so animations don't
  clip unintentionally.
- **Formats & loudness**: MP4 has no alpha (use MOV/WebM); GIF has no audio. Pass `--loudness -14`
  (web) or `-23` (broadcast) on `render` and `listen` unless the film is intentionally silent or
  whisper-quiet.

## When something fails

Run `bunx tsc` and read `reason`, `code`, and `next` under `--json`. Diagnostics live in
`references/corte-api.md` (*Errors you will meet*).

## References (load only what the task needs)

| Read | When |
|---|---|
| `references/corte-api.md` | Writing code: views, timeline, geometry/style, sound/voices, marks, 3D, CLI flags, errors |
| `references/reference-analysis.md` | A reference clip, stills, or brand system was supplied |
| `references/design.md` | Open design choices: palette, type, framing scale, safe areas, formats, textures |
| `references/motion.md` | Motion physics, curves, springs, timing regimes, continuity, cuts, transitions |
| `references/sound.md` | Sound spotting, voices/casting, foley, silence, mix margins, audio-reactive views |
| `references/score.md` | Composing a synthesized score: forms, motifs, tempo maps, DSP recipes |
| `references/project.md` | Multi-shot structure, beat grids vs. voice-led timing, incremental renders, credits |
| `references/tools.md` | Blender, image gen, stock/open assets, transcription, static fonts, FFmpeg |
| `references/review.md` | Proportional review tiers, perception limits, diagnosing `corte rhythm`, profiling |
| `templates/film/` | Multi-shot scaffold created by `corte new --template film` |
