---
"corte-video": patch
---

`Movie.listen` and `corte listen` measure each voice against everything else, including overlapping voices. Check `line.balance._tag` before reading a measured margin. A shared effect can prevent individual measurement. Music, effects and ambience appear in `sounds`.

**Breaking change** for TypeScript and JSON readers. Move `line.voice`, `line.under` and `line.margin` to `line.dialogue.voice`, `line.dialogue.under` and `line.dialogue.margin` for the combined dialogue measurement.
