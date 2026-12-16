---
"corte-video": patch
---

Use `Space.input.neighbors` inside a simulation step to visit other particles within a radius of a 3D position. Bind state or intermediate positions with `.with`. The GPU preserves row indices and shares each spatial index across calculations that read the same positions and radius.
