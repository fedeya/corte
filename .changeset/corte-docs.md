---
"corte-video": patch
---

Add `corte docs`, which prints corte's API from the installed copy's TSDoc: the modules, a module's exports, or one export with its signature, its examples and what goes inside it, down any field, option or method (`corte docs Space.Material.coat`, `corte docs Video.H.label.style`). A path that goes nowhere fails with the nearest names, and text that isn't a name searches names and TSDoc (`corte docs softbox`). Every tag of the views' vocabulary, `Video.H` and `Space.H`, and every method on what a tag makes now has its TSDoc. The corte skill is rewritten around it: it says how a film is written and reads the API from `corte docs`, and its long API reference is gone.
