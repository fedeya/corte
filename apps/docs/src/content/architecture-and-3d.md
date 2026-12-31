---
title: How corte is built, and what its 3D can do
summary: The packages and the path a frame takes through them, the 3D renderer's passes and what it draws, the kinds of film corte suits today and where it stops.
order: 7.5
---

corte turns one TypeScript file into a movie. This page is the map: which part decides what, how a frame is made, what the 3D renderer can draw, and where it stops today. Every claim about the picture can be checked against the [example films](/features/examples), which you can render with one command.

## corte in one picture

A film is an Effect program in film time. Each shot is a view, a pure function of the time and its props. The published package, `corte-video`, bundles fifteen workspace packages. Each owns one kind of decision, and imports only go down the layers:

```text
 a film        one .ts file: Film.make({ video, timeline })
               its timeline places shots, cuts, nests and sounds in film time
               each shot is a view: a function of its props and the time
 ────────────────────────────────────────────────────────────────────────────
 Kit           editable recipes: Foley, Futz, Gesture, Look, Material, Typography
 ────────────────────────────────────────────────────────────────────────────
 disciplines   Geometry: paths, meshes        Motion: camera moves
               Physics: Rapier, exact         Rigging: IK, Rig2D
               Effects: filters, transitions  Speech: local voices, ElevenLabs
 ────────────────────────────────────────────────────────────────────────────
 Core          time, timeline, Effect UI vocabulary, layout, the scene IR,
               text shaping, mix routing, rendering, splitting, encoding
 Space         3D vocabulary, world compiler, pixel source, Rust renderer
 ────────────────────────────────────────────────────────────────────────────
 foundation    Runtime: native addon, FFmpeg, vector math, cache
               Assets: fonts, images, SVG, OBJ, glTF, GLB, Lottie, video
               Shapes: path commands and curves   Audio: samples, loudness
 ────────────────────────────────────────────────────────────────────────────
 drawn by      Skia (2D) and wgpu (3D), in Rust, streamed to FFmpeg
```

Core never imports Space. A 3D world is mounted inside a 2D view with `h.space`, and Video passes the world's compiled data to Space's renderer without reading it. The [package boundaries](https://github.com/fedeya/corte/blob/main/tests/package-boundaries.test.ts) are checked by a test, and the [package map](https://github.com/fedeya/corte/blob/main/PACKAGES.md) says which package owns each capability.

## The path a frame takes

```text
 timeline at t ─► the shots and nests that are on at t
   │
   ▼
 view(props, t) ─► layout ─► scene IR (plain data) ─► Skia ─► frame ─► FFmpeg
   │                                                   ▲
   ▼                                                   │
 h.space(world) ─► Space compiles each shutter sample  │
                   and wgpu draws it into pixels ──────┘

 sounds, voices ─► placements ─► routing ─► mix ─► muxed with the picture
```

A frame depends only on the film and the time. Any frame can be drawn alone, in any order, on any thread, and comes out the same. That rule is what lets `corte render --processes` split a film across processes, `--incremental` redraw only the frames an edit changed, and `corte frame` show one frame to check it. What isn't a function of time is prepared once: physics and GPU simulations are recorded before the first frame, and everything random has a seed.

## The 3D renderer

Space's renderer is a rasterizer written in Rust on wgpu (Metal, Vulkan or DirectX 12). It draws each shutter sample in these passes, and motion blur averages the samples:

```text
 for each shutter sample:
   shadow maps          from the sun and each lamp that casts shadows
   surroundings         cube maps of what's around, for bounce and reflections
   ambient occlusion    rays from each surface, over a frame wider than the picture
   lighting             each material's answer to every light
   outlines             where depths or normals part, for toon looks
   fog and sky          then the light the fog scatters, and sun rays
   depth of field, bloom and the film curve
 then the samples are averaged (motion blur) ─► straight RGBA ─► Skia
```

| Area | What it draws | Example film |
|---|---|---|
| Materials | Layers that answer light: clearcoat, sheen, iridescence, transmission, dispersion, anisotropy; toon shading | Materials, Passes |
| Lights | Sun, point and spot lights with shadow maps; rectangle lights with accurate soft highlights | Softbox, Harbor |
| Light from around | A panorama as the light, with one bounce of color between objects and reflections of things out of the picture | Estudio, Bounce, Reflections |
| Air | Sky, fog, light that shows in fog only where it scatters | Headlights, Harbor |
| Camera | Depth of field, motion blur from shutter samples, camera moves | Astra, Coaster |
| Models | OBJ, glTF and GLB with skeletons, skinning and morph targets | Caballo, Turbina |
| Shapes in code | Lathes, extrusions, sweeps along a path, solid text, lofts from sections, booleans and walls | Coaster, Loft, Shell |
| Detail | A finer or coarser version of each copy by how big it shows | Detail |
| Many things | Millions of points and hundreds of thousands of instances placed on the GPU each frame | Compute, Grove, Points |
| Simulation | Steps on the GPU, recorded and seekable; rigid bodies and joints with Rapier, whose hits can sound | Rain, Cord, Topple, Wrecker |
| Asking the world | Where a ray meets a surface the renderer draws, for things that ride waves or fingertips on keys | Oleaje, Contact |

The renderer is fast. On an Apple M1 Pro, the 76-second Astra film, 4,578 frames at 1080p and 60 fps, renders in about two minutes, and all the example films, about twelve and a half minutes of video, in about eleven. The first frame of a 3D film takes longer while the GPU compiles its shaders.

## Where corte fits today

| Kind of film | Fit | Why |
|---|---|---|
| Explainers and product films | Strong | Exact geometry and timing from data, studio lighting, cheap to revise |
| Motion design and titles | Strong | Layout from the fonts' own metrics, Kit recipes, type that moves on the beat |
| Stylized 3D | Strong | Toon shading, outlines, one-bit dithering, sharp labels over 3D |
| Simulation and visualization | Strong | Physics that comes out the same every time, millions of points on the GPU |
| Hard-surface cinematic shots | Good | Cars, products and architecture under realistic light, as in Astra |
| Character-driven animation | Limited | Characters act in 2D (Rig2D, the Rollo cartoon) and reach with inverse kinematics; there's no example of an imported, skinned character acting a scene with dialogue |
| Photoreal people and nature | Limited | No path tracing, cloth or hair, as the next section says |

## Where it stops

- **No path tracing.** Light bounces once, from captured surroundings and the sky. There's no path-traced mode or denoiser for interiors and close-ups that need many bounces.
- **No cloth, hair or soft bodies.** A flag can wave with a vertex shader, as in Shaders, but nothing simulates cloth or hair.
- **No shadows from rectangle lights** yet ([#698](https://github.com/fedeya/corte/issues/698)): a rectangle light shapes soft highlights, but a separate light has to cast the shadows.
- **Speckling on thin highlights** during focus pulls ([#687](https://github.com/fedeya/corte/issues/687)).
- **Memory that grows** over long renders in some shots ([#688](https://github.com/fedeya/corte/issues/688)): several of the example films warn about it.

The rest of the docs show how to write each piece: [Pixels and 3D](/docs/pixels-and-3d) for worlds, materials, lights and simulations, [Rendering](/docs/rendering) for the commands, and [Films](/docs/films) for the timeline.
