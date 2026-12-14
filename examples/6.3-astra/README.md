# GPT-6.3 Astra · A launch film in TypeScript

**76.3 seconds · 4,578 frames · 14 shots · 1920 × 1080 at 60 fps**

![A red coupe on wet pavement, followed by the piano, robot, photo editor and orbital sunrise](docs/astra.jpg)

An independent reconstruction of OpenAI’s *GPT-6.3 Astra* launch film with [corte](../../README.md). The original guided the framing, motion and timing. Every shot renders from code and local artwork, without opening the original video or using frames or masks extracted from it.

[Render the film](#render-the-film) · [Explore the shots](#explore-the-shots) · [Compare camera passes](#what-the-camera-adds) · [Assets and credits](docs/production.md#assets-and-credits)

## Render the film

Run these commands from the **repository root**. The source build needs [Bun](https://bun.sh) 1.4.3 or later, [Rust](https://rustup.rs), a native build toolchain and [FFmpeg](https://ffmpeg.org) on your `PATH`.

```sh
bun install --frozen-lockfile
bun run build:native
bun run corte check examples/6.3-astra/Astra.ts
bun run corte render examples/6.3-astra/Astra.ts --output out/Astra.mp4
```

The default render is silent. To add your own music, [supply a local mix](docs/production.md#soundtrack).

**Try an edit.** Change the default `paint` in [`coupe`](Car.ts) from `"#770817"` to `"#165e71"`. Render the tunnel and the turntable to see the same car under different lights. The other cars have their own colors.

```sh
bun run corte render examples/6.3-astra/Astra.ts --shot Tunnel --output out/Tunnel.mp4
bun run corte render examples/6.3-astra/Turntable.ts --output out/Turntable.mp4
```

To inspect the tire spray at one-sixth speed, render the tracking shot at fractional frames:

```sh
bun run corte render examples/6.3-astra/Slow.ts --output out/Water.mp4
```

## Explore the shots

[`Astra.ts`](Astra.ts) is the edit. Each shot receives time from the start of the film, even when rendered alone. The end frame is exclusive.

```ts
yield* shot("Tunnel", 528, 585, (h, t) => race(h, t, "chase", post))
yield* shot("Cockpit", 585, 667, (h, t) => race(h, t, "cockpit", post))
yield* shot("Overtake", 667, 736, (h, t) => race(h, t, "chase", post))
```

| Frames | What to look for | Where to edit |
| --- | --- | --- |
| 0–336 | Stars resolve into the opening title. | [Cosmos](Cosmos.ts) · [Interface](Interface.ts) |
| 337–807 | An invented racing game. The rearview mirror renders the circuit again from a second camera. | [Car](Car.ts) · [Race](Race.ts) · [Spray](Spray.ts) |
| 808–1344 | 44 timed finger strikes. The fingertip follows the moving key until it returns. | [Fingering](Fingering.ts) · [Hands](Hands.ts) |
| 1345–2093 | A gripper trades rigid pads for printed ones, then lifts a 1 kg cylinder. | [Bench](Bench.ts) |
| 2094–3795 | A photo editor, app gallery and player that reveals the edit inside itself. | [Apps](Apps.ts) · [Interface](Interface.ts) |
| 3796–4577 | A glove, the Moon, night lights and sunrise through a visor. | [Hands](Hands.ts) · [Cosmos](Cosmos.ts) |

## Giving a surface a wall

A housing modeled as its outside skin is an open surface. [`.wall(...)`](../../apps/docs/src/content/pixels-and-3d.md#a-wall-for-a-surface) gives it a wall inside that skin, as thick as asked, measured square to the surface, with a lip along the open edge, so the result is one closed solid. [Booleans](../../apps/docs/src/content/pixels-and-3d.md#cutting-joining-and-intersecting-solids) do the rest in the tree: `h.intersect` trims boxes to the skin for ribs, `h.union` joins them to the wall, and `h.subtract` cuts a slot through the front, its faces painted as the cutter is. [`Shell.ts`](Shell.ts) shows the housing as modeled, revised broader with a wall twice as thick and a wider slot, the revised one cut through its middle by `h.intersect` with a red box, and a turned cup with a glazed outside and a raw inside named for their own materials, all under a low sun that rakes across them.

![The housing as modeled and revised with its slot, its section with the wall and ribs in red, and a cup glazed outside and raw inside](docs/shell.jpg)

```sh
bun run corte render examples/6.3-astra/Shell.ts --output out/Shell.mp4
```

## Revising a surface

The coupe's panels and the palm are lofts: [`Space.loft`](../../apps/docs/src/content/pixels-and-3d.md#a-surface-through-changing-sections) joins their cross sections, so a revision changes a section and the mesh follows. [`Loft.ts`](Loft.ts) widens the front fender by one argument of [`pontoon`](Car.ts), rolls the wrist with one of [`palmSections`](Hands.ts), and lofts a bottle from a square base to a round neck, under a checker and a lamp that circles them.

![The fender as built and widened, the palm as played and rolled, and the bottle, each under a checker](docs/loft.jpg)

```sh
bun run corte render examples/6.3-astra/Loft.ts --output out/Loft.mp4
```

## Holding a fingertip on a key

In the piano shots, [`Fingering`](Fingering.ts) works out each key's tilted plane and offsets the fingertip by hand. [`Contact.ts`](Contact.ts) does it with what corte gives: [`Space.surfacePoint`](../../apps/docs/src/content/pixels-and-3d.md#holding-a-tip-on-a-moving-part) takes the key's top from the placements that draw the key, `Gesture.touch` lands the fingertip, holds it while the key goes down and comes back, then lifts it to the next note, and `Kinematics.reach3D` bends the finger to keep it there, in the hand's coordinates. The keyboard tilts and drifts, the wrist leads to the next notes while both fingertips are still down, and they let go at different times. Beside it, a foot steps onto a platform that slides and tilts. The gap and slip of each contact, in thousandths, are printed under the picture.

![Two fingertips held on pressed keys of a tilted keyboard, and a leg stepping onto a sliding platform](docs/contact.jpg)

```sh
bun run corte render examples/6.3-astra/Contact.ts --output out/Contact.mp4
```

Try a revision: move the keys' hinge with `pivot` in `asBuilt`, from `-0.73` to `-0.9`. The index can no longer reach its key, and its line reads `missed by` with how far, instead of stretching.

## What the camera adds

Look at the **reflection of the front wheel**. On the left it reads like a mirror. On the right the reflection breaks up, but the tire keeps its outline.

![Matched crops with Space.post off on the left and on, right: pavement, headlights, workshop and glove](docs/optics.jpg)

Both columns use the same frames, cameras, geometry, lights, particles, road reflector and windshield shader. Only the four custom [`Space.post` passes](Optics.ts) change:

- **WetRoad** uses a pavement mask and camera depth to ripple the reflection. It rejects displaced samples that land outside the road.
- **WetLens** spreads bright highlights horizontally. Watch the headlights and chrome trim in the tunnel.
- **WorkshopCamera** cools the metal, softens distant contrast and adds fine grain.
- **SuitFabric** shades the glove by surface orientation and adds a fine weave.

Compare the full frames yourself. The same `--input` works with `render` to compare a moving shot.

```sh
bun run corte frame examples/6.3-astra/Astra.ts --at 749 --input '{"post":false}' --output out/off.png
bun run corte frame examples/6.3-astra/Astra.ts --at 749 --output out/on.png
```

## Render notes

One full silent render took **44.6 seconds** on an Apple M5 Max using Metal. That includes H.264 encoding and excludes the native build. To measure a run on your machine with the same settings:

```sh
bun run corte render examples/6.3-astra/Astra.ts --processes 4 --concurrency 4 --output out/Astra.mp4 --json
```

[Production notes](docs/production.md) cover the piano timing, camera work and artwork. This study is unaffiliated with OpenAI.
