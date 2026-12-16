---
title: Drawing
summary: Build a frame from shapes, paths, text, images and video, then style, frame and filter it.
order: 3
---

A frame is a tree of a few primitives. A view builds it with the elements on `h`: groups that hold and arrange other nodes, shapes, paths, text, images, video and pixel sources. corte compiles the tree to the scene IR, the plain description of a frame that the renderers draw.

Every node has a **geometry**, where it goes in its group and how big it is, and a **style**, how it looks. This section starts with shapes and paint and builds up to paths that follow other drawings, camera moves, rigged characters, filtered layers and footage. Text and grids are in [Text and layout](/docs/text), and shaders and 3D in [Pixels and shaders](/docs/pixels) and [3D](/docs/3d).
