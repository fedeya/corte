---
"corte-video": patch
---

A 3D part can come in versions of less and less detail: `h.detail.levels([{ pictureHeight: 15, children: fine }, { pictureHeight: 60, children: middle }, { children: coarse }])` draws the first level whose `pictureHeight` is taller than the picture where the part stands, in the part's own units, so the lens, an orthographic camera's height and the part's size all count. The camera and each `Space.pass` choose for themselves, for each copy of `h.instances` and at each shutter sample, and shadows follow the camera's choice. `corte frame` lists what each view drew of each part, and how tall its picture was there. `Space.Group` takes the same levels as data, and `Space.DetailLevel` is one of them.
