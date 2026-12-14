---
"corte-video": patch
---

A tip can now hold to a point of a part that moves. `Space.surfacePoint(placements)` places a point of a part's surface and its normal with the transforms the renderer draws the part with, and `Space.placement` and `Space.surfacePoint` take `{ in: placements }` to give them in another part's coordinates. `Kinematics.reach3D` poses a chain of any number of links in 3D toward a point or a `Kinematics.Contact`, bending its joints toward a direction within each joint's limits and shares, never stretching a link, and reports `miss`, and `contact.gap` and `contact.slip` for a contact. `Gesture.touch` in `corte-video/kit` lands a tip on a run of surfaces, holds it while each gives and comes back, and lifts it to the next. The 2D `Kinematics.reach` pose reports `miss` too. `examples/6.3-astra/Contact.ts` plays two of Astra's fingertips on hinged keys of a tilting keyboard and steps a foot onto a sliding platform.
