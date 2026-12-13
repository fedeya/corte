---
"corte-video": patch
---

`Space.loft` and `h.loft` build a surface through changing cross sections: loops of 3D points from one end to the other, point i of each joined to point i of the next, so a car's body, a forearm turning into a palm or a bottle rounding from a square base into its neck is one mesh made from its outline. It caps its ends, comes to a point at an end that closes to one, joins its last section to its first with `closed`, keeps an edge sharp where a point or a section repeats, wraps a texture round each section by length and faces out whichever way the sections run. Sections that don't correspond, a point between the ends or a section that runs the other way round are refused with what to change. Astra's car panels and palm are built with it.
