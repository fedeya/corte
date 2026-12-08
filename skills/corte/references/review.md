# Review: verifying a film proportionally

Every frame of a corte film is a pure function, so you can inspect any moment, trajectory, mix
margin, or rendered file directly. Keep review **proportional to the edit**, treat automated flags
as **diagnostic prompts rather than automatic defects**, and stay honest about what stills and
metrics cannot perceive. (Blind multi-director screenings and taste tracking belong to
`corte-director`.)

## Contents

- Proportional review tiers
- Evidence and perception limits
- Which frames and commands to inspect
- Diagnosing `corte rhythm` without optimizing proxies
- Two-stage review: technical gate vs. creative diagnosis
- Verifying audio and the rendered file
- Where a render's time went

## Proportional review tiers

Match the review to what actually changed. Do **not** run a full-film creative audit for a trivial
localized change:

| Change scope | Required verification | Skip unless relevant |
|---|---|---|
| **Tier 1: Localized edit** (copy fix, color tweak, single element offset, minor timing nudge) | `bunx tsc` → `bunx corte check` → `corte frame` or `corte strip` on the touched frames (or `corte snapshot check`) | Full-film `rhythm`, full-film creative checklists, re-rendering untouched shots (use `--incremental` if re-rendering) |
| **Tier 2: New shot, motion, or structural/timing edit** | Tier 1 + `bunx corte timeline Film.ts` + `corte motion` on moving views + `corte strip` across adjacent cuts (and `--focus` on fine joints/alignment) | Full delivery verification until ready to export |
| **Tier 3: Full delivery / first complete cut** | Tier 2 + full-film overview sheet + `corte listen` (if audio) + `corte rhythm Film.ts out/film.mp4` + `ffprobe` & decode check + captions/variants/`CREDITS.md` | — |

## Evidence and perception limits

Use real render evidence (`corte frame`, `corte strip`, `corte motion`, `corte listen`,
`corte rhythm`) rather than assuming code produced what you imagined — and account for what those
tools **cannot** perceive when native video/audio playback is unavailable:

- **What stills & `corte strip` show well**: composition, framing scale, contrast, legibility,
  overflow/clipping, alignment, color/surface feel, and key poses.
- **What sparse stills miss**: temporal smoothness, micro-stutter, easing feel between sampled
  frames, comedic timing, and overall flow. Mitigate by sampling **consecutive frames** around fast
  motion and cuts (`ffmpeg` tile or `corte strip --frames`), running `corte motion` for velocity
  jumps, and checking `corte rhythm`.
- **What `corte listen` & `corte rhythm` show well**: integrated loudness, true peak, clipping,
  speech-over-music margins, Whisper intelligibility, and silence/onset alignment.
- **What audio metrics miss**: musical groove, timbre quality, synthesis harshness, voice acting
  naturalness, and emotional fit. When sound or music is central to a film, say clearly what you
  verified mechanically and invite the user to watch/listen in `corte preview` with specific
  questions.

## Which frames and commands to inspect

| Check | Command | What to sample |
|---|---|---|
| A shot's motion | `corte strip Film.ts --scene <shot> --frames ...` | Key moments of the shot (start, peak/turn, settle, last frame) plus an in-between frame |
| Consecutive frames around a cut or fast move | `corte strip Film.ts --frames ...` (no `--scene`) | 4–6 frames before and after the cut, or consecutive frames across the fastest move |
| Cover / opening frame | `corte frame Film.ts --at 0` | Frame 0 (or platform cover frame) |
| Phone-feed legibility | `corte frame`, then `sips -Z 640 f.png --out small.png` (macOS) or `ffmpeg -i f.png -vf scale=640:-1 small.png` | Read essential copy shrunk to 640 px wide (16:9 in phone feed) or 360 px wide (9:16) |
| Regression check on revisions | `corte snapshot save ...` before edit, `corte snapshot check Film.ts --json` after | Pixel-diff approved frames; re-save only frames meant to change |
| Trajectory & jump check | `corte motion Film.ts --view Name [--scene <shot>] --output out/paths.png` | Full path, speeds, entrances/exits, and coordinate jumps across frames |
| Footage text/changes | `corte find screen.mp4 --text "..."` or `corte find Film.ts --footage Screen --changes` | Verify when screen-recording states appear and align overlays accurately |
| Fine alignment / character joints | `corte frame Film.ts --at <frame> --focus Part --output out/part.png` | Cropped zoomed inspection for gaps, joints, thumb/palm orientation, overlaps |
| Exact boxes & sizes | `corte inspect Film.ts --at <frame> --json` | Layout boxes, drawn font sizes, safe margins, off-frame geometry |
| Timeline structure & audio spans | `corte timeline Film.ts` | Shot durations, transitions, lines, sounds, silences, and warnings |
| Static preflight | `corte check Film.ts [--safe-area ...]` | Undeclared assets, build failures, text/box overflow, missing glyphs, safe areas |
| Whole-film overview | `ffmpeg -i out/film.mp4 -vf "fps=1/2,scale=320:-2,tile=8x9" -frames:v 1 out/whole.png` | Full arc at a glance |
| Dense 32-frame strip | `ffmpeg -i out/film.mp4 -vf "select='between(n,120,151)',scale=320:-2,tile=8x4" -frames:v 1 out/dense.png` | Consecutive frames for pops, smears, or reference motion matching |

Always read the image after generating it — an unread PNG verifies nothing.

## Diagnosing `corte rhythm` without optimizing proxies

Once you have a full render, `corte rhythm` measures motion activity, cuts against beats/onsets,
loudness, and intensity over time:

```sh
bunx corte rhythm Film.ts out/film.mp4 --output out/rhythm.png
```

**Never blindly optimize metrics to make flags disappear.** A quiet, contemplative, minimalist, or
steady-groove film *should* show static stretches, silences, long shots, or steady intensity. Treat
every flag as a **diagnostic question** against the brief and references:

| Flag / signal | Fix when accidental | Keep when intentional |
|---|---|---|
| `clip`, `true_peak` (> −1 dBTP), `flash` (> 3/s) | Always a technical/safety defect — fix | Never override photosensitive flash safety or clipping |
| `static` stretch / `long` shot | Forgot to animate or lingered unintentionally | Quiet hold, contemplative framing, sustained reading pause, minimalist film |
| `silence` / `drop` | Cut-off audio, missing bed, accidental dead air | Dramatic stopdown, silent piece, quiet breathing space |
| Flat intensity curve | Film was meant to build to a climax and stayed dull | Hypnotic loop, ambient piece, steady understated explainer |
| Off-beat cut / low beat-sync | Music-driven cut drifted off tempo by accident | Voice-led film, syncopation, counter-rhythmic tension, free-rhythm cinema |
| Planned cut visually invisible (`similar`) | Accidental duplicate shot or missing visual change | Deliberate subtle match-cut or gradual reveal |
| Mid-shot `pop` | Coordinate bug, easing glitch, or asset swap artifact | Intentional jump-cut / flash-frame / glitch effect |

Note: `corte rhythm` refuses a render shorter than the film; always re-render after changes so you
don't measure a stale file.

## Two-stage review: technical gate vs. creative diagnosis

Separate **mandatory technical defects** from **contextual creative judgment** so intentional style
is never automatically rejected:

### Stage A: Hard technical & delivery gate (must pass)
- `bunx tsc` and `bunx corte check` are clean (no undeclared assets, build errors, missing glyphs,
  unintended text/box overflow, or violations of required platform safe areas).
- No accidental mid-shot pops, unintended animation cutoffs at shot boundaries, or overlapping
  unintended voice lines (`corte timeline`, `corte motion`).
- Informational text and captions are legible at the target viewing size and meet contrast
  requirements (WCAG 2.1 SC 1.4.3) across every frame they show.
- No photosensitive flash violations (> 3 high-contrast full-frame flashes/s, WCAG 2.1 SC 2.3.1).
- Facts, names, numbers, and quotes match the user's brief (nothing fabricated).
- Delivered file matches requested format, aspect ratio, duration, loudness/true-peak target (when
  applicable), decodes cleanly, and `assets/CREDITS.md` covers external assets and synthetic voices.

### Stage B: Contextual creative diagnosis (judge against the brief & references)
Ask these questions relative to **this specific brief** — do not enforce generic defaults:

- **Brief & audience fit**: does the opening, tone, pacing, and ending deliver what the brief asked
  for? If a reference was supplied, do corresponding frames and consecutive motion frames capture
  its grammar (`references/reference-analysis.md`)?
- **Visual clarity & intentionality**: is the viewer's eye guided where the piece wants it to go
  (whether via tight framing, wide negative space, symmetry, or controlled density)? Are typography,
  palette, and textures deliberate choices for this subject rather than lazy defaults?
- **Motion & pacing**: do timing, curves, holds, stillness, or secondary motion match the subject's
  material and emotional tone? Does informational text stay readable long enough to be absorbed?
- **Sound & silence**: does audio support the picture's meaning (clear speech when narration
  matters, intentional foley/off-screen sound/music, or deliberate silence without accidental gaps)?
- **Character / illustration integrity** (when drawn): inspect close-ups with `corte frame --focus`
  for joints, hands, overlaps, and proportion consistency across poses.

Log actionable issues with frame numbers by severity (**P0** broken/illegible/wrong-brief,
**P1** noticeably undermines intent, **P2** optional polish). Fix P0 and P1; never "fix" a
deliberate stylistic choice just because it breaks a generic heuristic.

## Verifying audio and the rendered file

```sh
# Audio mix & intelligibility (match delivery loudness when delivering audio)
bunx corte listen Film.ts --loudness -14

# File integrity, streams, duration, and first frame
ffprobe -v error -show_entries format=duration:stream=codec_name,width,height,r_frame_rate -of compact out/film.mp4
ffmpeg -v error -i out/film.mp4 -f null -
ffmpeg -v error -ss 0 -i out/film.mp4 -frames:v 1 out/first.png
```

Confirm:
- Duration matches `corte timeline`'s frame count divided by fps.
- Audio stream exists (unless intentionally silent) and loudness/true peak fit the destination.
- Render to a fresh filename (or verify timestamps) so you never inspect a stale MP4.

## Where a render's time went

`corte render --json` profiles the render it just completed, so diagnosing slow renders needs no
second pass:

- `scenes`: per-shot `frames`, `fps`, `sceneMsPerFrame` (TypeScript build), `rasterMsPerFrame`
  (drawing, pixel sources, shaders, 3D), `coresBusy`, `cpuSeconds`, and `rssMiB`. Low `coresBusy`
  (~1) with high scene cost means single-thread TypeScript work (`--processes` helps); low
  `coresBusy` with high raster cost means GPU wait.
- `parts` & `prepareParts`: millisecond breakdown by `source`, `filters`, `footage`, `svg`, and
  `raster` (and preparation phases `modules`, `fonts`, `video`, `sound`, `source`, `timeline`,
  `voices`, `footage`). Optimize the largest contributor first.
- `slowestFrames`: heaviest frames with `contents` counts. Compare against shot averages (first
  frames pay warmup cost).
- `bitrateKbps` and `bytes` per scene: identifies grain/noise/high-detail shots inflating file size.
- `slowestFrameAlone`: re-measures the slowest shot's slowest frame warm and isolated.
- `findings`: actionable diagnostics (`one_thread`, `slow_frame`, `memory_grows`, `preparing`) with
  `next` commands.

Measure single-frame optimizations quickly before re-rendering:
`corte frame Film.ts --at <frame> --output out/slow.png --measure --json`.
