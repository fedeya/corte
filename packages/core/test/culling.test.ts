import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Filters, Assets, Scene } from "corte-video"
import type { Rasterizer } from "corte-video"
import * as Geometry from "../src/layout/geometry.ts"
import * as Inspect from "../src/layout/inspect.ts"
import * as Layout from "../src/layout/layout.ts"
import { layoutText } from "../src/layout/text-lines.ts"
import { fonts, services, skia } from "../../../tests/support.ts"

// Visibility and bounds helpers leave out what can't show, so the box given to a path must hold
// all its ink: an arc's radii scaled up as SVG scales them, and the control points `S` and `T` reflect.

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

/** Whether any of a path's ink, moved by `move`, lands on the frame as Skia draws it alone. */
const inkShows = Effect.fnUntraced(function* (
  canvas: Rasterizer.Canvas,
  d: string,
  move: { readonly x: number; readonly y: number },
) {
  const pixels = yield* canvas.rgba(
    Scene.Frame({
      width: viewport.width,
      height: viewport.height,
      root: Scene.Group({ children: [Scene.Group({ translate: move, children: [Scene.Path({ d, fill: white })] })] }),
    }),
  )
  for (let i = 3; i < pixels.length; i += 4) if ((pixels[i] ?? 0) > 0) return true
  return false
})

/** The whole pixels a path's ink covers, drawn alone on a canvas wide enough for any random path. */
const inkBox = Effect.fnUntraced(function* (canvas: Rasterizer.Canvas, d: string) {
  const [size, middle] = [1200, 600]
  const pixels = yield* canvas.rgba(
    Scene.Frame({
      width: size,
      height: size,
      root: Scene.Group({
        children: [Scene.Group({ translate: { x: middle, y: middle }, children: [Scene.Path({ d, fill: white })] })],
      }),
    }),
  )
  let [left, top, right, bottom] = [size, size, -1, -1]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((pixels[(y * size + x) * 4 + 3] ?? 0) === 0) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x + 1)
      bottom = Math.max(bottom, y + 1)
    }
  }
  return right < 0 ? undefined : { x: left - middle, y: top - middle, width: right - left, height: bottom - top }
})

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

const label = (x: number, opacity: number) =>
  Scene.Text({
    at: { x: x, y: 50 },
    anchor: { x: "center", y: "baseline" },
    fontSize: 24,
    fill: white,
    opacity,
    text: "SPLASH",
    textAlign: "center",
  })

/** A quarter of a picture, cut by a path and moved away from the others. */
const piece = (d: string, x: number, y: number): Scene.Node =>
  Scene.Group({
    at: { x, y },
    children: [
      {
        _tag: "Group",
        clip: { d },
        children: [Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("face"), width: 32, height: 32 })],
      },
    ],
  })

const frameBox: Geometry.Bounds = { left: 0, top: 0, right: viewport.width, bottom: viewport.height }
const frameSight: Geometry.Sight = { toFrame: Geometry.identity, view: frameBox }

describe("Culling", () => {
  it.effect("draws a path whose ink is in view, wherever its written points are", () =>
    Effect.gen(function* () {
      const { look } = yield* skia()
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
      const { look } = yield* skia()
      const drawn = (node: Scene.Node) => Effect.map(look(frame(node)), ({ pixels }) => lit(pixels))
      const thick = { paint: white, width: 100 }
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
      const { look } = yield* skia()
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
      const { look } = yield* skia()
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

  it.effect("draws wide text outside the Latin sample when its ink reaches into the frame", () =>
    Effect.gen(function* () {
      const michroma = new URL("../../../examples/cuadro/assets/fonts/Michroma-Regular.ttf", import.meta.url)
      const { look } = yield* skia({ fonts: [Assets.font("Michroma", michroma)] })
      // Œ is 1.72 em wide in Michroma: the last of four set 80 px before the frame reaches into it.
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

  it.effect("draws extended text whose shaping makes it reach past its measured widths", () =>
    Effect.gen(function* () {
      const { look, loaded } = yield* skia()
      // Inter spaces repeated ї farther apart than their individual advances predict.
      const spaced = Scene.Text({
        at: { x: -84, y: 50 },
        anchor: { x: "start", y: "baseline" },
        fontSize: 40,
        fill: white,
        text: "їїїїїї",
      })
      const drawn = yield* look(frame(spaced))
      expect(lit(drawn.pixels)).toBeGreaterThan(0)
      const laid = Layout.lay(frame(spaced), loaded.fonts, new Map())
      const text = laid.frame.root.children[1]
      if (text?._tag !== "Text") throw new Error("Expected laid Text")
      expect(
        Geometry.visible(frameSight, Geometry.paintedText(text, layoutText(text, loaded.fonts), loaded.fonts), 1),
      ).toBeDefined()
    }).pipe(Effect.provide(services)),
  )

  it.effect("keeps a scaled span when only the stroke of its glyphs or badge reaches into the frame", () =>
    Effect.gen(function* () {
      const { loaded, look } = yield* skia()
      const stroke = { paint: white, width: 100, join: "round" } as const
      for (const badge of [false, true]) {
        const scene = frame(
          Scene.Text({
            at: { x: 520, y: 0 },
            fontSize: 20,
            text: "H",
            fill: white,
            ...(badge ? {} : { stroke }),
            runs: [
              {
                text: "H",
                transform: { scale: 10, origin: "start" },
                ...(badge ? { box: { fill: white, stroke } } : {}),
              },
            ],
          }),
        )
        const image = yield* look(scene)
        expect(lit(image.pixels)).toBeGreaterThan(0)
        const laid = Layout.lay(scene, loaded.fonts, new Map())
        const text = laid.frame.root.children[1]
        if (text?._tag !== "Text") return expect.fail("expected a label")
        const first = image.inkColumns()[0] ?? 0
        expect(Geometry.boundsOf(text, loaded.fonts)?.left).toBeLessThanOrEqual(first)
        const ink = Geometry.paintedOf(text, loaded.fonts)
        expect(Geometry.visible(frameSight, ink, 1)).toBeDefined()
        const mask = Geometry.throughMask({ _tag: "Group", children: [], mask: [text] }, frameBox, loaded.fonts)
        expect(mask?.left).toBeLessThanOrEqual(first)
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect("keeps an italic glyph when its ink reaches left of the line into the frame", () =>
    Effect.gen(function* () {
      const italic = new URL("../../../examples/cuadro/assets/fonts/IMFellEnglish-Italic.ttf", import.meta.url)
      const { look, loaded } = yield* skia({ fonts: [Assets.font("Italic", italic)] })
      const text = (x: number) =>
        frame(Scene.Text({ at: { x, y: 60 }, anchor: { y: "baseline" }, fontSize: 80, fill: white, text: "f" }))
      const visibleText = (scene: Scene.Frame) => {
        const laid = Layout.lay(scene, loaded.fonts, new Map())
        const node = laid.frame.root.children[1]
        if (node?._tag !== "Text") throw new Error("Expected laid Text")
        return Geometry.visible(frameSight, Geometry.paintedText(node, layoutText(node, loaded.fonts), loaded.fonts), 1)
      }
      const reaching = yield* look(text(viewport.width + 9))
      expect(lit(reaching.pixels)).toBeGreaterThan(0)
      expect(visibleText(text(viewport.width + 9))).toBeDefined()
      const outside = yield* look(text(viewport.width + 25))
      expect(lit(outside.pixels)).toBe(0)
      expect(visibleText(text(viewport.width + 25))).toBeUndefined()
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws a path of more points than a call takes arguments", () =>
    Effect.gen(function* () {
      const { look } = yield* skia()
      const long = Scene.Path({ d: `M 0 0 ${"L 100 70 ".repeat(200_000)}Z`, stroke: { paint: white, width: 4 } })
      expect(lit((yield* look(frame(long))).pixels)).toBeGreaterThan(0)
    }).pipe(Effect.provide(services)),
  )

  it.effect("keeps what's under a group scaled small, once a group inside it scales it back", () =>
    Effect.gen(function* () {
      const { look, loaded } = yield* skia()
      // Shrunk to a millionth and grown back: Skia draws the square cleanly.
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
      const scene = frame(tiny)
      expect(lit((yield* look(scene)).pixels)).toBeGreaterThan(5000)
      expect(Inspect.layout(scene, loaded.fonts, new Map()).some((entry) => entry.node === "r.1.0.0.0")).toBe(true)
    }).pipe(Effect.provide(services)),
  )

  it.effect(
    "keeps every random path whose ink just touches an edge of the frame",
    () =>
      Effect.gen(function* () {
        const { canvas } = yield* skia()
        const random = sequence(7)
        const missed: Array<string> = []
        let shown = 0
        for (let i = 0; i < 200; i++) {
          const d = randomPath(random)
          // The whole pixels its ink covers, drawn alone on Skia.
          const box = yield* inkBox(canvas, d)
          if (box === undefined || box.width < 2 || box.height < 2) continue
          // Moved so that box overlaps each edge of the frame by a pixel; whether the ink shows there,
          // in part of that pixel, is what Skia draws of the path alone.
          const moves = [
            { x: 120 - box.x - 1, y: 40 - box.y - box.height / 2 },
            { x: 1 - box.x - box.width, y: 40 - box.y - box.height / 2 },
            { x: 60 - box.x - box.width / 2, y: 80 - box.y - 1 },
            { x: 60 - box.x - box.width / 2, y: 1 - box.y - box.height },
          ]
          for (const move of moves) {
            if (!(yield* inkShows(canvas, d, move))) continue
            shown++
            const visible = Geometry.shapeBox(
              { _tag: "Path", d, fill: white },
              { toFrame: Geometry.moved(move.x, move.y), view: frameBox },
            )
            if (visible === undefined) missed.push(`${d} moved by ${JSON.stringify(move)}`)
          }
        }
        expect(missed).toEqual([])
        // Most of the moves put ink on the frame, so the check isn't empty.
        expect(shown).toBeGreaterThan(400)
      }).pipe(Effect.provide(services)),
    30_000,
  )

  it.effect("leaves out what can't show: a label beside the frame, a splash faded out, a piece clipped far away", () =>
    Effect.gen(function* () {
      const loaded = yield* Assets.load(
        {
          ...fonts,
          images: [Assets.image("face", new URL("../../../examples/showcase/assets/wave.png", import.meta.url))],
        },
        { fps: 30, width: viewport.width },
      )
      const sizes = Layout.sizesOf(loaded)
      // Of three labels, two lie more than twice the frame's width away; only the one in view is visible.
      const labels = Layout.lay(frame(label(420, 0.5), label(-300, 0.5), label(60, 1)), loaded.fonts, sizes)
      const visibleLabels = labels.frame.root.children.filter(
        (node) =>
          node._tag === "Text" &&
          Geometry.visible(
            frameSight,
            Geometry.paintedText(node, layoutText(node, loaded.fonts), loaded.fonts),
            node.opacity,
          ) !== undefined,
      )
      expect(visibleLabels).toHaveLength(1)
      // A splash at opacity 0, in a grainy layer under groups that move, scale and turn it, is gone;
      // the disc beside it stays.
      const splash = Inspect.layout(
        frame({
          _tag: "Group",
          layer: { filters: [Filters.Grain.with({ amount: 0.2, seed: 3 })] },
          children: [
            Scene.Group({
              at: { x: 5, y: 5 },
              children: [
                {
                  _tag: "Group",
                  transform: { origin: { x: 0, y: 0 }, scale: 1.7, rotation: 4 },
                  children: [
                    Scene.Group({
                      at: { x: 10, y: 0 },
                      children: [
                        Scene.Ellipse({
                          at: { x: 200, y: 30 },
                          anchor: "center",
                          width: 48,
                          height: 32,
                          fill: "#FF8800",
                          opacity: 0,
                        }),
                        Scene.Ellipse({ at: { x: 20, y: 20 }, anchor: "center", width: 20, height: 20, fill: white }),
                      ],
                    }),
                  ],
                },
              ],
            }),
          ],
        }),
        loaded.fonts,
        sizes,
      )
      expect(splash.filter((entry) => entry.kind === "Ellipse")).toHaveLength(1)
      // A picture cut into quarters by path clips, flying apart, zoomed in twelve times: of the four,
      // only the one in view survives group visibility.
      const pieces = Layout.lay(
        frame({
          _tag: "Group",
          at: { x: -40, y: -40 },
          transform: { origin: { x: 0, y: 0 }, scale: 12 },
          children: [
            piece("M 0 0 L 16 0 L 16 16 L 0 16 Z", 0, 0),
            piece("M 16 0 L 32 0 L 32 16 L 16 16 Z", 40, 0),
            piece("M 0 16 L 16 16 L 16 32 L 0 32 Z", 0, 40),
            piece("M 16 16 L 32 16 L 32 32 L 16 32 Z", -60, -60),
          ],
        }),
        loaded.fonts,
        sizes,
      )
      const zoomed = pieces.frame.root.children[1]
      if (zoomed?._tag !== "Group") throw new Error("Expected zoomed Group")
      const zoomedSight = Geometry.groupSight(zoomed, frameSight)
      if (zoomedSight === undefined) throw new Error("Expected zoomed Group in view")
      const visiblePieces = zoomed.children.filter((child) => {
        if (child._tag !== "Group") return false
        const outer = Geometry.groupSight(child, { toFrame: zoomedSight.inside, view: zoomedSight.view })
        if (outer === undefined) return false
        const clipped = child.children[0]
        return (
          clipped?._tag === "Group" &&
          Geometry.groupSight(clipped, { toFrame: outer.inside, view: outer.view }) !== undefined
        )
      })
      expect(visiblePieces).toHaveLength(1)
      // A disc with neither a fill nor a stroke paints nothing, and casts no shadow.
      const unpainted = Layout.lay(
        frame({
          _tag: "Group",
          shadow: { x: -228, y: 0, blur: 0, color: white },
          children: [
            Scene.Rect({ at: { x: 0, y: 70 }, width: 120, height: 10, fill: "#224466" }),
            Scene.Ellipse({ at: { x: 305, y: 40 }, anchor: "center", width: 10, height: 10, opacity: 0.5 }),
          ],
        }),
        loaded.fonts,
        sizes,
      )
      const shadowed = unpainted.frame.root.children[1]
      if (shadowed?._tag !== "Group") throw new Error("Expected shadowed Group")
      const disc = shadowed.children[1]
      if (disc?._tag !== "Ellipse") throw new Error("Expected unpainted Ellipse")
      expect(Geometry.shapeBox(disc, frameSight)).toBeUndefined()
    }).pipe(Effect.provide(services)),
  )
})
