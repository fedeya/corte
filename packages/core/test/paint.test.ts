import { expect, it } from "@effect/vitest"
import { Effect, Option, Result, Schema } from "effect"
import type { Component } from "effect/ui"
import { expectTypeOf } from "vitest"
import { Easing, Filters, Path, Scene, Video, VideoUI } from "corte-video"
import { services, skia } from "../../../tests/support.ts"

const size = { width: 160, height: 120 }
const stops = [
  { offset: 0, color: "red" },
  { offset: 1, color: "blue" },
]
const along = Scene.Paint.Linear({ from: { x: 0, y: 0 }, to: { x: "100%", y: 0 }, stops })
const across = Scene.Paint.Linear({ from: { x: 0, y: 0 }, to: { x: 0, y: "100%" }, stops })
const read = (bytes: Uint8Array) => (x: number, y: number) => {
  const start = (y * size.width + x) * 4
  return [...bytes.subarray(start, start + 4)]
}

it("keeps a pattern's reads through either order of path setters and provides the tile size", () => {
  const Motif = Video.view({
    name: "Clock",
    reads: { time: Video.Time, size: Video.Size },
    view: (h) => h.rect.style({ opacity: h.reads.time.age }),
  })
  const Drawing = Video.view({
    name: "Drawing",
    view: (h) => {
      const tile = h.pattern.geometry(size).children(Motif(h, {}))
      const stroke = { paint: tile, width: 18 }
      return h.path.style({ stroke }).source("M0 0H10")
    },
  })
  const Fitted = Video.view({
    name: "Fitted",
    view: (h) => {
      const tile = h.pattern.geometry(size).children(Motif(h, {}))
      return h.path.geometry(size).style({ fill: tile }).source("M0 0H10")
    },
  })
  expectTypeOf<Component.Requirements<typeof Drawing>>().toEqualTypeOf<Component.Shared<"TimeProvider">>()
  expectTypeOf<Component.Requirements<typeof Fitted>>().toEqualTypeOf<Component.Shared<"TimeProvider">>()
})

it("shares width, reveal and dash geometry with reusable regions", () => {
  const line = Schema.decodeSync(Path.Path)("M10 50H150")
  const bounds = (options: Scene.StrokeGeometry) =>
    Path.bounds(Option.getOrThrow(Path.boundary(Result.getOrThrow(Path.outline(line, options)))))
  expect(bounds({ width: 12, cap: "square" })).toEqual({ x: 4, y: 44, width: 152, height: 12 })
  expect(
    bounds({
      width: [
        [0, 0],
        [0.5, 30],
        [1, 0],
      ],
      range: { from: 0.25, to: 0.75 },
    }),
  ).toEqual({ x: 45, y: 35, width: 70, height: 30 })
  expect(bounds({ width: 8, range: { from: 0.25, to: 0.75 }, dash: [10, 10] })).toEqual({
    x: 50,
    y: 46,
    width: 65,
    height: 8,
  })
  expect(Path.boundary(Result.getOrThrow(Path.outline(line, { width: 4, range: { from: 0.8, to: 0.1 } })))).toEqual(
    Option.none(),
  )
  expect(
    Path.outline(line, {
      width: [
        [0, 2],
        [2, 10],
      ],
    }),
  ).toMatchObject({ failure: { operation: "outline" } })
  expect(Result.isFailure(Path.outline(line, { width: 10, dash: [0, 0] }))).toBe(true)
})

it.effect("maps length and width independently and keeps the original coordinates through a reveal", () =>
  Effect.gen(function* () {
    const Drawing = Video.view({
      name: "Ribbon",
      view: (h) =>
        h.group(
          h.path.source("M10 10H145V30H10").style({ stroke: { paint: along, width: 12 } }),
          h.path
            .source("M10 50H145V70H10")
            .style({ stroke: { paint: along, width: 12, paintSpace: "stroke", range: { from: 0.2, to: 1 } } }),
          h.path.source("M10 100H150").style({
            stroke: {
              paint: across,
              width: [
                [0, 0],
                [0.5, 30],
                [1, 0],
              ],
              paintSpace: "stroke",
            },
          }),
        ),
    })
    const { canvas } = yield* skia({})
    const { scene } = yield* VideoUI.prerender(Drawing, {}, size)
    const at = read(yield* canvas.rgba(scene))
    expect(at(20, 10)).toEqual(at(20, 30))
    expect(at(20, 50)[3]).toBe(0)
    expect(at(20, 70)[2]).toBeGreaterThan(235)
    expect(at(74, 50)[0]).toBeGreaterThan(185)
    expect(at(80, 87)[0]).toBeGreaterThan(215)
    expect(at(80, 112)[2]).toBeGreaterThan(215)
    expect(at(25, 112)[3]).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect("multiplies alpha through fills, pattern tiles, stroke opacity and the whole layer", () =>
  Effect.gen(function* () {
    const Drawing = Video.view({
      name: "Alpha",
      view: (h) =>
        h.group(
          h.rect
            .geometry({ width: 40, height: 40 })
            .style({ fill: "rgb(255 0 0 / 50%)", fillOpacity: 0.5, opacity: 0.5 }),
          h.rect
            .geometry({ at: { x: 60, y: 0 }, width: 40, height: 40 })
            .style({
              fill: h.pattern.geometry({ width: 8, height: 8 }).children(h.rect.style({ fill: "#00FF0080" })),
              fillOpacity: 0.5,
            }),
          h.path
            .source("M10 80H150")
            .style({
              stroke: { paint: "rgba(0, 0, 255, 0.5)", width: 12, opacity: 0.5, paintSpace: "stroke" },
              opacity: 0.5,
            }),
        ),
    })
    const { canvas } = yield* skia({})
    const { scene } = yield* VideoUI.prerender(Drawing, {}, size)
    const at = read(yield* canvas.rgba(scene))
    expect(at(20, 20)).toEqual([255, 0, 0, 32])
    expect(at(80, 20)).toEqual([0, 255, 0, 64])
    expect(at(80, 80)).toEqual([0, 0, 255, 32])
  }).pipe(Effect.provide(services)),
)

it.effect("repeats one drawing in local boxes and along a stroke, with independent layout and an explicit repeat", () =>
  Effect.gen(function* () {
    const Stripe = Video.view({
      name: "Stripe",
      reads: { size: Video.Size },
      view: (h) =>
        h.rect.geometry({ width: h.reads.size.width / 2, height: h.reads.size.height }).style({ fill: "red" }),
    })
    const Drawing = Video.view({
      name: "Swatch",
      view: (h) => {
        const tile = h.pattern
          .geometry({ width: 12, height: 12 })
          .style({ repeat: { width: 20, height: "100%" } })
          .children(Stripe(h, {}))
        return h.group(
          h.rect.geometry({ at: { x: 7, y: 0 }, width: 120, height: 40 }).style({ fill: tile }),
          h.path.style({ stroke: { paint: tile, width: 28, paintSpace: "stroke" } }).source("M7 65H147"),
          h.rect
            .geometry({ at: { x: 7, y: 90 }, width: 120, height: 25 })
            .style({ fill: tile })
            .style({ fill: "blue" }),
        )
      },
    })
    const { canvas } = yield* skia({})
    const { scene } = yield* VideoUI.prerender(Drawing, {}, size)
    const decoded = yield* Schema.decodeEffect(Scene.Frame)(yield* Schema.encodeEffect(Scene.Frame)(scene))
    const pixels = yield* canvas.rgba(decoded)
    expect(yield* canvas.rgba(scene)).toEqual(pixels)
    const at = read(pixels)
    for (const y of [5, 35, 55, 75]) {
      expect(at(11, y)).toEqual([255, 0, 0, 255])
      expect(at(21, y)[3]).toBe(0)
      expect(at(31, y)).toEqual(at(11, y))
    }
    expect(at(11, 101)).toEqual([0, 0, 255, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("turns a conic clockwise and composites translucent self crossings only once", () =>
  Effect.gen(function* () {
    const Drawing = Video.view({
      name: "Sweep",
      view: (h) =>
        h.group(
          h.rect
            .geometry({ width: 70, height: 70 })
            .style({ fill: Scene.Paint.Conic({ center: { x: "50%", y: "50%" }, angle: 90, stops }) }),
          h.path
            .source("M90 10L150 100H90L150 10")
            .style({ stroke: { paint: along, paintSpace: "stroke", width: 12, opacity: 0.5 } }),
        ),
    })
    const { canvas } = yield* skia({})
    const { scene } = yield* VideoUI.prerender(Drawing, {}, size)
    const at = read(yield* canvas.rgba(scene))
    expect(at(32, 60)[0]).toBeGreaterThan(235)
    expect(at(38, 60)[2]).toBeGreaterThan(235)
    expect(at(120, 55)[3]).toBe(128)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps transformed tiles local through a filter, a mask and an even-odd hole", () =>
  Effect.gen(function* () {
    const Wallpaper = Video.view({
      name: "Wallpaper",
      props: Schema.Struct({ shift: Schema.Finite }),
      view: (h) => {
        const checks = h.pattern
          .geometry({ width: 20, height: 20 })
          .style({ transform: { matrix: [1, 0, 0, 1, h.props.shift, 0] } })
          .children(
            h.rect.style({ fill: "black" }),
            h.rect.geometry({ width: 10, height: 20 }).style({ fill: "white" }),
          )
        return h.layer
          .geometry(size)
          .style({ filters: [Filters.Dither.with({ palette: ["#0000FF", "#FF0000"], pattern: "none" })] })
          .children(
            h.mask(h.rect.geometry({ width: 110, height: 120 }).style({ fill: "white" })),
            h.path
              .source("M0 0H150V110H0Z M30 35H70V65H30Z")
              .style({ fill: checks, fillRule: "evenodd", translate: { x: 5, y: 0 } }),
          )
      },
    })
    const { canvas } = yield* skia({})
    const render = (shift: number) =>
      VideoUI.prerender(Wallpaper, { shift }, size).pipe(Effect.flatMap(({ scene }) => canvas.rgba(scene)))
    const first = yield* render(0)
    const moved = yield* render(10)
    expect(yield* render(0)).toEqual(first)
    expect(read(first)(10, 10)).toEqual([255, 0, 0, 255])
    expect(read(moved)(10, 10)).toEqual([0, 0, 255, 255])
    expect(read(moved)(50, 45)[3]).toBe(0)
    expect(read(moved)(120, 45)[3]).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect("places the seam on the closing edge and preserves steps and multiple contours", () =>
  Effect.gen(function* () {
    const Drawing = Video.view({
      name: "Contour",
      view: (h) =>
        h.group(
          h.path.source("M20 15H100V65H20Z").style({ stroke: { paint: along, paintSpace: "stroke", width: 10 } }),
          h.path.source("M10 95H70M90 95H150").style({
            stroke: {
              paint: along,
              paintSpace: "stroke",
              width: [
                [0, 6],
                [0.25, 6],
                [0.25, 24],
                [1, 24],
              ],
            },
          }),
        ),
    })
    const { canvas } = yield* skia({})
    const { scene } = yield* VideoUI.prerender(Drawing, {}, size)
    const at = read(yield* canvas.rgba(scene))
    expect(at(20, 24)[2]).toBeGreaterThan(230)
    expect(at(30, 15)[0]).toBeGreaterThan(230)
    expect(at(34, 103)[3]).toBe(0)
    expect(at(47, 103)[3]).toBe(255)
    expect(at(95, 95)[2]).toBeGreaterThan(130)
  }).pipe(Effect.provide(services)),
)

it.effect("mounts patterns in both span paint and badge stroke, leaving the label's text intact", () =>
  Effect.gen(function* () {
    const Drawing = Video.view({
      name: "Words",
      view: (h) => {
        const tile = h.pattern.geometry({ width: 8, height: 8 }).children(h.rect.style({ fill: "red" }))
        return h.label
          .style({ fontSize: 32, fill: "white" })
          .children(
            h.span.style({ fill: tile, box: { fill: "blue", stroke: { paint: tile, width: 2 } } }).children("Test"),
          )
      },
    })
    const { canvas } = yield* skia()
    const { scene } = yield* VideoUI.prerender(Drawing, {}, size)
    expect(scene.root.children[0]).toMatchObject({
      _tag: "Text",
      text: "Test",
      runs: [{ text: "Test", fill: { _tag: "Pattern" }, box: { stroke: { paint: { _tag: "Pattern" } } } }],
    })
    const bytes = yield* canvas.rgba(scene)
    expect(bytes.some((v, i) => i % 4 === 0 && v === 255)).toBe(true)
    expect(bytes.some((v, i) => i % 4 === 2 && v === 255)).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps narrow piecewise pressure peaks in both the drawing and its outline", () =>
  Effect.gen(function* () {
    const spike = Easing.piecewise([
      [0, 0],
      [0.01, 10],
      [0.02, 0.02],
      [1, 1],
    ])
    const nested = Easing.piecewise([
      [0, 0],
      [0.5, 1, spike],
      [1, 1],
    ])
    const d = "M10 60H1010"
    const line = yield* Schema.decodeEffect(Path.Path)(d)
    const { canvas } = yield* skia({})
    for (const [ease, x] of [
      [spike, 20],
      [nested, 15],
    ] as const) {
      const pen: Scene.StrokeGeometry = {
        width: [
          [0, 10],
          [1, 20, ease],
        ],
      }
      const region = yield* Effect.fromResult(Path.outline(line, pen))
      const bounds = Path.bounds(Option.getOrThrow(Path.boundary(region)))
      expect(bounds.height).toBeCloseTo(110)
      const Drawing = Video.view({
        name: "Pressure",
        view: (h) => h.path.source(d).style({ stroke: { ...pen, paint: "red" } }),
      })
      const { scene } = yield* VideoUI.prerender(Drawing, {}, size)
      const at = read(yield* canvas.rgba(scene))
      expect(at(x, 25)[3]).toBe(255)
      expect(at(35, 25)[3]).toBe(0)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("joins a dash across a closed contour's seam without interpolating paint across the wrap", () =>
  Effect.gen(function* () {
    const d = "M20 20H120V120H20Z"
    const { canvas } = yield* skia({})
    const path = yield* Schema.decodeEffect(Path.Path)(d)
    const pen: Scene.StrokeGeometry = { width: 10, dash: [70, 20], join: "miter", range: { from: 0, to: 1 } }
    const outline = yield* Effect.fromResult(Path.outline(path, pen))
    const cases = ["solid", "outline", "along", "offset", "gap", "partial", "bevel"] as const
    const Shapes = Video.view({
      name: "DashedSeam",
      props: Schema.Struct({ kind: Schema.Literals(cases) }),
      view: (h) => {
        const kind = h.props.kind
        if (kind === "outline") return h.path.source(outline).style({ fill: "red" })
        return h.path.source(d).style({
          stroke: {
            ...pen,
            paint: kind === "along" ? along : "red",
            paintSpace: kind === "along" ? "stroke" : "box",
            join: kind === "bevel" ? "bevel" : "miter",
            width:
              kind === "along"
                ? [
                    [0, 10],
                    [0.5, 14],
                    [1, 18],
                  ]
                : 10,
            dash: kind === "gap" ? [50, 30] : pen.dash,
            dashOffset: kind === "offset" ? 15 : 0,
            range: kind === "partial" ? { from: 0, to: 0.97 } : pen.range,
          },
        })
      },
    })
    for (const kind of cases) {
      const { scene } = yield* VideoUI.prerender(Shapes, { kind }, size)
      const at = read(yield* canvas.rgba(scene))
      expect(at(16, 16)[3], kind).toBe(["gap", "partial", "bevel"].includes(kind) ? 0 : 255)
      if (kind === "along") {
        expect(at(20, 29)[2]).toBeGreaterThan(235)
        expect(at(29, 20)[0]).toBeGreaterThan(235)
        expect(at(100, 20)[3]).toBe(0)
        expect(at(12, 30)[3]).toBe(255)
        expect(at(30, 12)[3]).toBe(0)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect("keeps zero-length contours at their original pressure and reveal distance", () =>
  Effect.gen(function* () {
    const d = "M10 30H20 M60 80L60 80 M100 30H110"
    const path = yield* Schema.decodeEffect(Path.Path)(d)
    const { canvas } = yield* skia({})
    const cases = [
      [{ width: 10 }, true],
      [
        {
          width: [
            [0, 10],
            [1, 10],
          ],
        },
        true,
      ],
      [{ width: 10, range: { from: 0, to: 1 } }, true],
      [{ width: 10, range: { from: 0, to: 0.49 } }, false],
      [{ width: 10, range: { from: 0, to: 0.5 } }, true],
      [{ width: 10, range: { from: 0.5, to: 1 } }, false],
    ] as const
    for (const [geometry, visible] of cases) {
      const pen: Scene.StrokeGeometry = { ...geometry, cap: "round" }
      const outline = yield* Effect.fromResult(Path.outline(path, pen))
      const Drawing = Video.view({
        name: "Dot",
        props: Schema.Struct({ area: Schema.Boolean }),
        view: (h) =>
          h.props.area
            ? h.path.source(outline).style({ fill: "red" })
            : h.path.source(d).style({ stroke: { ...pen, paint: "red" } }),
      })
      for (const area of [false, true]) {
        const { scene } = yield* VideoUI.prerender(Drawing, { area }, size)
        const at = read(yield* canvas.rgba(scene))
        expect(at(60, 80)[3]).toBe(visible ? 255 : 0)
        expect(at(64, 84)[3]).toBe(0)
      }
    }
    const Ink = Video.view({
      name: "PressureDot",
      view: (h) =>
        h.group(
          h.path.source(d).style({
            stroke: {
              width: [
                [0, 2],
                [0.5, 20],
                [1, 2],
              ],
              cap: "round",
              paint: along,
              paintSpace: "stroke",
            },
          }),
          h.path.source("M30 80L30 80").style({
            stroke: {
              width: [
                [0, 10],
                [1, 12],
              ],
              cap: "square",
              paint: "red",
            },
          }),
          h.path.source("M90 80L90 80").style({
            stroke: {
              width: [
                [0, 10],
                [1, 12],
              ],
              cap: "butt",
              paint: "red",
            },
          }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Ink, {}, size)
    const at = read(yield* canvas.rgba(scene))
    expect(at(60, 87)[3]).toBe(255)
    // Halfway along the pen, the gradient shows its halfway color: red to blue mixed in OKLab, #8C53A2.
    expect(at(60, 80)[0]).toBeCloseTo(0x8c, -1)
    expect(at(60, 80)[2]).toBeCloseTo(0xa2, -1)
    expect(at(34, 84)[3]).toBe(255)
    expect(at(90, 80)[3]).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the same gradient when a new contour only moves the pen", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia({})
    const draw = (commands: Path.Commands) =>
      canvas.rgba(
        Scene.Frame({
          ...size,
          root: Scene.Group({ children: [Scene.LinkedPath({ commands, stroke: { paint: along, width: 8 } })] }),
        }),
      )
    const start = Path.moveTo({ x: 10, y: 10 })
    for (const step of [
      Path.lineTo({ x: 110, y: 50 }),
      Path.cubicTo({ control1: { x: 15, y: 80 }, control2: { x: 100, y: 80 }, to: { x: 110, y: 10 } }),
      Path.ellipticalArcTo({
        radiusX: 70,
        radiusY: 35,
        rotationDegrees: 35,
        size: "small",
        direction: "counterclockwise",
        to: { x: 110, y: 50 },
      }),
    ]) {
      const original = yield* draw([start, step])
      const moved = yield* draw([start, step, Path.moveTo({ x: 1000, y: 900 })])
      expect(original.some((byte) => byte !== 0)).toBe(true)
      if (step[0] === "L") expect(read(moved)(100, 46)).toEqual(read(original)(100, 46))
      expect(moved).toEqual(original)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("a round cap can paint a zero-length line, while a move alone leaves no mark", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia({})
    const point = { x: 60, y: 50 }
    const draw = (commands: Path.Commands) =>
      canvas.rgba(
        Scene.Frame({
          ...size,
          root: Scene.Group({
            children: [Scene.LinkedPath({ commands, stroke: { paint: "red", width: 10, cap: "round" } })],
          }),
        }),
      )
    expect(read(yield* draw([Path.moveTo(point)]))(60, 50)).toEqual([0, 0, 0, 0])
    expect(read(yield* draw([Path.moveTo(point), Path.lineTo(point)]))(60, 50)).toEqual([255, 0, 0, 255])
  }).pipe(Effect.provide(services)),
)
