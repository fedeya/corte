---
"corte-video": patch
---

A 3D part can come in versions of less and less detail: `h.detail.levels([{ within: 15, show: fine }, { within: 60, show: middle }, { show: coarse }])` draws the first level a view is nearer than, measured from the part's origin in its own units. The camera and each `Space.pass` choose for themselves, for each copy of `h.instances` and at each shutter sample, and shadows follow the camera's choice. `corte frame` lists what each view drew of each part, and how far it was. `Space.Group` takes the same levels as data, and `Space.Level` is one of them.
