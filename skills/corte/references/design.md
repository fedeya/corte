# Design

Visual decisions in a corte film: how to derive a look from the brief, subject, and references;
which constraints are mandatory (accessibility, delivery, safe areas); and how color, typography,
framing, and texture shape what the audience feels.

## Contents

- Mandatory constraints vs. creative choices
- Where a look comes from
- Design tokens in `look.ts`
- Color
- Typography
- Composition and framing scale
- Safe areas
- Formats and variants
- Texture and effects

## Mandatory constraints vs. creative choices

Keep these separate when designing and reviewing:

- **Mandatory (`TECH`)**: photosensitive flash safety (≤ 3 high-contrast full-frame flashes/s,
  WCAG 2.1 SC 2.3.1), legible contrast on text meant to be read (WCAG 2.1 SC 1.4.3), platform
  upload formats/codecs, and platform safe areas when delivering to feeds that overlay UI chrome.
- **Perceptual (`PERC`)**: viewing-distance legibility, figure-ground separation, caption line
  limits and reading speed, and visual hierarchy (what catches the eye first).
- **Craft & aesthetic (`CRAFT` / `AESTH`)**: palette count, typeface count, framing scale, margin
  style, symmetry, texture, and layout structure. Derive these from the brief, references, genre,
  and intended audience experience — never from one house formula.

## Where a look comes from

1. **Supplied brand or reference first**: if the user provides brand colors, typefaces, product UI,
   or visual references, analyze and honor them (`references/reference-analysis.md`) before
   inventing a new look.
2. **Otherwise, the subject's own world**: its era, materials, tools, printed matter, lighting, and
   vernacular. A film about cinema history draws from each era's film stock and title cards; a
   terminal story draws from phosphor grids and monospace density; a bakery piece draws from flour,
   paper, and handwritten ink.
3. **Genre and audience**: a minimalist architectural study, an urgent kinetic-type promo, a dense
   technical explainer, and a lush photographic film should not share a template.

## Design tokens in `look.ts`

Centralizing visual decisions in `look.ts` keeps shots coherent through revisions because shots read
shared values instead of hardcoding magic numbers:

- Put the film's colors, typefaces, type scale, safe margins, and shared visual/motion helpers in
  `look.ts`. Turn vague adjectives into concrete values (`#E9DEC8`, not "warm").
- **Multi-world / multi-section films**: define tokens per section (each with its own palette,
  faces, or texture) and keep one deliberate thread across sections (a color, a grid, a shape, a
  motif, or a framing rule) so it reads as one work.
- **Small single-shot films**: inline constants in `Film.ts` are fine; don't create boilerplate
  files just for ceremony.
- Render one key frame (`corte frame`) early to validate the visual direction before building every
  shot. (In `corte-director`, look exploration runs across competing pilots via the corte-director
  skill's `references/directors.md` and style frames via the corte-director skill's
  `references/look-room.md`.)

## Color

**Technical & safety rules:**
- Colors in corte are any opaque CSS Color 4 value (`#RRGGBB`, `#RGB`, `oklch(...)`, `rgb(...)`,
  named CSS colors); transparency is always set via `opacity`.
- **Contrast for readable text** (WCAG 2.1 SC 1.4.3): keep informational text and captions at
  ≥ 4.5:1 contrast (≥ 3:1 for large display type) across *every* frame they appear — including over
  moving footage, using a scrim, shadow, or padded backdrop (`fill` or `h.span` `box`) when needed.
  Purely decorative, atmospheric, or logotype text is exempt when it is not meant to carry
  essential information.
- **Flash safety** (WCAG 2.1 SC 2.3.1): never flash large/high-contrast areas or saturated red more
  than 3 times in any 1-second window (≥ 10 frames between full-frame flashes at 30 fps). Small
  localized glints or fine particles are not full-frame flashes.

**Craft & aesthetic range (pick what fits the brief):**
- **Semantic explainer palette** (4–6 named colors: ground, ink, muted secondary, 1–2 accents with
  consistent meaning): keeps complex diagrams and product stories immediately scannable.
- **Monochrome / two-tone editorial** (1 ground, 1 ink, luminance steps only): communicates stark
  focus, print authority, or minimal restraint.
- **Polychromatic / photographic / graded**: rich natural imagery or archival stock unified by a
  color grade, LUT/gradient map, or lighting temperature rather than a strict 4-color cap.
- Gradients, glows, and flat fills are all valid tools when motivated (atmosphere, light direction,
  retro screen, Swiss flatness); avoid them only as unthinking filler.
- For pixel art and dithered looks, curated palettes (hardware or print) work well (`references/tools.md`).

## Typography

Type is part of the picture, not an afterthought. Declare every weight in `assets.fonts`
(`GoogleFonts.<Family>({ weight })` or a static font file via `Assets.font`; see `references/tools.md`).

**Perceptual principles:**
- **Viewing-distance legibility**: size text for how it will actually be watched, not just how it
  looks zoomed in on a 27" monitor. Verify feed-destined pieces shrunk down (`review.md`).
- **Hierarchy**: make reading order unmistakable using scale plus one or two reinforcing cues
  (weight, contrast, position, or timing).
- **Subtitles / captions** (delivery conventions): Netflix Timed Text specifies ≤ 42 characters per
  line, max 2 lines, up to ~17–20 characters/second; BBC guidelines use 37 characters/line (broadcast)
  and ~160–180 WPM. Apply these to **subtitles and accessibility captions**, not to sculptural
  display typography.

**Starting-point sizes by viewing context (adapt to brief and genre):**

| Viewing context | Smallest readable label | Body / captions | Display headlines |
|---|---|---|---|
| 1920×1080 desktop / full-screen | ~24–28 px | ~40–56 px | ~84–160+ px |
| 1920×1080 embedded in a phone portrait feed (X, LinkedIn) | ~48–54 px | ~60–68 px | ~110+ px |
| 1080×1920 vertical mobile | ~28–32 px | ~44–56 px | ~84–140+ px |

**Contrasting valid typographic approaches:**
- **Mobile promo / social explainer**: 1–2 families, generous scale, short punchy lines (often
  4–7 words), high figure-ground contrast so it reads in a glance.
- **Editorial / documentary / cinema titles**: quiet, small, wide-tracked serif or grotesque titles
  with generous breathing room, or classic centered credits — small type is a deliberate tone, not
  a mistake, when the destination is desktop/screen viewing rather than a muted phone feed.
- **Kinetic typography / collage / zine**: dramatic scale contrasts, stacked or overlapping words,
  word-by-word or letter-by-letter choreography, or 3+ mixed faces for distinct voices.
- **Code / terminal / data stories**: monospace density where structural syntax matters; highlight
  the active line or token so the viewer isn't asked to parse every character at once.

## Composition and framing scale

Decide what the viewer's eye should find first, and what the framing itself communicates:

- **Tight / large subject (subject fills ~40–80% of the frame)**: creates immediacy, boldness,
  product focus, and readability on small phone screens. Strong for ads, hero reveals, and mobile
  clips.
- **Medium / balanced framing**: shows a subject in relationship to its environment, labels, or a
  second element. Strong for explainers, diagrams, and dialogue.
- **Wide / small subject with expansive negative space (subject <15–25% of frame)**: communicates
  scale, isolation, calm, precision, architecture, or silence. Never artificially enlarge a subject
  just to hit a percentage target when the brief wants space or restraint.
- **Rule of thirds, symmetry, and tension**: centered symmetry communicates formality, stability, or
  monumentality; off-axis placement (thirds, golden areas, edge tension) creates momentum or room
  for a counterpoint. In vertical video, keep primary subjects above the lower-third UI zone when
  targeting social feeds.
- **Spatial consistency**: if a film establishes a directional metaphor (e.g., left-to-right = time
  or progress), keep it consistent unless breaking it signals a reversal.
- **Layouts**: avoid generic web-card grids by default when telling a story visually — unless the
  brief actually calls for a UI showcase, comparison grid, or dashboard walkthrough.

## Safe areas

Apply platform safe areas whenever the film targets broadcast or social feeds with UI overlays (for
gallery, desktop web embed, or theatrical contexts, visual margins are a design choice):

- **16:9 broadcast / web-safe**: keep essential titles inside ~5% of each edge (96 px left/right,
  54 px top/bottom at 1920×1080) and essential action inside ~3.5%.
- **9:16 social platforms** (1080×1920): platforms cover edges with chrome and buttons.

| Platform | Keep unobstructed (px at 1080×1920) |
|---|---|
| YouTube Shorts | Top 288, bottom 672, left 48, right 192 |
| TikTok | Top 240, bottom 660, sides 120, right button column ~180 px from y 840 down |
| Instagram Reels | Top 269, bottom 672, sides 65 |
| **Combined cross-platform safe box** | **Essential text and faces inside x 120–888, y 288–1248** |

- Instagram's profile grid crops a Reel cover to its center 3:4.
- Burned-in captions in 9:16 social video sit above the bottom chrome and clear of right-side
  buttons: `Captions.box({ bottom: 720, x: 500, maxWidth: 740 })` at 1080×1920 centers them in the
  combined box (pass `speaker: false` when there is a single narrator).
- Verify with `corte check Film-vertical.ts --safe-area 0.15,0.18,0.35,0.11` (top, right, bottom,
  left shares).

## Formats and variants

| Platform | Delivery spec | Length |
|---|---|---|
| X | 16:9 or 1:1, 30 or 60 fps; MP4 H.264 High, AAC-LC; 512 MB (Premium more) | 140 s (Premium up to 4 h) |
| YouTube | 16:9, 1080p or 2160p, source frame rate | Up to 15 min unverified |
| YouTube Shorts | 9:16, 1080×1920 | Up to 3 min |
| TikTok | 9:16, 1080×1920, 23–60 fps, H.264 | Up to 10 min |
| Instagram Reels | 9:16, 1080×1920; under 3 min for non-follower reach | 3 s to 15 min |
| Instagram feed | 4:5, 1080×1350 | |
| LinkedIn | 1:2.4 to 2.4:1, 10–60 fps, 5 GB | 3 s to 15 min |

corte's MP4 (H.264 High, `yuv420p`, BT.709 / sRGB, AAC-LC 48 kHz, `faststart`) uploads cleanly
everywhere; normalize loudness first (`references/sound.md`). Heavy grain/noise inflates bitrate —
check size against platform caps (`references/tools.md`, FFmpeg).

**Multi-aspect variants**: each aspect ratio is its own composition.
- **Re-laid out (preferred)**: shots read `Video.Size` and adapt layout proportions cleanly to
  1080×1920 (or 4:5 / 1:1) rather than hardcoding pixel coordinates.
- **Framed (fast)**: place the 16:9 picture inside 9:16 over a subdued/blurred backdrop with title
  and captions inside the safe box.

## Texture and effects

Grain, dither, posterizing, gradient maps, displacement, holes, vignettes, glow, blur, and color
grading (`Scene.Filter.*`, group effects, `Look.chalk()`, `Look.boil(h.reads.time)`, `Look.sepia()`)
carry strong material associations — film stock, old print, phosphor, hand-drawn ink, optics,
atmospheric depth. Tune them deliberately to reinforce the film's world or mood; avoid slapping
default grain, vignette, or glow onto every frame just to dress up an undesigned layout.
