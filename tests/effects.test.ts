import { expect, it } from "@effect/vitest"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import { Rasterizer, Scene, Skia } from "corte-video"
import { resvg, services } from "./support.ts"

const viewport = { width: 200, height: 120 }
const frame = (...nodes: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({
    width: viewport.width,
    height: viewport.height,
    root: Scene.Group({
      children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 200, height: 120, fill: "#000000" }), ...nodes],
    }),
  })
const white = "#FFFFFF"

// Every effect, drawn the same way by both backends.
const effects = frame(
  { _tag: "Group", blur: 4, children: [Scene.Rect({ at: { x: 10, y: 10 }, width: 30, height: 30, fill: white })] },
  {
    _tag: "Group",
    shadow: { x: 8, y: 8, blur: 0, color: "#FF0000" },
    children: [Scene.Rect({ at: { x: 60, y: 10 }, width: 20, height: 20, fill: white })],
  },
  Scene.Rect({ at: { x: 110, y: 10 }, width: 30, height: 30, fill: "#0000FF" }),
  {
    _tag: "Group",
    blend: "screen",
    children: [Scene.Rect({ at: { x: 125, y: 10 }, width: 30, height: 30, fill: "#FF0000" })],
  },
  {
    _tag: "Group",
    mask: [Scene.Rect({ at: { x: 10, y: 60 }, width: 25, height: 50, fill: white })],
    children: [Scene.Rect({ at: { x: 10, y: 60 }, width: 50, height: 50, fill: "#00FF00" })],
  },
  {
    _tag: "Group",
    clip: { d: "M 80 60 L 120 60 L 80 110 Z" },
    children: [Scene.Rect({ at: { x: 70, y: 50 }, width: 60, height: 70, fill: white })],
  },
  Scene.Path({ d: "M 140 85 L 190 85", stroke: { color: white, width: 6, dash: [50, 50], dashOffset: 25 } }),
)

it.effect("blurs, casts shadows, blends, masks, clips to paths and dashes strokes", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const { svg, at } = yield* look(effects)
    expect(svg).toContain("<feGaussianBlur")
    expect(svg).toContain("<feDropShadow")
    expect(svg).toContain("mix-blend-mode:screen")
    expect(svg).toContain('mask-type="alpha"')
    // A blur spreads past the square's edge and softens its middle less.
    expect(at(8, 25)[0]).toBeGreaterThan(20)
    expect(at(25, 25)[0]).toBeGreaterThan(200)
    // The shadow shows where the shape doesn't cover it.
    expect(at(85, 35)).toEqual([255, 0, 0])
    expect(at(70, 20)).toEqual([255, 255, 255])
    // Screen over blue: red and blue together where they overlap.
    expect(at(130, 25)).toEqual([255, 0, 255])
    expect(at(150, 25)).toEqual([255, 0, 0])
    // The mask lets only its left half through.
    expect(at(20, 80)).toEqual([0, 255, 0])
    expect(at(45, 80)).toEqual([0, 0, 0])
    // The triangle clip keeps the corner at (80, 60) and drops the one at (120, 110).
    expect(at(84, 64)).toEqual([255, 255, 255])
    expect(at(115, 105)).toEqual([0, 0, 0])
    // The dash, offset by half its length, draws the line's first half only.
    expect(at(150, 85)).toEqual([255, 255, 255])
    expect(at(185, 85)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

// The addon is built only on macOS ARM64 (bun run build:skia); elsewhere this comparison is skipped.
// Colors adjusted as CSS filters do: black and white, darker, flat, and turned around the wheel.
const colors = frame(
  {
    _tag: "Group",
    color: { saturate: 0 },
    children: [Scene.Rect({ at: { x: 10, y: 10 }, width: 30, height: 30, fill: "#FF0000" })],
  },
  {
    _tag: "Group",
    color: { brightness: 0.5 },
    children: [Scene.Rect({ at: { x: 60, y: 10 }, width: 30, height: 30, fill: white })],
  },
  {
    _tag: "Group",
    color: { contrast: 0 },
    children: [Scene.Rect({ at: { x: 110, y: 10 }, width: 30, height: 30, fill: "#FF0000" })],
  },
  {
    _tag: "Group",
    color: { hueRotate: 120 },
    children: [Scene.Rect({ at: { x: 10, y: 60 }, width: 30, height: 30, fill: "#FF0000" })],
  },
  {
    _tag: "Group",
    color: { saturate: 1, brightness: 1 },
    children: [Scene.Rect({ at: { x: 60, y: 60 }, width: 30, height: 30, fill: "#FF0000" })],
  },
)

it.effect("adjusts saturation, brightness, contrast and hue", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const { svg, at } = yield* look(colors)
    expect(svg).toContain('<feColorMatrix type="saturate" values="0"/>')
    expect(svg).toContain('<feColorMatrix type="hueRotate" values="120"/>')
    expect(svg).toContain("<feComponentTransfer>")
    const near = (actual: ReadonlyArray<number>, expected: ReadonlyArray<number>) =>
      expected.forEach((value, channel) => expect(Math.abs((actual[channel] ?? 0) - value)).toBeLessThanOrEqual(3))
    // Red without its color is the gray of its luminance; white at half brightness, middle gray.
    near(at(25, 25), [54, 54, 54])
    near(at(75, 25), [128, 128, 128])
    // No contrast leaves the middle gray; red turned a third of the way round comes out green.
    near(at(125, 25), [128, 128, 128])
    const [r = 0, g = 0, b = 0] = at(25, 75)
    expect(g).toBeGreaterThan(80)
    expect(Math.max(r, b)).toBeLessThan(20)
    // Adjustments that change nothing add no filter.
    near(at(75, 75), [255, 0, 0])
  }).pipe(Effect.provide(services)),
)

// Effects inside transforms: a shadow turned a quarter with its group, and a blur four times as big.
const turned = frame(
  {
    _tag: "Group",
    at: { x: 100, y: 60 },
    transform: { origin: { x: 0, y: 0 }, rotation: 90 },
    children: [
      {
        _tag: "Group",
        shadow: { x: 12, y: 0, blur: 0, color: "#FF0000" },
        children: [Scene.Rect({ at: { x: -10, y: -10 }, width: 20, height: 20, fill: white })],
      },
    ],
  },
  {
    _tag: "Group",
    at: { x: 40, y: 60 },
    transform: { origin: { x: 0, y: 0 }, scale: 4 },
    children: [
      {
        _tag: "Group",
        blur: 1,
        children: [Scene.Rect({ at: { x: -2.5, y: -2.5 }, width: 5, height: 5, fill: white })],
      },
    ],
  },
)

it.effect("turns and scales shadows and blurs with the transforms around them", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const { at } = yield* look(turned)
    // Cast to the right in the group's own units, the shadow falls below once it's turned.
    expect(at(100, 60)).toEqual([255, 255, 255])
    expect(at(100, 77)).toEqual([255, 0, 0])
    expect(at(116, 60)).toEqual([0, 0, 0])
    // A blur of one unit, drawn four times as big, spreads four pixels' worth past the square's edge.
    expect(at(40, 60)[0]).toBeGreaterThan(200)
    expect(at(26, 60)[0]).toBeGreaterThan(20)
    expect(at(20, 60)[0]).toBeLessThan(at(26, 60)[0] ?? 0)
  }).pipe(Effect.provide(services)),
)

// A turned, faded group that clips, masks and blurs: the clip and the mask cut before the blur
// spreads, all of it drawn on the frame's pixels.
const cut = frame({
  _tag: "Group",
  at: { x: 150, y: 60 },
  transform: { origin: { x: 0, y: 0 }, rotation: 30 },
  opacity: 0.5,
  blur: 1,
  clip: { x: -30, y: -30, width: 60, height: 60 },
  mask: [Scene.Ellipse({ at: { x: 0, y: 0 }, anchor: "center", width: 50, height: 50, fill: white })],
  children: [Scene.Rect({ at: { x: -50, y: -50 }, width: 100, height: 100, fill: white })],
})

it.effect("clips and masks a turned group before it blurs it", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const { at } = yield* look(cut)
    // The disc the mask lets through, inside the clip, at half its opacity.
    expect(at(150, 60)[0]).toBeGreaterThan(120)
    expect(at(150, 60)[0]).toBeLessThan(135)
    expect(at(170, 60)[0]).toBeGreaterThan(120)
    // Past the disc's edge by more than the blur spreads, nothing.
    expect(at(150, 90)).toEqual([0, 0, 0])
    expect(at(185, 60)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("fades a boxed label and a label's badges along with its text", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const label = (opacity: number) =>
      frame(
        Scene.Group({
          at: { x: 8, y: 70 },
          anchor: { y: "baseline" },
          layout: { direction: "overlap", padding: { x: 12, y: 12 } },
          fill: "#FF0000",
          opacity,
          children: [Scene.Text({ fontSize: 30, fill: white, text: "Hi" })],
        }),
        {
          _tag: "Text",
          at: { x: 120, y: 70 },
          anchor: { y: "baseline" },
          fontSize: 30,
          fill: white,
          opacity,
          text: "Yo",
          runs: [{ text: "Yo", box: { fill: "#00FF00", padding: { x: 10, y: 6 } } }],
        },
      )
    const hidden = yield* look(label(0))
    expect(hidden.at(12, 70)).toEqual([0, 0, 0])
    expect(hidden.at(140, 50)).toEqual([0, 0, 0])
    const shown = yield* look(label(1))
    expect(shown.at(12, 70)).toEqual([255, 0, 0])
    expect(shown.at(140, 50)).toEqual([0, 255, 0])
  }).pipe(Effect.provide(services)),
)

const skiaBuild =
  process.platform === "darwin" &&
  process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/skia-darwin-arm64/corte_skia.node", import.meta.url)))

it.effect.skipIf(!skiaBuild)("draws every effect on Skia as resvg does", () =>
  Effect.gen(function* () {
    const reference = yield* resvg()
    const skia = yield* Rasterizer.Rasterizer.pipe(Effect.provide(Skia.layer))
    const canvas = yield* skia.prepare(reference.loaded)
    for (const picture of [effects, colors, turned, cut]) {
      const [expected, actual] = [yield* reference.canvas.rgba(picture), yield* canvas.rgba(picture)]
      let differing = 0
      for (let index = 0; index < expected.length; index += 4) {
        const delta = Math.max(
          ...[0, 1, 2].map((channel) => Math.abs((expected[index + channel] ?? 0) - (actual[index + channel] ?? 0))),
        )
        if (delta > 48) differing++
      }
      // Antialiasing and blur kernels differ a little; the pictures don't.
      expect(differing / (expected.length / 4)).toBeLessThan(0.01)
    }
  }).pipe(Effect.provide(services)),
)
