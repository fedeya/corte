---
"corte-video": patch
---

Play glTF clips on rigid models and skeletons with `.animation({ clip, time })`. Use `.nodes(...)` to edit local transforms or hide a subtree on one copy. Share a `Space.Pose` between `.pose(...)` and `Space.nodePlacement` to follow a point on a moving part.

**Breaking change.** Read `mesh.scene.nodes` and `mesh.scene.clips` in place of `mesh.skin.bones` and `mesh.skin.clips`. The skin and fit matrix now live at `mesh.scene.skin` and `mesh.scene.fit`. Use `Space.ModelNode`, `Track.node` and `Skin.jointNodes` in place of `Space.Bone`, `Track.bone` and `Skin.jointBones`.
