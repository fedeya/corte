# Production notes

[← Astra](../README.md)

## Piano timing

The edit runs at 60 fps. The main composition uses a 1280 × 720 design grid, scaled to 1920 × 1080. Shared timing curves, drawing helpers, fonts and texture bindings live in [art.ts](../art.ts).

In [Fingering.ts](../Fingering.ts), a phrase gives each finger a note, ordered from pinky to thumb. White keys count from middle C: `0` is C, `1` is D, and `0.5` is the raised C♯ between them. A hit such as `[1086, 2, 1106]` means “press with the middle finger at frame 1086 and start releasing at 1106.” The cue sheet follows the prominent melody and bass in the reference mix.

The same pressure curve rotates the key and places the fingertip one pad radius above the moving surface. The wrist can lead a jump without dragging a planted finger sideways. [Hands.ts](../Hands.ts) projects the left wrist through the active camera with `Space.project`, so the annotation follows it. In the lesson, orange marks the left hand and blue the right.

## Rain at one-sixth speed

The coupe stays near the origin while the road, lights and competitors move. [Car.ts](../Car.ts) builds panels from cross sections and integrates the wheel spokes over the exposure. [Spray.ts](../Spray.ts) uses `Animation.emit` for rain, sheets of water leaving the tires and trailing mist. `Space.particles` uses the wheel pose at birth and keeps the drop in flight until it reaches the ground. `Space.streak` projects the same motion for the camera and the wet road's reflection.

[Slow.ts](../Slow.ts) samples the same trajectories at fractional frames. It continues the shot past the piano cut, so you can see drops that never appear in the main edit. [Turntable.ts](../Turntable.ts) uses a clean orbit to inspect the body without spray or the custom lens passes.

## Workshop and orbit

[Bench.ts](../Bench.ts) builds the printed parts as hollow channels with ribs and turned mounting rings. The gripper motion is choreographed. The filament, brushed metal, bench top and view through the window use separate shaders.

[Cosmos.ts](../Cosmos.ts) places the celestial bodies on a 480 × 270 tracking grid. The day map, clouds, night lights and atmospheric rim are separate inputs to the final view.

## Soundtrack

The reference mix informed the cue sheet and is not distributed here. To use your own 76.3-second mix, run these commands from the repository root. The local audio file lives in an ignored `out/` directory.

```sh
mkdir -p examples/6.3-astra/out
cp /path/to/your/mix.m4a examples/6.3-astra/out/score.m4a
bun run corte render examples/6.3-astra/Astra.ts --input '{"score":true}' --loudness -18 --output out/Scored.mp4
```

The cue sheet stays fixed if the music changes. To retime a note, edit its attack and release in [Fingering.ts](../Fingering.ts).

## What still took manual work

Camera paths were measured and interpolated by hand. The transition from the race to the piano uses a custom perspective projection; an animated four-corner pin would simplify it. The bodywork needed custom mesh construction and normals between profiles. A reusable loft operation would help with other shells and housings.

The rearview mirror wraps its second camera in a group before applying the flip, blur and opacity. Styling the camera directly produced a missing-picture error at frame 631 during development.

## Assets and credits

All visual inputs are in [assets](../assets/). No video or soundtrack is bundled.

| Files | Source |
| --- | --- |
| `studio.hdr`, `workshop.hdr` | Poly Haven’s [Studio Small 09](https://polyhaven.com/a/studio_small_09) and [Abandoned Workshop](https://polyhaven.com/a/abandoned_workshop), 1K HDR panoramas, CC0. |
| `globe.jpg`, `lights.png`, `clouds.png`, `moon.jpg` | [Three.js planet examples](https://github.com/mrdoob/three.js/tree/dev/examples/textures/planets): `earth_atmos_2048.jpg`, `earth_lights_2048.png`, `earth_clouds_1024.png`, `moon_1024.jpg`, respectively. |
| `400.ttf` through `700.ttf` | [Inter](https://github.com/rsms/inter), regular through bold. [SIL Open Font License](../assets/OFL.txt). |
| `blossom.svg` | [ChatGPT logo via Wikimedia Commons](https://commons.wikimedia.org/wiki/File:ChatGPT_logo.svg), background removed. |
| `fuji.jpg` | Independently generated 1536 × 1024 still. [Apps.ts](../Apps.ts) adds the cable car, wires, editing controls and color sweep. |
| `nebula.png`, `quay.jpg` | Independently generated 1672 × 941 illustrations for the star field and app imagery. |
| `hotel.jpg`, `music.jpg`, `game.jpg`, `store.jpg` | Static thumbnails cropped from a separate generated illustration, `sites.png` (1672 × 941). |
