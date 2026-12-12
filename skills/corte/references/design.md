# Design

Concrete specs (accessibility, safe areas, platform formats) plus lean visual token patterns for
corte. Derive palette, typography, framing scale, and texture from the brief, references, and
subject — not one house style.

## Mandatory constraints (safety & delivery)

- **Paint colors** accept CSS colors with alpha, including `#RRGGBBAA`, `rgba(...)`,
  `rgb(0 0 0 / 50%)` and `transparent`. Opacity multiplies the color's alpha.
- **Contrast for readable text** (WCAG 2.1 SC 1.4.3): keep informational text and captions at
  ≥ 4.5:1 contrast (≥ 3:1 for large display type) across every frame they show — use a scrim or
  padded backdrop (`fill` or `h.span` `box`) over moving footage. Decorative/atmospheric text and
  logotypes are exempt.
- **Flash safety** (WCAG 2.1 SC 2.3.1): ≤ 3 high-contrast full-frame flashes (or saturated red
  flashes) per second (≥ a third of a second apart).

## Tokens in `look.ts`

For multi-shot films, centralize colors, fonts, type scale, and safe margins in `look.ts` so shots
stay coherent across revisions (for small single-shot films, inline constants in `Film.ts` are
fine). Multi-section films can use tokens per section with one invariant thread (color, grid, motif,
or framing). (For multi-director pilot exploration, see the corte-director skill's
`references/directors.md` and the corte-director skill's `references/look-room.md`.)

## Visual choices by context (adapt to brief)

- **Palette**: 4–6 semantic colors work well for explainers/product demos; 2-tone monochrome suits
  editorial/minimal work; graded/polychromatic palettes suit footage and cinema.
- **Typography**: declare every weight via `GoogleFonts.<Family>({ weight })` or static
  `Assets.font` (`references/tools.md`). Size for actual viewing distance:
  - 1920×1080 full screen: labels ~24–28 px, body ~40–56 px, headlines ~84–160+ px (smaller
    understated type is valid for editorial/cinema on desktop).
  - 1920×1080 in a phone portrait feed: labels ~48–54 px, body ~60–68 px, headlines ~110+ px.
  - 1080×1920 vertical: labels ~28–32 px, body ~44–56 px, headlines ~84–140+ px.
  - Subtitles/captions (delivery conventions): Netflix ≤ 42 chars/line, max 2 lines, ~17–20 CPS;
    BBC 37 chars/line (broadcast), ~160–180 WPM. Not a constraint on sculptural display type.
- **Framing scale**: tight/large hero (~40–80%) for mobile punch and product focus; balanced medium
  for diagrams/explainers; wide/small subject (<15–25%) with vast negative space for scale, calm, or
  isolation. Never enlarge a subject just to hit an arbitrary percentage.
- **Textures & effects**: `Filters.*` (Grain, Dither, Posterize, GradientMap, Displace, Holes),
  `Look.grain(h.reads.time)`, `Look.chalk()`, `Look.boil(h.reads.time)`, `Look.sepia()` — use
  purposefully, not as default filler.

## Safe areas (when targeting broadcast or social feeds)

- **16:9**: keep essential titles inside ~5% of each edge (96 px sides, 54 px top/bottom at
  1920×1080), essential action inside ~3.5%.
- **9:16 social platforms** (1080×1920):

| Platform | Keep unobstructed (px at 1080×1920) |
|---|---|
| YouTube Shorts | Top 288, bottom 672, left 48, right 192 |
| TikTok | Top 240, bottom 660, sides 120, right button column ~180 px from y 840 down |
| Instagram Reels | Top 269, bottom 672, sides 65 (profile grid crops cover to center 3:4) |
| **Combined safe box** | **Essential text & faces inside x 120–888, y 288–1248** |

- Burned-in 9:16 captions: `Captions.box({ bottom: 720, x: 500, maxWidth: 740 })` (`speaker: false`
  for one narrator). Verify with `corte check Film-vertical.ts --safe-area 0.15,0.18,0.35,0.11`.

## Platform formats & variants

| Platform | Delivery spec | Length |
|---|---|---|
| X | 16:9 or 1:1, 30/60 fps; MP4 H.264 High, AAC-LC; 512 MB | 140 s (Premium longer) |
| YouTube | 16:9, 1080p/2160p, source fps | Up to 15 min unverified |
| YouTube Shorts / TikTok / Reels | 9:16, 1080×1920, H.264 | Shorts/Reels ≤ 3 min; TikTok ≤ 10 min |
| Instagram feed | 4:5, 1080×1350 | — |
| LinkedIn | 1:2.4 to 2.4:1, 10–60 fps, 5 GB | 3 s to 15 min |

corte's MP4 (`H.264 High`, `yuv420p` BT.709/sRGB, `AAC-LC` 48 kHz, `faststart`) uploads cleanly
everywhere. For multi-aspect variants, create a second film reading `Video.Size` (preferred)
or frame 16:9 inside 9:16 over a darkened blurred copy inside the safe box.
