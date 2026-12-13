---
"corte-video": patch
---

**Breaking change.** Choose one layout per group or layer. Replace chains like `panel.row().column()` with a choice such as `wide ? panel.row(spacing) : panel.column(spacing)`, or nest groups to combine layouts. Children still overlap by default. Repeat the same layout to refine it. A grid now needs `columns` only on the first call.
