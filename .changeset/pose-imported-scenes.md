---
"corte-video": patch
---

Play glTF clips on rigid models and skeletons. Edit a node's local transform or hide its subtree for one copy. Use the same pose with `Space.nodePlacement` to follow a point on a moving part.

**Breaking change.** Replace `.animation({ clip, time })` with `.pose({ animation: { clip, time } })`. Read `mesh.scene.nodes` and `mesh.scene.clips` in place of `mesh.skin.bones` and `mesh.skin.clips`. The skin and fit matrix now live at `mesh.scene.skin` and `mesh.scene.fit`. Use `Space.ModelNode`, `Track.node` and `Skin.jointNodes` in place of `Space.Bone`, `Track.bone` and `Skin.jointBones`.
