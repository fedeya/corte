import { describe, expect, it } from "@effect/vitest"
import { Resvg } from "@resvg/resvg-js"
import { Effect } from "effect"
import { Assets, Scene } from "corte-video"
import { resvg, services } from "./support.ts"

// The SVG writer leaves out what can't show, so the box it gives a path must hold all its ink: an
// arc's radii scaled up as SVG scales them, and the control points `S` and `T` reflect.

const viewport = { width: 120, height: 80 }
const white = "#FFFFFF"
const black = Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#000000" })
const frame = (...nodes: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({ width: viewport.width, height: viewport.height, root: Scene.Group({ children: [black, ...nodes] }) })

const lit = (pixels: Uint8Array) => {
  let count = 0
  for (let i = 0; i < pixels.length; i += 4) if ((pixels[i] ?? 0) > 128) count++
  return count
}

// A fixed sequence of numbers, so every run draws the same paths.
const sequence = (seed: number) => {
  let state = seed
  return () => {
    state = (state * 16_807) % 2_147_483_647
    return state / 2_147_483_647
  }
}

/** A random path of four segments of any kind, absolute or relative, around the origin. */
const randomPath = (random: () => number) => {
  const n = () => Math.round((random() * 200 - 100) * 10) / 10
  const flag = () => (random() < 0.5 ? 1 : 0)
  let d = `M ${n()} ${n()}`
  for (let i = 0; i < 4; i++) {
    const kind = "LCSQTAHV"[Math.floor(random() * 8)] ?? "L"
    const command = random() < 0.5 ? kind.toLowerCase() : kind
    const values =
      kind === "A"
        ? [Math.abs(n()) / (random() < 0.5 ? 20 : 1), Math.abs(n()), n(), flag(), flag(), n(), n()]
        : kind === "C"
          ? [n(), n(), n(), n(), n(), n()]
          : kind === "S" || kind === "Q"
            ? [n(), n(), n(), n()]
            : kind === "H" || kind === "V"
              ? [n()]
              : [n(), n()]
    d += ` ${command} ${values.join(" ")}`
  }
  return `${d} Z`
}

describe("Culling", () => {
  it.effect("draws a path whose ink is in view, wherever its written points are", () =>
    Effect.gen(function* () {
      const { look } = yield* resvg()
      const drawn = (node: Scene.Node) => Effect.map(look(frame(node)), ({ pixels }) => lit(pixels))
      // An arc whose radii are too small, which SVG scales up: the same picture as radius 70.
      expect(yield* drawn(Scene.Path({ d: "M -10 -10 A 1 1 0 0 0 130 -10 Z", fill: white }))).toBe(
        yield* drawn(Scene.Path({ d: "M -10 -10 A 70 70 0 0 0 130 -10 Z", fill: white })),
      )
      // A smooth quadratic, then the same with its reflected control point written out.
      expect(yield* drawn(Scene.Path({ d: "M -100 -10 Q -60 -100 -20 -10 T 60 -10 Z", fill: white }))).toBe(
        yield* drawn(Scene.Path({ d: "M -100 -10 Q -60 -100 -20 -10 Q 20 80 60 -10 Z", fill: white })),
      )
      // A smooth cubic, then the same with its reflected control point written out.
      expect(
        yield* drawn(Scene.Path({ d: "M -100 -10 C -80 -10 -40 -100 -20 -10 S 60 -10 60 -10 Z", fill: white })),
      ).toBe(
        yield* drawn(Scene.Path({ d: "M -100 -10 C -80 -10 -40 -100 -20 -10 C 0 80 60 -10 60 -10 Z", fill: white })),
      )
      // A clip by the small-radius arc keeps what's under it.
      const clipped = yield* drawn({
        _tag: "Group",
        clip: { d: "M -10 -10 A 1 1 0 0 0 130 -10 Z" },
        children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: white })],
      })
      expect(clipped).toBeGreaterThan(5000)
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws a label beside the frame whose box's or badge's stroke reaches into it", () =>
    Effect.gen(function* () {
      const { look } = yield* resvg()
      const drawn = (node: Scene.Node) => Effect.map(look(frame(node)), ({ pixels }) => lit(pixels))
      const thick = { color: white, width: 100 }
      // An empty label left of the frame: only its box's stroke reaches in.
      const boxed = Scene.Group({
        at: { x: -50, y: 40 },
        anchor: { y: "baseline" },
        layout: { direction: "overlap", padding: 10 },
        stroke: thick,
        children: [Scene.Text({ fontSize: 10, fill: white, text: "" })],
      })
      expect(yield* drawn(boxed)).toBeGreaterThan(0)
      // A badge left of the frame: only its stroke reaches in.
      const badge: Scene.Node = {
        ...Scene.Text({ at: { x: -40, y: 40 }, anchor: { y: "baseline" }, fontSize: 10, fill: "none", text: "a" }),
        runs: [{ text: "a", box: { fill: "none", padding: 10, stroke: thick } }],
      }
      expect(yield* drawn(badge)).toBeGreaterThan(0)
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws text whose tallest line is neither its first nor its last", () =>
    Effect.gen(function* () {
      const { look } = yield* resvg()
      const drawn = (node: Scene.Node) => Effect.map(look(frame(node)), ({ pixels }) => lit(pixels))
      // Small lines far below the frame, around a large one that reaches up into it.
      const tall: Scene.Node = {
        ...Scene.Text({ at: { x: 10, y: 260 }, anchor: { y: "baseline" }, fontSize: 10, fill: white, text: "a\nA\na" }),
        runs: [{ text: "a\n" }, { text: "A", fontSize: 300 }, { text: "\na" }],
      }
      expect(yield* drawn(tall)).toBeGreaterThan(0)
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws text whose letter spacing runs it back to the left of where it starts", () =>
    Effect.gen(function* () {
      const { look } = yield* resvg()
      // Its measured width is negative, but its first glyph starts inside the frame.
      const back = Scene.Text({
        at: { x: 2, y: 40 },
        anchor: { y: "baseline" },
        fontSize: 20,
        fill: white,
        letterSpacing: -50,
        text: "AA",
      })
      expect(lit((yield* look(frame(back))).pixels)).toBeGreaterThan(0)
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws text whose characters its font's table doesn't measure, however wide they are", () =>
    Effect.gen(function* () {
      const michroma = new URL("../examples/cuadro/assets/fonts/Michroma-Regular.ttf", import.meta.url)
      const { look } = yield* resvg({ fonts: [Assets.font("Michroma", michroma)] })
      // Œ is 1.72 em wide in Michroma, measured at its table's average, 0.77: the last of four set
      // 80 px before the frame reaches into it.
      const wide = Scene.Text({
        at: { x: -80, y: 40 },
        anchor: { y: "baseline" },
        fontSize: 20,
        fill: white,
        text: "ŒŒŒŒ",
      })
      expect(lit((yield* look(frame(wide))).pixels)).toBeGreaterThan(0)
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws a path of more points than a call takes arguments", () =>
    Effect.gen(function* () {
      const { look } = yield* resvg()
      const long = Scene.Path({ d: `M 0 0 ${"L 100 70 ".repeat(200_000)}Z`, stroke: { color: white, width: 4 } })
      expect(lit((yield* look(frame(long))).pixels)).toBeGreaterThan(0)
    }).pipe(Effect.provide(services)),
  )

  it.effect("writes what's under a group scaled small, once a group inside it scales it back", () =>
    Effect.gen(function* () {
      const { look } = yield* resvg()
      // Shrunk to a millionth and grown back: Skia draws the square, though resvg drops a
      // transform this small on its own.
      const tiny = Scene.Group({
        children: [
          {
            _tag: "Group",
            transform: { origin: { x: 0, y: 0 }, scale: 1e-6 },
            children: [
              {
                _tag: "Group",
                transform: { origin: { x: 0, y: 0 }, scale: 1e6 },
                children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 100, height: 100, fill: white })],
              },
            ],
          },
        ],
      })
      const { svg } = yield* look(frame(tiny))
      expect(svg).toContain('<rect x="0" y="0" width="100" height="100" rx="0" fill="#FFFFFF"/>')
    }).pipe(Effect.provide(services)),
  )

  it.effect(
    "writes every random path whose ink just touches an edge of the frame",
    () =>
      Effect.gen(function* () {
        const { look } = yield* resvg()
        const random = sequence(7)
        const missed: Array<string> = []
        for (let i = 0; i < 60; i++) {
          const d = randomPath(random)
          // resvg's own box of its ink.
          const box = new Resvg(
            `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path d="${d}" fill="#fff"/></svg>`,
          ).getBBox()
          if (box === undefined || box.width < 1 || box.height < 1) continue
          // Moved so that box overlaps each edge of the frame by half a pixel.
          const moves = [
            { x: 120 - box.x - 0.5, y: 40 - box.y - box.height / 2 },
            { x: 0.5 - box.x - box.width, y: 40 - box.y - box.height / 2 },
            { x: 60 - box.x - box.width / 2, y: 80 - box.y - 0.5 },
            { x: 60 - box.x - box.width / 2, y: 0.5 - box.y - box.height },
          ]
          for (const move of moves) {
            const { svg } = yield* look(frame(Scene.Group({ at: move, children: [Scene.Path({ d, fill: white })] })))
            if (!svg.includes(`d="${d}"`)) missed.push(`${d} moved by ${JSON.stringify(move)}`)
          }
        }
        expect(missed).toEqual([])
      }).pipe(Effect.provide(services)),
    30_000,
  )
})
