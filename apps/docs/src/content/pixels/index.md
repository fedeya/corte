---
title: Pixels and shaders
summary: Draw the pixels no shape makes, such as noise, rings or a melting title, with TypeScript or a shader.
order: 6
---

Shapes, text and pictures cover most frames. When you need pixels no shape makes, such as noise, interference rings or a title that melts, write them as code.

A **source** fills a box of the frame, as an image does. A **filter** draws a layer anew, after or beside corte's own filters such as `Filters.Dither`. Write either one as a TypeScript `draw` function that fills an array of pixels, or as an SkSL shader that runs once for every pixel, on the GPU or the CPU, whichever the film renders with. Both are pure: params a Schema describes decide what they draw, so a frame always draws the same.

3D worlds have their own section: see [3D](/docs/3d).
