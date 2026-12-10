---
"corte-video": patch
---

Add the `Transition` module (`corte-video/Transition`) with `Transition.make` for programmable Effect UI transitions (clips, transforms, masks, filtered layers, multi-slot splits, and `h.pixels` / WGSL shaders), the six classic transitions built on top of it (`Transition.fade`, `wipe`, `slide`, `iris`, `slice`, `zoom`), and the pipeable `Transition.easing` combinator.

**Breaking changes:**

- Replace `Film.shot`'s `enter: { kind, over }` option with `transition: Transition.Transition` (for example, `transition: Transition.fade("0.5 seconds")` or `transition: Transition.iris("0.6 seconds", { at: { x: "30%", y: "60%" } })`).
- Rename `Composition.SceneTransition.kind` to `name`, `Film.Shot.enter` to `transition`, and move `Film.Edge` to `Transition.Edge`.
