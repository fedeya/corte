import { expect, it } from "@effect/vitest"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import { Rasterizer, Scene, Skia } from "corte-video"
import { resvg, services } from "./support.ts"

const viewport = { width: 120, height: 80 }
const white = "#FFFFFF"
const black = Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#000000" })
const square = (size = 10, x = 0, y = 0) => Scene.Rect({ at: { x: x, y: y }, width: size, height: size, fill: white })
/** A square that a row or a column places. */
const cell = Scene.Rect({ width: 10, height: 10, fill: white })
const frame = (...nodes: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({ width: viewport.width, height: viewport.height, root: Scene.Group({ children: [black, ...nodes] }) })
const transformed = (
  transform: Scene.Transform,
  children: ReadonlyArray<Scene.Node>,
  translate?: Scene.Translation,
): Scene.Node =>
  translate === undefined
    ? { _tag: "Group", transform: { origin: { x: 0, y: 0 }, ...transform }, children }
    : { _tag: "Group", at: translate, transform: { origin: { x: 0, y: 0 }, ...transform }, children }

const difference = (a: Uint8Array, b: Uint8Array) => {
  let largest = 0
  for (let index = 0; index < a.length; index++) {
    largest = Math.max(largest, Math.abs((a[index] ?? 0) - (b[index] ?? 0)))
  }
  return largest
}

it.effect("stretches a group across and down on their own, and slants it", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    // Three times as wide and half as tall: 30 by 5.
    const squashed = yield* look(frame(transformed({ scaleX: 3, scaleY: 0.5 }, [square()])))
    expect(squashed.inkColumns()).toEqual(Array.from({ length: 30 }, (_, x) => x))
    expect(squashed.inkRows()).toEqual([0, 1, 2, 3, 4])
    expect(squashed.svg).toContain('transform="scale(3 0.5)"')

    // At 45°, each row moves right as far as it is down: row 15 of a 10-wide bar runs from 15 to 25.
    const slanted = yield* look(
      frame(transformed({ skewX: 45 }, [Scene.Rect({ at: { x: 0, y: 0 }, width: 10, height: 30, fill: white })])),
    )
    expect(slanted.at(20, 15)).toEqual([255, 255, 255])
    expect(slanted.at(5, 15)).toEqual([0, 0, 0])
    expect(slanted.at(28, 15)).toEqual([0, 0, 0])
    const lowered = yield* look(
      frame(transformed({ skewY: 45 }, [Scene.Rect({ at: { x: 0, y: 0 }, width: 30, height: 10, fill: white })])),
    )
    expect(lowered.at(15, 20)).toEqual([255, 255, 255])
    expect(lowered.at(15, 5)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("draws a matrix as the parts it's made of, around the same origin", () =>
  Effect.gen(function* () {
    const { canvas } = yield* resvg()
    const content = [
      square(20, 50, 30),
      Scene.Ellipse({ at: { x: 60, y: 40 }, anchor: "center", width: 12, height: 12, fill: "#FF0000" }),
    ]
    // Scaled, slanted, then turned, around (60, 40).
    const parts = transformed({ scaleX: 1.5, scaleY: 0.8, skewX: 20, rotation: 30, origin: { x: 60, y: 40 } }, content)
    const radians = (angle: number) => (angle * Math.PI) / 180
    const [cos, sin, tan] = [Math.cos(radians(30)), Math.sin(radians(30)), Math.tan(radians(20))]
    // R · K · S, then moved so (60, 40) stays put.
    const [a, b, c, d] = [cos * 1.5, sin * 1.5, (cos * tan - sin) * 0.8, (sin * tan + cos) * 0.8]
    const matrix = transformed({ matrix: [a, b, c, d, 60 - a * 60 - c * 40, 40 - b * 60 - d * 40] }, content)
    const fromParts = yield* canvas.rgba(frame(parts))
    const fromMatrix = yield* canvas.rgba(frame(matrix))
    expect(difference(fromParts, fromMatrix)).toBeLessThanOrEqual(2)
    expect(difference(fromParts, yield* canvas.rgba(frame(Scene.Group({ children: [...content] }))))).toBeGreaterThan(
      100,
    )
  }).pipe(Effect.provide(services)),
)

it.effect("lays out a stack by its children's own boxes, their transforms moving them from there", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    // From 10, in places 10 wide, 4 apart: 0, 14, 28 and 42. A square stretched to 20 wide about its
    // middle spreads over its place, from 5 to 25, under the next, which starts at 24 as it would
    // have; a moved one moves alone, 30 on; the last stays at 52.
    const { inkColumns } = yield* look(
      frame({
        _tag: "Group",
        at: { x: 10, y: 0 },
        layout: { direction: "row", gap: 4 },
        children: [
          transformed({ scaleX: 2, origin: "center" }, [square()]),
          cell,
          { _tag: "Group", translate: { x: 30, y: 0 }, children: [square()] },
          cell,
        ],
      }),
    )
    const span = (from: number, to: number) => Array.from({ length: to - from }, (_, x) => x + from)
    expect(inkColumns()).toEqual([...span(5, 34), ...span(52, 62), ...span(68, 78)])
  }).pipe(Effect.provide(services)),
)

it.effect("stretches a layer's pixels with the transforms on it", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const { pixels } = yield* look(
      frame(
        transformed({ scaleX: 2 }, [
          {
            _tag: "Group",
            layer: { resolution: 1 / 4, sampling: "pixelated" },
            children: [Scene.Ellipse({ at: { x: 30, y: 40 }, anchor: "center", width: 50, height: 60, fill: white })],
          },
        ]),
      ),
    )
    // Each of the layer's pixels is 8 wide and 4 tall.
    const uniform = (across: number, down: number) => {
      for (let y = 0; y < viewport.height; y++) {
        for (let x = 0; x < viewport.width; x++) {
          const corner = ((y - (y % down)) * viewport.width + (x - (x % across))) * 4
          if (pixels[(y * viewport.width + x) * 4] !== pixels[corner]) return false
        }
      }
      return true
    }
    expect(uniform(8, 4)).toBe(true)
    expect(uniform(8, 8)).toBe(false)
  }).pipe(Effect.provide(services)),
)

it.effect("clamps a slant short of a right angle, and refuses a transform that is both parts and a matrix", () =>
  Effect.gen(function* () {
    const root = (transform: unknown) => ({
      version: 3,
      width: 8,
      height: 8,
      root: { _tag: "Group", transform: transform, children: [] },
    })
    const steep = yield* Scene.decode(root({ skewX: 120, skewY: -95 }))
    expect(steep.root.transform).toEqual({ skewX: 89, skewY: -89 })
    const both = yield* Effect.flip(Scene.decode(root({ scale: 2, matrix: [1, 0, 0, 1, 0, 0] })))
    expect(both.message).toContain("matrix")
  }),
)

// The addon is built only on macOS ARM64 (bun run build:skia); elsewhere this comparison is skipped.
const skiaBuild =
  process.platform === "darwin" &&
  process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/skia-darwin-arm64/corte_skia.node", import.meta.url)))

it.effect.skipIf(!skiaBuild)("transforms on Skia as on resvg", () =>
  Effect.gen(function* () {
    const reference = yield* resvg()
    const skia = yield* Rasterizer.Rasterizer.pipe(Effect.provide(Skia.layer))
    const canvas = yield* skia.prepare(reference.loaded)
    const pictures = [
      frame(transformed({ scaleX: 3, scaleY: 0.5, skewX: 30 }, [square(20)], { x: 20, y: 20 })),
      frame(transformed({ matrix: [1, 0.5, -1, 0.5, 60, 10] }, [square(30)])),
      frame(
        transformed({ skewY: -20, rotation: 15, origin: { x: 60, y: 40 } }, [
          { _tag: "Group", layer: { resolution: 1 / 4, sampling: "pixelated" }, children: [square(40, 40, 20)] },
        ]),
      ),
    ]
    for (const picture of pictures) {
      const [expected, actual] = [yield* reference.canvas.rgba(picture), yield* canvas.rgba(picture)]
      let differing = 0
      for (let index = 0; index < expected.length; index += 4) {
        const delta = Math.max(
          ...[0, 1, 2].map((channel) => Math.abs((expected[index + channel] ?? 0) - (actual[index + channel] ?? 0))),
        )
        if (delta > 48) differing++
      }
      expect(differing / (expected.length / 4)).toBeLessThan(0.01)
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)
