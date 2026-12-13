---
"corte-video": patch
---

Use the same steps for `h.path.commands(steps)` and `Path.fromCommands(steps)`. Replace `Scene.PathCommand.MoveTo`, `LineTo`, `QuadraticTo`, `CubicTo`, `EllipticalArcTo` and `ClosePath` with `Path.moveTo`, `Path.lineTo`, `Path.quadraticTo`, `Path.cubicTo`, `Path.ellipticalArcTo` and `Path.closePath`.

Use `Path.Command` and `Path.Commands` for numeric coordinates. Replace the `Scene.PathCommand` and `Scene.PathCommands` schemas with `Path.LinkedCommand` and `Path.LinkedCommands` when points can reference layout. Negative arc radii now fail validation in drawn commands too. Use zero for a straight segment.
