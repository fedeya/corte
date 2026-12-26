---
"corte-video": patch
---

`bun run examples`, in a clone of the repository, renders every example film into `out/examples`: a movie, a poster and a log for each, `examples.json`, and an `index.html` to watch them in. `--only <text>` renders the films whose path holds the text and `--list` lists them. The docs site has a new [Examples](https://corte.film/features/examples) page with what each film shows, the file it's written in and the command that renders it; under `bun run docs` it plays the films rendered on your machine. A new guide, [How corte is built, and what its 3D can do](https://corte.film/docs/architecture-and-3d), maps corte's packages, a frame's path, the 3D renderer's passes and capabilities, and where it stops today.
