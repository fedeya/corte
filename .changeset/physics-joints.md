---
"corte-video": patch
---

Hold simulated bodies together with `h.joint` inside an `h.rigidBody`: `.hinge` and `.slide` with optional stops, `.ball` and `.weld`, each to another body by name or to the world, at an anchor of the body's own. Bodies are placed at rest and a hinge's `angle` or a slide's `travel` opens the joint from there, carrying what hangs from it, with stops counted from the rest. Joints step in the same Rapier world as `Physics.simulate`'s bodies, and the bodies they hold don't collide. `Physics.joint(simulation, name, kind)` reads a joint's angle or travel, anchor and gap at any moment and when it reached its stops, and data-only worlds take `joints` that name their bodies. Joint mistakes fail with `JointError`, and a missing joint or one of another kind with `UnknownJoint`.
