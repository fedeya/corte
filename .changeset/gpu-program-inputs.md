---
"corte-video": patch
---

GPU programs are written as tagged templates. Write every block of `Space.shader`, `Space.post`, `Space.compute` and `Space.simulation` with `` Space.wgsl`...` ``, and what a block interpolates is what the program reads. Make an input once with `Space.input.grid`, `grids`, `list`, `picture`, `pass` or `layer` and interpolate its reads, as `${field.sample}(p)`, `${path.load}(i)` or `${path.count}()`. Share a function with `` Space.declare`fn noise(...) { ... }` `` and call it as `${noise}(p)`: no `uses` to list, and two declarations of one name never clash.

`.with` takes one object, parameters, attributes and inputs by name, and nothing when the program takes none. A compute run's `count` goes in the same object, `.with({ time, count })`, and so do a simulation's `count`, `rate` and `length`, `.simulate({ seed, count, rate, length })`, where a parameter can be a function of each step's moment. A program reads one input of a name: two made apart are refused. The types refuse what a block can't read: a camera in a vertex or cutout block or before the cameras draw, a list in a vertex block, and the main camera's layers in a material, and a number interpolated in code, which goes in as a parameter.

`Space.grids` gives a program many grids of one shape, each over its own box, read by index. `Space.grid(values, { at: "corners" })` puts the numbers on a lattice's corners, as a color table or heights measured at points, and how an input reads past its box is its `edge`. `Space.list` and `Space.input.list` take one float an entry unless given a size.
