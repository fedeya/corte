---
"corte-video": patch
---

Paint a 3D surface with a value: an image from `Assets.image`, pixels made in code, or a video drawing sized with `Video.texture`. One drawing paints any number of surfaces and is drawn once. A spatial view takes a drawing from its caller through a slot. `corte frame --json` lists each drawing with its size, whether it paints color or relief, and the things it shows on. `Video.SizedTexture` names a sized drawing, and `Space.Paint<R>` says what a material's pictures may read.

**Breaking changes**

- Remove `Space.input` and the second argument of `h.space`. Give the drawing to the material: `const program = Video.texture({ width: 640, height: 360 }, drawing)`, then `.material({ texture: program })` on each surface that shows it. In a spatial view, take it through a slot: `Video.texture(size, h.slots.program)` in the view and `World(h, { slots: { program: drawing } })` in the call.
- Remove `Space.image` and `Space.ImageFile`. Name the file with `Assets.image("Tiles", url)` and use the same value flat and in 3D. An HDR or an EXR for a sky's panorama is an `Assets.image` too.
- Remove `sampling` from `Space.Texture` and from the image's options. Say it where the material takes the picture: `.material({ texture: { source: tiles, sampling: "pixelated" } })`.
- A surface's image file is a PNG, a JPEG, a WebP or a GIF. Convert other formats to PNG. An SVG on a surface, and an HDR or an EXR as a texture or drawn with `h.image`, fail with `Assets.ImageUseError`, which says where the format goes.
- `Space.Content` and `Space.Picture` lose their first type parameter, the names of the drawings a world took: write `Space.Content<R, Clock>`.
- Under `h.space(...).shutter(...)`, what a surface shows is drawn at each sample's moment. It was drawn once for the frame.
