---
"corte-video": patch
---

Use `Film.nestOf` on a prepared nest to open any cut it plays, even several levels down. Each cut keeps its own time and shares one preparation across placements. `corte timeline --nest`, `corte check --nest` and shot suggestions now follow the selected cut's descendants. A failed lookup lists the available names in `error.reason.available`.
