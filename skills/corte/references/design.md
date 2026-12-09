# Design

How to give a film a look of its own, and the numbers that keep it legible on every screen it
will play on: palette, type, composition, safe areas and formats.

## Contents

- Where a look comes from
- Tokens first, then a second pass
- Color
- Type
- Composition
- Safe areas
- Formats and variants
- Texture and effects

## Where a look comes from

From the subject: its era, its materials, its vernacular, the objects and screens and printed
matter of its world. A film about the history of cinema borrows each era's film stock and title
cards; one about a terminal is set in a monospace with a phosphor glow; one about a bakery can
be flour, paper bags and handwritten price tags. A look picked from a list of styles is a
template; a look found in the subject is a choice.

Write down three things the subject's world looks like before choosing anything, then choose the
palette, faces and textures from them.

## Tokens first, then a second pass

1. Write the tokens into `look.ts`: four to six named colors with a role each (ground, ink,
   accent…), the two faces at most and their roles, the type sizes, the safe margins, and the
   motion vocabulary (`motion.md`). Every adjective becomes a number: not "a warm palette" but
   `#E9DEC8`; not "big title" but 168 px.
2. Review them against the brief: if a similar brief for a different subject would land on the
   same tokens, they aren't this film's yet. Push the choice that makes it specific. Spend
   boldness in one place (a sketch, an ad: one bold move, the rest quiet) or everywhere,
   escalating (a trip, a history told era by era, a spectacle: each section bolder than the last).
3. Render one board with `corte frame` and look at it before drawing the rest. For anything
   longer than a title card, the corte-director skill chooses the look in motion, on short
   pilots of competing films (the corte-director skill's `references/directors.md`), and can
   test open questions of a look in style frames first (the corte-director skill's
   `references/look-room.md`).

**A look per section.** When the story travels (eras, states of mind, worlds within worlds),
design tokens per section, each its own palette, faces and texture, and keep one invariant
across all of them (a melody, a character, a frame shape, one color) so it stays one film. Cuadro
gives each era its own film stock and type; a trip changes its look at every stage.

Consistency comes from code, not prose: shots that take their colors, sizes and moves from
`look.ts` stay one film, and shots that write their own drift.

## Color

- One ground, one ink, one or two accents, and a muted tone for what's secondary. Each color has
  one meaning for the whole film: if the accent means "the product", it means nothing else.
- Text contrast at least 4.5:1, or 3:1 for large type, at every frame the text shows, including
  over moving pictures: put a box (a padded group with a `fill` round the label, or `box` on an `h.span`) or a scrim
  behind text over footage.
- No more than three flashes in any second: at least 10 frames between full-frame flashes.
- Colors are opaque CSS colors (`#RRGGBB`, `oklch(...)`, a name); transparency is `opacity`. A gradient is a color with a reason (light, a
  sky, a vignette in an old lens), not a default background.
- For pixel art and dithered looks, take a palette from an existing one (a console's, a printing
  process's): see `tools.md`.

## Type

Choose faces for this film, deliberately: the face is part of the picture. One family for
kinetic type, two at most per look (display and body), plus a monospace if the film shows code;
a film with a look per section has faces per section.
Faces are values: `GoogleFonts.<Family>({ weight })`, or a file of your own (`tools.md`).

Build hierarchy from scale plus one more of weight, color, placement or motion, not all of them,
and check it with a squint: blur your eyes at the sheet and the first thing you see should be the
first thing to read.

| Frame | Smallest anything | Body and captions | Headlines |
|---|---|---|---|
| 1920×1080, watched full screen | 28 px | 44 to 56 px | 96 px and up |
| 1920×1080, watched in a phone's portrait feed (X, LinkedIn) | 54 px | 64 px | 120 px and up |
| 1080×1920, vertical | 30 px | 47 to 56 px | 90 px and up |

- At most about six words a line in motion; subtitles at most 42 characters a line.
- Animate whole words or lines for headlines; letters one by one only for a playful rhythm.
- When a layout is cramped, move the other elements before shrinking the type.

## Composition

- **One focal point per moment.** The thing that matters is the largest, brightest or most
  saturated in the frame, and the hero of a shot fills 40 percent of it or more.
- Thirds at 1920×1080 fall at x 640 and 1280, y 360 and 720. In vertical video, favor y around
  640: the lower third sits under the platform's buttons and captions.
- Negative space is a choice: give the key word room around it.
- Keep a consistent direction: if forward is left to right, every "yes" moves that way.
- You are designing a video, not a web page: decide what the viewer notices first in each shot,
  avoid rows of cards and dashboards of equal boxes, and use the whole frame.

## Safe areas

- **16:9**: keep titles inside 5 percent of every edge (96 px left and right, 54 top and bottom at
  1920×1080), action inside 3.5 percent. `look.ts` keeps these as `safe`.
- **9:16** (1080×1920): every platform covers parts of the frame with its interface.

| Platform | Keep clear (px at 1080×1920) |
|---|---|
| YouTube Shorts | Top 288, bottom 672, left 48, right 192 |
| TikTok | Top 240, bottom 660, sides 120, and a column of buttons about 180 px wide on the right from y 840 down |
| Instagram Reels | Top 269, bottom 672, sides 65 |
| **One master for all three** | **Text and faces inside x 120 to 888, y 288 to 1248** |

- Instagram's profile grid crops a Reel to its middle 3:4; keep the cover's subject there.
- Burned-in captions in vertical video sit above the interface and clear of the buttons down the
  right: `Captions.box({ bottom: 720, x: 500, maxWidth: 740 })` at 1080×1920 centers them in the
  master box, since its defaults (72 from the bottom, 80 percent wide) land under the buttons. A
  narrator needs no name before each line: `speaker: false`.
- Check with `corte frame` and a rectangle drawn at the safe box while you build, then remove it,
  and with `corte check Film-vertical.ts --safe-area 0.15,0.18,0.35,0.11`: the master box above,
  as shares of the frame's top, right, bottom and left.

## Formats and variants

| Platform | Deliver | Length |
|---|---|---|
| X | 16:9 or 1:1, 30 or 60 fps; MP4 H.264 High, AAC-LC; 512 MB (Premium more) | 140 s (Premium up to 4 h) |
| YouTube | 16:9, 1080p or 2160p, the source's frame rate | Up to 15 min unverified |
| YouTube Shorts | 9:16, 1080×1920 | Up to 3 min |
| TikTok | 9:16, 1080×1920, 23 to 60 fps, H.264 | Up to 10 min (more in the app) |
| Instagram Reels | 9:16, 1080×1920; under 3 min to reach people who don't follow you | 3 s to 15 min |
| Instagram feed | 4:5, 1080×1350 | |
| LinkedIn | 1:2.4 to 2.4:1, 10 to 60 fps, 5 GB | 3 s to 15 min |

corte's MP4 (H.264 High, `yuv420p` marked BT.709 with sRGB's curve, AAC-LC at 48 kHz, `faststart`) uploads everywhere; normalize
its loudness first (`sound.md`). A film with heavy grain or noise compresses badly and can pass
X's 512 MB: re-encode it smaller (`tools.md`, FFmpeg).

**Variants.** A composition has one size, so each format is a composition of its own:

- **Re-laid out** (best): shots that read the frame's size, `reads: { size: Video.Size }`, and lay
  out from it in rows, columns and grids that fill the frame rather than from literal pixels, and a second `Film-vertical.ts`
  that sets 1080×1920 and moves what doesn't fit. Design for the main format first.
- **Framed** (fast): the 16:9 picture in the middle of a 9:16 frame over a blurred, darkened copy
  of itself, with the shot's title above it and big captions below, all in the safe box.

## Texture and effects

Grain, dither, posterizing, gradient maps, displacement, holes, vignettes, glow, blur and color
grading are corte primitives (`h.layer` filters `Scene.Filter.Grain`, `Dither`, `Posterize`,
`GradientMap`, `Displace` and `Holes`, and group effects), and each says something: grain says
film, dither says an old screen or print, posterizing says a screen print or a poster, a gradient
map says a toned or duotone print, a wavering edge says a hand drew it, holes say a material that
wore, a vignette says an old lens, glow says light. `Look` has some put together (`Look.grain(h.reads.time)`,
`Look.chalk()`, `Look.boil(h.reads.time)`, `Look.sepia()`): a starting point to tune, not a finish. Use them where the
story says so; on everything, they read as a filter applied to hide that nothing was designed.
