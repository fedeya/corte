---
"corte-video": patch
---

Use `Movie.render` or `Movie.streamRender` with `incremental: true` and `processes: 4` to reuse encoded stretches and split work as `corte render` does. `Movie.open` prepares a local film entry for separate scene processes. Films prepared in memory keep their scene functions in the caller and can split encoding. Progress reports where each frame came from and how much work the cache saved.
