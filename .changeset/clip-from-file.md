---
"corte-video": patch
---

Play a glTF animation clip read from another file on a model, binding its channels to the model's nodes by name. Declare a clip file with `Assets.clip(file)` and give it as `from` on a clip: `.animation({ clip: "Wave", from: wave, time })`. It samples with the same glTF interpolation, weights and layering as the model's own clips; a node the clip keys that the model lacks fails with an `InvalidPartError` naming it, and a weights track must match the node's morph target count. `Space.readClip(file)` reads a clip file's clips and node names in the timeline for poses used with `Space.nodePlacement` and other code that poses a mesh directly.
