---
"corte-video": patch
---

An empty sibling can no longer hide a missing width or height in an overlapping group. When a child fills an axis that nothing sizes, give the group that dimension or provide content that determines it. Explicit zeros, including animation frames, remain valid.

`Movie.inspect` and `corte check` now flag painted boxes without a source of size. Handle `missingSize` in `Movie.LayoutFinding` and `layout_missing_size` in `Movie.CheckWarning`. Read `axis` for `"width"`, `"height"` or `"both"`. `corte inspect --json` includes `findings` when the frame has layout warnings.
