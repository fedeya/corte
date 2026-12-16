# Review: proportional verification

Keep checks proportional to the edit, treat automated flags as diagnostic prompts rather than
automatic defects, and stay explicit about what stills and metrics cannot perceive. (Multi-director
blind screenings and taste files belong to `corte-director`.)

## Proportional verification tiers

| Scope | Run | Skip unless relevant |
|---|---|---|
| **Tier 1: Localized edit** (copy, color, small tweak) | `bunx tsc` → `bunx corte check Film.ts` → `corte frame`/`strip` on touched frames (or `corte snapshot check`) | `timeline`, `motion`, `rhythm`, full creative audit (use `--incremental` if re-rendering) |
| **Tier 2: Standard short film / new shot** | `bunx tsc` → `bunx corte check` → `corte strip` on key poses & cuts (read the PNG) → `corte render` → `ffprobe` | `motion`, `rhythm`, `listen` unless multi-shot timing, complex paths, or full audio mix warrant them |
| **Tier 3: Multi-shot / narrated / music-cut delivery** | Tier 2 + `corte timeline` + `corte listen` (if audio) + `corte rhythm Film.ts out/film.mp4` + `ffmpeg -v error -i out/film.mp4 -f null -` + captions/variants/`CREDITS.md` | — |

## Evidence & perception limits

- **Stills & `corte strip`** verify framing, legibility, contrast, overflow, alignment, and key
  poses — they miss micro-stutter, easing smoothness between frames, and comedic timing (sample
  consecutive frames around fast moves/cuts or run `corte motion` when motion smoothness is risky).
- **`corte listen` & `corte rhythm`** verify loudness, true peak, clipping, speech margins, Whisper
  intelligibility, and beat/onset alignment — they miss timbre, groove, synth harshness, and
  emotional fit (invite the user to check `corte preview` when sound is central).

## Useful inspection commands

| Check | Command |
|---|---|
| Key poses / cuts | `corte strip Film.ts [--shot <key>] --frames ... --output out/strip.png` |
| Phone-feed legibility | `corte frame`, then `sips -Z 640 f.png --out small.png` (or `ffmpeg -vf scale=640:-1`) |
| Fine joints / alignment | `corte frame Film.ts --at <f> --focus Part --output out/part.png`, or a region no view holds (inside a shader, a Space world or a drawing function): `--region 560x420+0+340`, width x height + x + y |
| A part across time | `corte strip Film.ts --frames ... --focus Part` follows the view on each frame; `--region 560x420+0+340` keeps one region, of a film or of `out/film.mp4` |
| Trajectory & jumps | `corte motion Film.ts --view Name --output out/paths.png` |
| Spacing of drawings (twos, onion skin) | `corte motion Film.ts --view Name --range 1s:1.5s --output out/onion.png`: each drawing, how long it's held and how far it moves, drawn one over another |
| Revision pixel diff | `corte snapshot save ...` before edit, `corte snapshot check Film.ts --json` after |
| Layout boxes & sizes | `corte inspect Film.ts --at <f> --json` |
| Footage text / state changes | `corte find screen.mp4 --text "..."` or `--changes --region 470x1040+0+0` (width x height + x + y) |
| The render as delivered | `corte strip out/film.mp4 --samples 24 --output out/render.png` (timecoded) and `corte listen out/film.mp4`: no rebuild, so an older version's file reads too |
| Dense consecutive frames | `ffmpeg -i out/film.mp4 -vf "select='between(n,120,151)',scale=320:-2,tile=8x4" -frames:v 1 out/dense.png` |
| Whole-film decode & probe | `ffprobe -v error -show_entries format=duration:stream=codec_name,width,height,r_frame_rate -of compact out/film.mp4` and `ffmpeg -v error -i out/film.mp4 -f null -` |

Always read any PNG you write.

## A drawing, part by part

When a drawing has a reference, or a body with hands and joints, don't judge it from the whole
frame. Crop the parts you drew or changed at full size with `corte frame --focus`, at the poses
that are new: by the view's name, or by a region, `--region 120x90+400+210`, when the part is drawn
inside one view with the rest, and set each beside the reference: which side of a hand faces us, where a limb meets
a shoe or a body, what overlaps what. Name what is wrong before saying it looks right.

## Diagnosing `corte rhythm` without optimizing proxies

```sh
bunx corte rhythm Film.ts out/film.mp4 --output out/rhythm.png
```

Stop on a failed render. The previous movie can still be at the same path. Use the same input, nest
and frame selection for `rhythm`. For `render_mismatch_error`, follow `next`. If `identity.status` is
`unverified`, confirm the edit before using shot labels or cut timing to revise the film.

Never force motion or loudness spikes just to clear flags:

- **Always fix (technical/safety)**: `clip`, `true_peak` (> −1 dBTP), `flash` (> 3/s).
- **Diagnose against the brief (keep if intentional, fix if accidental)**: `static` stretches,
  `long` shots, `silence`/`drop`, flat intensity curve, off-beat cuts, `similar` cuts, mid-shot
  `pop`.

## Two-stage gate

1. **Technical & delivery gate (must pass)**: `tsc` and `corte check` clean; no accidental mid-shot
   pops, clipped animations, or overlapping voice lines; readable contrast on informational
   text/captions; flash safety; accurate brief facts; valid duration/codec/loudness and
   `assets/CREDITS.md`.
2. **Brief & reference fit (contextual, never auto-rejecting style)**: does framing, pacing,
   typography, motion, and sound serve *this* brief (and match supplied references where requested)
   without lazy unmotivated defaults? Fix P0 (broken/wrong-brief) and P1 (undermines intent); never
   "fix" an intentional artistic choice because it breaks a generic heuristic.

## Where a render's time went

`corte render --json` profiles the completed render with no second pass:
- `shots`: per-shot `fps`, `sceneMsPerFrame` (TS build), `rasterMsPerFrame` (drawing/GPU/3D),
  `coresBusy` (~1 with high scene cost → try `--processes`), `rssMiB`, and `bitrateKbps`/`bytes`.
- `parts` & `prepareParts`: millisecond split across `source`, `filters`, `footage`, `svg`, `raster`
  and prepare phases.
- `slowestFrames`, `slowestFrameAlone`, and `findings` (`source_on_main_thread`, `one_thread`, `slow_frame`,
  `memory_grows`, `preparing`) with `next` commands.
- Benchmark single-frame speedups directly:
  `corte frame Film.ts --at <f> --output out/slow.png --measure --json`. Its `measure.gpu.worlds` gives
  each world of the frame's 3D with its shutter `samples` and the `ms` of each step on the GPU,
  named for the setting that draws it (`focus`, `occlusion`, `shadows`, `antialias`, `shutter`…) or
  what it draws (`solid things`, `clear things`): a costly step run in many samples is where to cut.
  A world's `work` reports tracked uploads, picture readbacks and waits, cache hits and misses,
  and transparent overdraw. Divide `transparentLayers` by `coveredPixels` when positive for the
  mean on covered pixels. Check `peakLayers` for a small hot spot.
- Compare `firstFrameMs` (includes preparation) with `sustainedFps` (subsequent completions).
  To check a whole shot, `corte render Film.ts --range 120:150 --measure --json` redraws
  the range after encoding and reports median and p95 GPU times by pass in `gpuShots`.
- Use `corte benchmark Film.ts --range 120:150 --runs 3 --profile --json` for repeated timings
  and a separate main-thread profile by file and function. Add `--against ../before/packages/cli/src/cli.ts
  --baseline-film ../before/Film.ts` to alternate installations. Check `pictures.differentOffsets`
  for differences in decoded frames, counted from zero within the selection.
