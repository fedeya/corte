---
name: corte
description: Writes, checks and renders videos in TypeScript with corte (Effect UI views drawn frame by frame, a timeline in film time, FFmpeg encoding). Use whenever the user wants a video, animation, motion graphic, explainer, launch or product video, ad, social clip, title card, music video, data story or any rendered MP4 made with corte, or asks to change, fix, check, speed up or render a corte film (Video.view, Film.make, corte preview, corte render), even if they don't name corte. Covers starting a project, the API, reference analysis, anti-slop craft, sound, voices, music, captions and 3D, and verifying renders with frames, contact sheets, loudness and rhythm. For multi-director exploration or films over ~45 s, pair with the corte-director skill.
license: MIT
compatibility: Requires Bun, FFmpeg and the corte package. 3D (Space) draws on macOS, Linux (Vulkan) and Windows. Spoken lines need `corte install speech`.
metadata:
  version: "0.2.0"
---

# Making videos with corte

corte renders video from TypeScript (`Film.make`): size, frame rate, optional `defaultFont`, and a
**timeline** (an Effect in film time where `yield*` sequences shots/sounds and `Effect.sleep`
pauses). Shots are Effect UI views (`Film.shot(View, program)`).

Run commands with `bunx corte <command>` (or `bun run corte <command>` inside the corte repo).
Read `references/corte-api.md` while writing code. **Do not load all craft references up front** —
only open a reference below when you need a concrete recipe, platform spec, or reference-analysis
workflow.

## Decision precedence

1. **Technical & safety (mandatory)**: pure deterministic frames, readable files, truthful
   facts about real subjects, ≤ 3 high-contrast full-frame flashes/s (WCAG 2.3.1), readable
   contrast on informational text/captions (≥ 4.5:1 normal, ≥ 3:1 large, WCAG 1.4.3), platform
   codecs/safe areas/loudness when delivering to a platform.
2. **Brief & references**: user direction and supplied references always override stylistic defaults
   (including minimalism, silence, small subjects, slow holds, off-beat cuts, or dense copy).
3. **Perceptual basics**: legibility at viewing size, clear visual hierarchy, A/V sync (avoid early
   impact transients), clear speech over music when narration must be understood.
4. **Adaptable craft**: derive look, pacing, motion, and sound from the subject and genre — never
   apply one house style to every film.

## Plan fast, avoid slop

1. Confirm essentials from the brief (purpose, audience, format, length, tone, supplied assets or
   references). **Never invent facts** about a real product or person.
2. If the user supplied a reference video or stills, run the lean check in
   `references/reference-analysis.md` first.
3. Unspecified fallbacks only: 1920×1080 @ 30 fps (1080×1920 for vertical short-form), user's
   language, narration only if wanted. Set audio/voice timing before picture when cut to sound.
4. For long narrative films (> ~45 s) or competing creative pilots, pair with **corte-director**
   when installed.

### Anti-slop smell check (question, don't ban)

None of these are forbidden when the brief calls for them — treat them as red flags only when they
appear **by default without a reason**:

- Opening on an unmotivated fade from black, a generic logo sting, or an accidental blank frame 0.
- Every element entering with the same fade-and-slide-up cascade, or everything moving at once.
- Whole-frame pulsing, shaking, or flashing on every beat; crossfades on every cut.
- Generic fallback styling unrelated to the subject (unexamined default Inter, centered white text
  on flat dark screen, purple gradients, identical rounded card grids, decorative grain/glow/vignette).
- Marketing filler ("Introducing", "Unleash", "Seamless") or narration that merely reads the
  on-screen words aloud (unless redundancy or irony is intentional).
- Unmotivated drift on settled titles (distinct from intentional boil, camera drift, or beat pulse).
- Making the film about corte itself unless asked.

Keep timing, marks, voices, captions, music, and mix in TypeScript + `assets/` so revisions re-time
downstream automatically; do not cut/retime/grade the rendered MP4 in FFmpeg beyond delivery steps.

## Fast, proportional verification loop

Always read any PNG you generate. Keep checks proportional — do **not** run every diagnostic command
on every short clip or minor edit (`references/review.md`):

- **Localized edit** (copy, color, single tweak): `bunx tsc` → `bunx corte check Film.ts --shot <Shot>` (or `--range`) →
  `corte frame`/`strip` on the touched frames (or `corte snapshot check`) → render.
- **Standard short film / new shot**: `bunx tsc` → `bunx corte check Film.ts` → `corte strip` on
  key moments/cuts (read the PNG) → `corte render Film.ts --output out/film.mp4` → `ffprobe` sanity
  check.
- **Add targeted diagnostics only when relevant**:
  - `corte timeline Film.ts` — multi-shot timing, voices, or beat grids.
  - `corte listen Film.ts [--loudness -14]` — films with speech or full music mixes.
  - `corte motion` / `corte frame --focus` — complex trajectories, character joints, or alignment bugs.
  - `corte rhythm Film.ts out/film.mp4` — longer/multi-shot or music-cut deliverables (treat flags
    like `static` or `silence` as diagnostic questions against the brief, never automatic defects).

Start `bunx corte preview Film.ts` in the background only when the user wants live playback.

## Project setup & CLI

- `bunx --package corte-video corte doctor --json` — inspect available renderer, GPU, voices, tools.
- `bunx --package corte-video corte new <dir> [--template film] --json` — starter (single file) or
  multi-shot template. Small single-shot films can live in `Film.ts` alone.

| Command | Purpose |
|---|---|
| `timeline` | Shot/sound/line ranges, gaps in scheduled dialogue, timeline warnings |
| `check [--safe-area]` | Undeclared assets, build errors, overflows, missing glyphs, safe areas |
| `strip --frames … \| --samples n` | Labeled contact sheet (up to 24 frames) |
| `frame --at … [--focus View] [--region 560x420+0+340] [--measure]` | Single frame, zoomed crop, or build/raster profiling |
| `motion --view Name [--output paths.png]` | Trajectories, speeds, unexpected jumps |
| `inspect --at … --json` | Layout boxes, drawn font sizes, off-frame geometry |
| `snapshot save \| check \| forget` | Pixel-diff approved frames across revisions |
| `listen [--loudness -14]` | Integrated loudness, true peak, speech-over-bed margins, Whisper check |
| `rhythm Film.ts film.mp4` | Motion, beat/onset sync, loudness, intensity profile (diagnostic) |
| `find --text … \| --changes` | Locate text or pixel changes in footage or rendered frames |
| `render --output film.mp4 [--shot] [--range] [--loudness -14] [--processes n] [--incremental]` | Encode MP4/MOV/WebM/GIF or `.wav` |
| `captions --output film.srt` | Export SRT/VTT subtitles |
| `install speech \| hearing \| reading \| skill` | Install local voices, Whisper, OCR, or skills |
| `generate image "<prompt>" \| images <plan>` | Generate images (`references/tools.md`) |

All commands accept `--json` (`{ ok: true, ... }` or `{ ok: false, code, next | ask }`).

## Technical invariants & gotchas

- **Pure, deterministic frames**: frames render in parallel in any order. Use `Animation.random` /
  `Animation.noise` — never wall clock, `Math.random()`, or mutable state.
- **Mark-driven timing**: return moments (`Film.now`, line `start`/`end`) from shot programs and
  animate over a window that opens on one, `Animation.progress(now, { start: mark, length: "0.4 seconds" })`
  or `{ start: a, end: b }`.
- **Write durations with units.** A view computes with seconds (`now.age`, `now.remaining`,
  `Video.since(now, mark)`). Use `"0.4 seconds"` for a move that keeps its speed and `"1 frame"`
  for a flash that keeps its frame count. Use `Video.frame(now)` for a frame counter or grain.
- **Paint colors** accept CSS colors with alpha, including `#RRGGBBAA`, `rgba(...)`,
  `rgb(0 0 0 / 50%)` and `transparent`. Opacity multiplies the color's alpha.
- **Pixel art** uses a low-resolution `h.layer` with `antialias: false` for stepped 2D edges
  and `sampling: "pixelated"` for sharp squares. For a fixed palette, add
  `Filters.Dither.with({ palette, pattern: "none" })`.
  See [Pixel art](references/corte-api.md#pixel-art).
- **Fonts**: pass each face directly to `.style({ font })` (`GoogleFonts.<Family>({ weight })` or static
  TTF/OTF/WOFF/WOFF2 via `Assets.font`; variable fonts mis-measure). In `Film.make`, set `defaultFont` (Inter if omitted) and `fallbackFonts` for missing glyphs. Give a logo its own faces with `Assets.image("Logo", url, { fonts: [Brand] })`. Text `y` is baseline.
- **Media & 3D**: OBJ/glTF/GLB (Draco, meshopt, glTF morph targets, PNG/JPEG/WebP textures, no KTX2),
  sounds via `Assets.sound`; Space (3D) uses native GPU/Vulkan.
- **Audio & transitions**: sounds continue across shot cuts (use for J/L cuts and tails);
  `transition: Transition.fade(over)` centers on the cut so total length and beat grids stay unchanged.
- **Identity & entry**: construct views, sounds, and voices once at module scope; keep shot prop
  schemas compact; export `Film.entry(film)`.
- **Formats & loudness**: MP4 has no alpha (use MOV/WebM); GIF has no audio. Pass `--loudness -14`
  (web) or `-23` (broadcast) on `render`/`listen` unless intentionally silent or whisper-quiet.

## References (open only when needed)

| File | Open when you need |
|---|---|
| `references/corte-api.md` | Corte API, views, timeline, sound/voices, 3D, CLI flags, error diagnostics |
| `references/reference-analysis.md` | Lean workflow for matching/adapting a supplied reference clip or stills |
| `references/design.md` | Platform safe areas, format specs, WCAG contrast/flash rules, token patterns |
| `references/motion.md` | Corte window/easing/overshoot/stagger/transform code patterns and timing regimes |
| `references/sound.md` | Voice casting table, loudness specs, A/V sync, `Sound.synth`, `Mix.listen` |
| `references/score.md` | Synthesized score DSP recipes (oscillators, filters, drums, bass, plucks, chiptune) |
| `references/project.md` | Multi-shot file layout, beat grids vs. voice-led timing, incremental renders, credits |
| `references/tools.md` | Blender, image generation, stock assets, transcription, static fonts, FFmpeg |
| `references/review.md` | Proportional tiers, perception limits, checking a drawing part by part, diagnosing `corte rhythm`, render profiling |
| `templates/film/` | Multi-shot scaffold created by `corte new --template film` |
