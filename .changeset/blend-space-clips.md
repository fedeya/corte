---
"corte-video": patch
---

Mix glTF clips with `.animation([{ clip: "Walk", time, weight: 1 - run }, { clip: "Run", time, weight: run }])` and layer a gesture on a subtree with `.nodes({ Arm: { animation: { clip: "Wave", time } } })`. Read clip times, weights and matching track counts in `corte frame`. Code reading `Space.Pose.animation` directly should handle both a single sample and an array.
