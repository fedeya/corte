---
"corte-video": patch
---

When TypeScript can't infer a view's requirements, shots, overlays and transitions now suggest checking the view and its helpers for type errors or overly broad annotations.

**Breaking change:** `VideoUI.mount` and `VideoUI.prerender` now reject views with unknown requirements at the call site. If a wrapper hides its child's requirements, preserve them with `const Box = <R>(h: Video.H, child: Video.Drawn<never, R>) => h.group(child)`. A preview can then supply the values the child reads.
