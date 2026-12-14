---
"corte-video": patch
---

Hold simulated bodies together with `h.joint` inside an `h.rigidBody`: `.hinge` and `.slider` with optional stops, `.ball` and `.weld`, each to another body by name or to the world, at an anchor of the body's own. Joints step in the same Rapier world as `Physics.simulate`'s bodies, and the bodies they hold don't collide. `Physics.joint` reads a joint's angle or travel, anchor and gap at any moment, `stops` lists when a hinge or slider reached a stop, and data-only worlds take `joints` that name their bodies. Joint mistakes fail with `JointError`, and a missing joint with `UnknownJoint`.
