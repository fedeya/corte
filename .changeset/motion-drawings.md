---
"corte-video": patch
---

`corte motion` reads a view's drawings: what it draws, held over the frames that show it, as an animator holds a drawing on twos. Each path lists its drawings, how many frames each is held and how far each moves from the one before (`on twos, each moving 64, 62, 66 px`), and `--output` draws them one over another, the later the stronger, as an onion skin, in place of the boxes it drew before. A jump is now told between drawings, so a walk on twos, or a puppet moved on twos by what holds it, no longer reads as a jump on every drawing; a drawing that pops still does. Its `--json` answer gives each path a `drawings` list.
