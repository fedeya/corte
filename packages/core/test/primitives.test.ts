import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path, Schema } from "effect"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { interpolate, noise, progress, random, Track } from "corte-video/Animation"
import { FrameIndex, prepare } from "corte-video/Film"
import { Easing, Assets, Film, type Rasterizer, Scene, Skia, Video, VideoUI } from "corte-video"
import * as Layout from "../src/layout/layout.ts"
import * as Strip from "../src/render/strip.ts"
import { layoutText } from "../src/layout/text-lines.ts"
import * as Metrics from "../src/text/metrics.ts"
import { fonts as declared, mono, Mono, services, skia, withCache } from "../../../tests/support.ts"

const viewport = { width: 200, height: 100 }
const black = Scene.Rect({ at: { x: 0, y: 0 }, width: 200, height: 100, fill: "#000000" })

const raster = Effect.fnUntraced(function* (...nodes: ReadonlyArray<Scene.Node>) {
  const { look } = yield* skia()
  return yield* look(
    Scene.Frame({ width: viewport.width, height: viewport.height, root: Scene.Group({ children: [black, ...nodes] }) }),
  )
})

it.effect("centers and right-aligns text on its anchor", () =>
  Effect.gen(function* () {
    const line = (x: "center" | "end") =>
      Scene.Text({
        at: { x: 100, y: 60 },
        anchor: { x, y: "baseline" },
        fontSize: 30,
        fill: "#FFFFFF",
        opacity: 1,
        text: "HELLO",
      })
    const centered = (yield* raster(line("center"))).inkColumns()
    const left = centered[0] ?? 0
    const right = centered.at(-1) ?? 0
    expect(Math.abs(100 - left - (right - 100))).toBeLessThanOrEqual(3)
    const ended = (yield* raster(line("end"))).inkColumns()
    expect(ended.at(-1)).toBeLessThanOrEqual(100)
    expect(ended.at(-1)).toBeGreaterThan(95)
  }).pipe(Effect.provide(services)),
)

it.effect("styles runs of one line and keeps its spaces", () =>
  Effect.gen(function* () {
    const { at } = yield* raster({
      _tag: "Text",
      at: { x: 10, y: 70 },
      anchor: { y: "baseline" },
      fontSize: 60,
      fill: "#FFFFFF",
      opacity: 1,
      text: "■  ■",
      runs: [{ text: "■", fill: "#FF0000" }, { text: "  " }, { text: "■", fill: "#00FF00", family: mono.family }],
    })
    expect(at(30, 50)).toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("paints overlapping letters of one styled run at one opacity across scripts", () =>
  Effect.gen(function* () {
    const { pixels } = yield* raster({
      _tag: "Text",
      at: { x: 90, y: 70 },
      anchor: { y: "baseline" },
      fontSize: 60,
      letterSpacing: -40,
      fill: "#FFFFFF",
      runs: [{ text: "AА", opacity: 0.5 }], // Latin A followed by Cyrillic A.
    })
    let brightest = 0
    for (let i = 0; i < pixels.length; i += 4) brightest = Math.max(brightest, pixels[i] ?? 0)
    expect(brightest).toBe(128)
  }).pipe(Effect.provide(services)),
)

it.effect("fades groups, clips them, and paints ellipses, strokes and gradients", () =>
  Effect.gen(function* () {
    const white = Scene.Rect({ at: { x: 0, y: 0 }, width: 200, height: 100, radius: 0, fill: "#FFFFFF" })
    const { at } = yield* raster(
      { _tag: "Group", opacity: 0.5, clip: { x: 0, y: 0, width: 50, height: 50 }, children: [white] },
      Scene.Ellipse({ at: { x: 150, y: 25 }, anchor: "center", width: 40, height: 40, fill: "#00FF00" }),
      Scene.Path({ d: "M 60 80 L 140 80", stroke: { paint: "#0000FF", width: 6 } }),
      Scene.Rect({
        at: { x: 0, y: 90 },
        width: 200,
        height: 10,
        radius: 0,
        fill: {
          _tag: "Linear",
          from: { x: 0, y: -90 },
          to: { x: 200, y: -90 },
          stops: [
            { offset: 0, color: "#000000" },
            { offset: 1, color: "#FFFFFF" },
          ],
        },
      }),
    )
    expect(at(25, 25)[0]).toBeGreaterThan(110)
    expect(at(25, 25)[0]).toBeLessThan(145)
    expect(at(75, 25)).toEqual([0, 0, 0])
    expect(at(150, 25)).toEqual([0, 255, 0])
    expect(at(125, 25)).toEqual([0, 0, 0])
    expect(at(100, 80)).toEqual([0, 0, 255])
    expect(at(5, 95)[0]).toBeLessThan(20)
    expect(at(195, 95)[0]).toBeGreaterThan(235)

    // An elliptical radial gradient reaches its edge sooner vertically than horizontally.
    const vignette = yield* raster(
      Scene.Rect({
        at: { x: 0, y: 0 },
        width: 200,
        height: 100,
        radius: 0,
        fill: {
          _tag: "Radial",
          center: { x: 100, y: 50 },
          radius: 100,
          radiusY: 50,
          stops: [
            { offset: 0, color: "#FFFFFF" },
            { offset: 1, color: "#000000" },
          ],
        },
      }),
    )
    const [vertical = 0] = vignette.at(100, 25)
    const [horizontal = 0] = vignette.at(150, 50)
    expect(Math.abs(vertical - horizontal)).toBeLessThan(5)
  }).pipe(Effect.provide(services)),
)

// A rect without a fill draws only its stroke, as an ellipse or a path does: a stamp's frame.
const Outline = Video.view({
  name: "Outline",
  props: Schema.Struct({}),
  view: (h) =>
    h.group(
      h.rect
        .geometry({ at: { x: 40, y: 20 }, width: 120, height: 60 })
        .style({ stroke: { paint: "#FF0000", width: 6 } }),
      // Neither fill nor stroke: valid, and nothing to see.
      h.rect.geometry({ at: { x: 0, y: 0 }, width: 200, height: 100 }),
    ),
})

const outlines = (canvas: Rasterizer.Canvas) =>
  Effect.gen(function* () {
    const { scene } = yield* VideoUI.prerender(Outline, {}, viewport)
    expect(scene.root.children.map((node) => node._tag)).toEqual(["Rect", "Rect"])
    const pixels = yield* canvas.rgba(scene)
    const at = (x: number, y: number) => [
      ...pixels.subarray((y * viewport.width + x) * 4, (y * viewport.width + x) * 4 + 4),
    ]
    const red = [255, 0, 0, 255]
    const clear = [0, 0, 0, 0]
    // The border, on every side.
    expect([at(40, 50), at(159, 50), at(100, 20), at(100, 79)]).toEqual([red, red, red, red])
    // The inside, and around it.
    expect([at(100, 50), at(50, 30), at(10, 50), at(100, 5)]).toEqual([clear, clear, clear, clear])
  })

it.effect("draws a rect without a fill as its outline", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    yield* outlines(canvas)
  }).pipe(Effect.provide(services)),
)

// White at half opacity: a canvas's pixels are straight, as a PNG's are, so the colour stays white
// and only the alpha halves.
const halfWhite = (canvas: Rasterizer.Canvas) =>
  Effect.gen(function* () {
    const frame = Scene.Frame({
      width: 4,
      height: 4,
      root: Scene.Group({
        opacity: 0.5,
        children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 4, height: 4, fill: "#FFFFFF" })],
      }),
    })
    const [red = 0, green = 0, blue = 0, alpha = 0] = (yield* canvas.rgba(frame)).subarray(20, 24)
    expect(Math.min(red, green, blue)).toBeGreaterThanOrEqual(254)
    expect(Math.abs(alpha - 128)).toBeLessThanOrEqual(1)
    // Over a background, it's the colour seen: half white over black.
    const [over = 0, , , opaque = 0] = (yield* canvas.rgba(frame, { background: "#000000" })).subarray(20, 24)
    expect(Math.abs(over - 128)).toBeLessThanOrEqual(1)
    expect(opaque).toBe(255)
  })

it.effect("gives a frame's pixels straight, not multiplied by their alpha", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    yield* halfWhite(canvas)
  }).pipe(Effect.provide(services)),
)

// A shape's opacity fades what it draws as one: a fill alone, a stroke alone that crosses itself,
// and a fill with the stroke over it, where the fill must not show through the stroke's inner half.
it.effect("fades a fill, a stroke and both together at the shape's opacity", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const width = 60
    const pixels = yield* canvas.rgba(
      Scene.Frame({
        width,
        height: 20,
        root: Scene.Group({
          children: [
            Scene.Rect({ at: { x: 0, y: 0 }, width: 10, height: 10, fill: "#FF0000", fillOpacity: 0.5, opacity: 0.5 }),
            Scene.Path({ d: "M12 6H28M20 0V12", stroke: { paint: "#00FF00", width: 4 }, opacity: 0.5 }),
            Scene.Rect({
              at: { x: 40, y: 4 },
              width: 12,
              height: 12,
              fill: "#FF0000",
              stroke: { paint: "#0000FF", width: 4 },
              opacity: 0.5,
            }),
          ],
        }),
      }),
    )
    const at = (x: number, y: number) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
    const near = (pixel: ReadonlyArray<number>, expected: ReadonlyArray<number>) =>
      expect(
        Math.max(...pixel.map((value, channel) => Math.abs(value - (expected[channel] ?? 0)))),
      ).toBeLessThanOrEqual(1)
    near(at(5, 5), [255, 0, 0, 64])
    near(at(14, 5), [0, 255, 0, 128])
    // Where the stroke crosses itself it is still one stroke.
    near(at(20, 5), [0, 255, 0, 128])
    near(at(46, 10), [255, 0, 0, 128])
    near(at(40, 10), [0, 0, 255, 128])
    near(at(39, 10), [0, 0, 255, 128])
  }).pipe(Effect.provide(services)),
)

it.effect("draws a frame over the background it's given, of any color, and fails on one that isn't", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const empty = Scene.Frame({ width: 2, height: 2, root: Scene.Group({ children: [] }) })
    const pixel = (rgba: Uint8Array) => [...rgba.subarray(0, 4)]
    expect(pixel(yield* canvas.rgba(empty))).toEqual([0, 0, 0, 0])
    expect(pixel(yield* canvas.rgba(empty, { background: "#FF0000" }))).toEqual([255, 0, 0, 255])
    expect(pixel(yield* canvas.rgba(empty, { background: "rgb(0 128 255)" }))).toEqual([0, 128, 255, 255])
    const error = yield* Effect.flip(canvas.rgba(empty, { background: "not a color" }))
    expect(error._tag).toBe("RasterError")
    expect(error.message).toContain("not a color")
  }).pipe(Effect.provide(services)),
)

it.effect("draws the same pixels for the same layered frame across repeated draws", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const layered = Scene.Frame({
      width: 8,
      height: 8,
      root: Scene.Group({
        children: [
          {
            _tag: "Group",
            layer: { resolution: 1 / 2 },
            children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 8, height: 8, fill: "#FFFFFF" })],
          },
        ],
      }),
    })
    const first = yield* canvas.rgba(layered)
    expect(yield* canvas.rgba(layered)).toEqual(first)
  }).pipe(Effect.provide(services)),
)

it.effect("compiles spans, shapes, opacity and clips from an Effect UI view", () =>
  Effect.gen(function* () {
    const Props = Schema.Struct({ frame: FrameIndex })
    const Card = Video.component({ name: "Card", props: Props, model: Props, message: Schema.Never }).make({
      init: ({ props }) => props,
      update: ({ model }) => model,
      view: (h) =>
        h.group.style({ opacity: 0.8, clip: { x: 0, y: 0, width: 200, height: 100, radius: 12 } }).children(
          h.ellipse
            .geometry({ at: { x: 20, y: 20 }, anchor: "center", width: 16, height: 16 })
            .style({ fill: "#DCFF47" }),
          h.path.d("M 0 0 L 10 10").style({ stroke: { paint: "#FFFFFF", width: 2 } }),
          h.label
            .geometry({ at: { x: 100, y: 60 }, anchor: { x: "center", y: "baseline" } })
            .style({ fontSize: 20, fill: "#FFFFFF", opacity: 1, textAlign: "center" })
            .children("const ", h.span.style({ fill: "#FF6443" }).children("space")),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Card, { frame: FrameIndex.make(0) }, viewport)
    expect(scene.root).toMatchObject({ opacity: 0.8, clip: { radius: 12 } })
    expect(scene.root.children.map((node) => node._tag)).toEqual(["Ellipse", "Path", "Text"])
    expect(scene.root.children[2]).toMatchObject({
      text: "const space",
      runs: [{ text: "const " }, { text: "space", fill: "#FF6443" }],
    })
  }),
)

it("eases, springs and types", () => {
  expect(
    interpolate(5, [
      [0, 0],
      [10, 100],
    ]),
  ).toBe(50)
  expect(
    interpolate(-3, [
      [0, 0],
      [10, 100],
    ]),
  ).toBe(0)
  expect(
    interpolate(30, [
      [0, 0],
      [10, 100],
      [20, 40],
    ]),
  ).toBe(40)
  expect(
    interpolate(
      5,
      [
        [0, 0],
        [10, 1],
      ],
      { easing: Easing.easeOut },
    ),
  ).toBeCloseTo(Easing.evaluate(Easing.easeOut, 0.5))
  expect(
    Math.max(...Array.from({ length: 30 }, (_, frame) => Easing.evaluate(Easing.backOut, frame / 29))),
  ).toBeGreaterThan(1)
})

it("springs past its end by the overshoot asked for, swings back and rests on 1 when the window closes", () => {
  const read = (overshoot: number) => {
    const curve = Easing.spring({ overshoot })
    return Array.from({ length: 10_001 }, (_, step) => Easing.evaluate(curve, step / 10_000))
  }
  for (const overshoot of [0.08, 0.2, 0.36, 0.95]) {
    const values = read(overshoot)
    const peak = Math.max(...values)
    const at = values.indexOf(peak)
    // The first swing is the highest, and it goes past by the number written.
    expect(Easing.evaluate(Easing.spring({ overshoot }), 1 - overshoot ** 0.25)).toBeCloseTo(1 + overshoot, 13)
    expect(peak).toBeLessThanOrEqual(1 + overshoot + 1e-13)
    expect(at / 10_000).toBeCloseTo(1 - overshoot ** 0.25, 3)
    expect(values.slice(0, at).every((value, step) => step === 0 || value > (values[step - 1] ?? 0))).toBe(true)
    // The swing back is that much of the first one, and by the end nothing is left of either.
    expect(Math.min(...values.slice(at))).toBeCloseTo(1 - overshoot ** 2, 3)
    expect([values[0], values.at(-1)]).toEqual([0, 1])
    expect(Math.abs((values.at(-2) ?? 0) - 1)).toBeLessThan(1e-12)
  }
  // With none, it only ever rises.
  const still = read(0)
  expect(Math.max(...still)).toBe(1)
  expect(still.every((value, step) => step === 0 || value >= (still[step - 1] ?? 0))).toBe(true)
  // The same curve at any rate: the window says how long the settling takes.
  const pop = Easing.spring({ overshoot: 0.2 })
  expect(progress(0.4, { from: 0, to: 0.8 }, { easing: pop })).toBe(Easing.evaluate(pop, 0.5))
  // The smallest steps from either end stay numbers.
  for (const overshoot of [Number.MIN_VALUE, Number.EPSILON, 1 - Number.EPSILON]) {
    const curve = Easing.spring({ overshoot })
    for (const at of [Number.MIN_VALUE, Number.EPSILON, 0.5, 1 - Number.EPSILON]) {
      expect(Number.isFinite(Easing.evaluate(curve, at))).toBe(true)
    }
  }
})

it("keeps a spring as its one number through JSON, and rejects an overshoot it can't settle from", () => {
  const codec = Schema.fromJsonString(Schema.toCodecJson(Easing.Easing))
  const encoded = Schema.encodeSync(codec)(Easing.spring({ overshoot: 0.2 }))
  expect(JSON.parse(encoded)).toEqual({ _tag: "Spring", overshoot: 0.2 })
  expect(Schema.decodeSync(codec)(encoded)).toEqual(Easing.spring({ overshoot: 0.2 }))
  // As the way to a point of a longer curve.
  const landing = Easing.piecewise([
    [0, 0],
    [0.5, 0.5, Easing.spring({ overshoot: 0.3 })],
    [1, 1],
  ])
  expect(Schema.decodeSync(codec)(Schema.encodeSync(codec)(landing))).toEqual(landing)
  for (const invalid of [-0.1, 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(() => Easing.spring({ overshoot: invalid })).toThrow(Schema.SchemaError)
  }
  expect(Schema.is(Easing.Easing)({ _tag: "Spring", overshoot: "0.2" })).toBe(false)
  // @ts-expect-error A spring says how far past its end it goes.
  expect(() => Easing.spring({})).toThrow(Schema.SchemaError)
})

it("samples progress between two numbers, linear unless eased", () => {
  const span = { from: 30, to: 60 }
  expect([29, 30, 45, 60, 61].map((value) => progress(value, span))).toEqual([0, 0, 0.5, 1, 1])
  expect(progress(45, span, { easing: Easing.easeOut })).toBeCloseTo(Easing.evaluate(Easing.easeOut, 0.5))
  expect(progress(-0.5, { from: -2, to: 1 })).toBe(0.5)
  const limit = Number.MAX_VALUE
  expect([-limit, 0, limit].map((value) => progress(value, { from: -limit, to: limit }))).toEqual([0, 0.5, 1])
})

it("rejects a positional call, an easing beside the endpoints and a call with no value, saying what to write", () => {
  // @ts-expect-error JavaScript callers can still pass positional endpoints at runtime.
  expect(() => progress(60, 30, 60)).toThrow("Animation.progress over a number takes { from, to } as numbers")
  // @ts-expect-error The easing goes in a third argument.
  expect(() => progress(45, { from: 30, to: 60, easing: Easing.easeOut })).toThrow(
    "Animation.progress(t, { from, to }, { easing })",
  )
  // @ts-expect-error It has no form that takes the value later.
  expect(() => progress({ from: 30, to: 60 })).toThrow("it has no data-last form")
})

it("draws the same random numbers and noise for the same seed and keys, in any order", () => {
  // A function, not a stream: asking again, or in another order, gives the same number.
  const forward = Array.from({ length: 1000 }, (_, index) => random(42, index))
  const backward = Array.from({ length: 1000 }, (_, index) => random(42, 999 - index)).reverse()
  expect(backward).toEqual(forward)
  expect(random(42, 7, 1)).not.toBe(random(42, 7, 2))
  expect(random(42, 7)).not.toBe(random(43, 7))
  // Fractions and big numbers are keys too.
  expect(random(1, 0.5)).not.toBe(random(1, 0.25))
  expect(random(1, 2 ** 40)).not.toBe(random(1, 2 ** 40 + 1))
  // Spread evenly over [0, 1): a tenth of them in each tenth.
  const many = Array.from({ length: 20_000 }, (_, index) => random(7, index))
  expect(Math.min(...many)).toBeGreaterThanOrEqual(0)
  expect(Math.max(...many)).toBeLessThan(1)
  for (let tenth = 0; tenth < 10; tenth++) {
    const share = many.filter((value) => Math.floor(value * 10) === tenth).length / many.length
    expect(Math.abs(share - 0.1)).toBeLessThan(0.01)
  }

  // Noise passes through a random value at each whole step and eases between them.
  const wiggle = Array.from({ length: 2000 }, (_, index) => noise(index / 100, 3))
  expect(noise(2, 3)).toBeCloseTo(random(3, 2) * 2 - 1, 12)
  expect(Math.min(...wiggle)).toBeGreaterThanOrEqual(-1)
  expect(Math.max(...wiggle)).toBeLessThan(1)
  expect(Math.max(...wiggle.slice(1).map((value, index) => Math.abs(value - (wiggle[index] ?? 0))))).toBeLessThan(0.05)
  expect(noise(4.5, 3)).not.toBe(noise(4.5, 4))
})

it("eases each point of a track by its own curve, before, between and past its points", () => {
  const lift = (frame: number) =>
    interpolate(frame, [
      [0, 0],
      [10, 1, Easing.backOut],
      [20, 0],
    ])
  expect(Math.max(...Array.from({ length: 11 }, (_, frame) => lift(frame)))).toBeGreaterThan(1)
  // The segment after it eases with the default, linear.
  expect(lift(15)).toBeCloseTo(0.5)
  // Before the first point, and between two.
  expect(lift(-2)).toBe(0)
  expect(lift(2.5)).toBeCloseTo(Easing.evaluate(Easing.backOut, 0.25))
  expect(() =>
    interpolate(0, [
      [4, 0],
      [2, 1],
    ]),
  ).toThrow("A point at 2 can't come after the one at 4")
  // Two points at one place are a step: from there on, the second holds.
  const flash = (frame: number) =>
    interpolate(frame, [
      [30, 0],
      [30, 1],
      [40, 0],
    ])
  expect([flash(29), flash(30), flash(35), flash(40)]).toEqual([0, 1, 0.5, 0])
  // The first point has nothing to ease from.
  const eased = [0, 0, Easing.easeIn] as const
  // @ts-expect-error the first point takes no easing
  expect(() => interpolate(5, [eased, [10, 1]])).toThrow("first point takes no easing")
})

it("decodes a track that comes as data into the points interpolate takes, or says what's wrong", () => {
  const decode = Schema.decodeUnknownExit(Track(Schema.Finite))
  // As it comes from a file.
  const track = Schema.decodeUnknownSync(Track(Schema.Finite))(
    JSON.parse('[[0, 0], [12, 1, {"_tag": "Preset", "name": "backOut"}], [12, 0.5]]'),
  )
  expect([interpolate(6, track), interpolate(12, track)]).toEqual([Easing.evaluate(Easing.backOut, 0.5), 0.5])
  const failure = (input: unknown) => {
    const exit = decode(input)
    return exit._tag === "Failure" ? String(exit.cause) : "decoded"
  }
  expect(
    failure([
      [4, 0],
      [2, 1],
    ]),
  ).toContain("A point at 2 can't come after the one at 4")
  expect(failure([[0, Number.NaN]])).not.toBe("decoded")
  expect(failure([[0, 0, Easing.easeOut]])).not.toBe("decoded")
  expect(
    failure([
      [0, 0],
      [5, 1, "easeOut"],
    ]),
  ).not.toBe("decoded")
  expect(failure([])).not.toBe("decoded")
  expect(failure([[0, 0], [5]])).not.toBe("decoded")
})

it("solves Bézier time, jumps at curve points and round-trips nested curves through JSON", () => {
  const root = Easing.cubicBezier({ x1: 0, y1: 1 / 3, x2: 0, y2: 2 / 3 })
  // Elapsed progress is t³ and the y coordinate is t.
  expect(Easing.evaluate(root, 0.125)).toBeCloseTo(0.5, 10)
  const curve = Easing.piecewise([
    [0, 0],
    [0.5, 1.5, root],
    [0.5, -0.5],
    [1, 1],
  ])
  const codec = Schema.fromJsonString(Schema.toCodecJson(Easing.Easing))
  const decoded = Schema.decodeSync(codec)(Schema.encodeSync(codec)(curve))
  expect(decoded).toEqual(curve)
  expect(progress(6.25, { from: 0, to: 100 }, { easing: decoded })).toBeCloseTo(0.75, 10)
  expect([0, 49, 50, 100].map((value) => progress(value, { from: 0, to: 100 }, { easing: decoded }))).toEqual([
    0,
    expect.closeTo(1.49, 2),
    -0.5,
    1,
  ])
  expect(Easing.evaluate(Easing.cubicBezier({ x1: 0.2, y1: 2, x2: 0.8, y2: 2 }), 0.5)).toBeGreaterThan(1)
})

it("jumps at the end of each step and keeps the holds through JSON", () => {
  const codec = Schema.fromJsonString(Schema.toCodecJson(Easing.Easing))
  const encoded = Schema.encodeSync(codec)(Easing.steps(3))
  expect(JSON.parse(encoded)).toEqual({ _tag: "Steps", count: 3 })
  const curve = Schema.decodeSync(codec)(encoded)
  expect(
    [0, 9.99, 10, 12, 19.99, 20, 24, 29.99, 30].map((value) => progress(value, { from: 0, to: 30 }, { easing: curve })),
  ).toEqual([0, 0, 1 / 3, 1 / 3, 1 / 3, 2 / 3, 2 / 3, 2 / 3, 1])
  const jump = Easing.steps(1)
  expect([0, 0.5, 1].map((at) => Easing.evaluate(jump, at))).toEqual([0, 0, 1])
  expect(Easing.evaluate(Easing.steps(22), 15 / 22)).toBe(15 / 22)
  expect(Easing.evaluate(Easing.steps(6), 0.8333333333333333)).toBe(4 / 6)
  const many = Easing.steps(Number.MAX_SAFE_INTEGER)
  expect(Schema.decodeSync(codec)(Schema.encodeSync(codec)(many))).toEqual(many)
  for (const invalid of [0, 2.5, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => Easing.steps(invalid)).toThrow(Schema.SchemaError)
  }
})

it("samples formulas with fixed endpoints and rejects invalid curves at construction or decoding", () => {
  const sampled = Easing.sample((t) => t ** 2, { segments: 4 })
  expect([0, 0.25, 0.375, 1].map((at) => Easing.evaluate(sampled, at))).toEqual([0, 0.0625, 0.15625, 1])
  expect(() => Easing.sample(() => Number.NaN)).toThrow()
  expect(() => Easing.sample((t) => t, { segments: 0 })).toThrow()
  expect(() => Easing.sample((t) => t, { segments: 2 ** 32 + 1 })).toThrow(Schema.SchemaError)
  expect(() => Easing.cubicBezier({ x1: -0.1, y1: 0, x2: 1, y2: 1 })).toThrow()
  expect(() =>
    Easing.piecewise([
      [0, 0],
      [0.8, 0.5],
      [0.2, 0.5],
      [1, 1],
    ]),
  ).toThrow(/can't come after/)
  expect(
    Schema.is(Easing.Easing)({
      _tag: "Piecewise",
      points: [
        [0, 0],
        [1, 0],
      ],
    }),
  ).toBe(false)
})

it("jumps at its end when a progress has no length, as a window with no length does", () => {
  expect([9, 10, 11].map((frame) => progress(frame, { from: 10, to: 10 }))).toEqual([0, 1, 1])
  // Ending before it starts, at 7.
  expect([6, 7].map((frame) => progress(frame, { from: 10, to: 7 }))).toEqual([0, 1])
  expect(progress(10, { from: 10, to: 10 }, { easing: Easing.backOut })).toBe(1)
  expect(progress(5, { from: 10, to: Number.NaN })).toBeNaN()
})

it.effect("measures text from the declared fonts' own tables", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const { fonts } = yield* Assets.fonts(declared)
    expect(Metrics.width(fonts, "iiii", 10)).toBeLessThan(Metrics.width(fonts, "MMMM", 10))
    // JetBrains Mono sets every glyph, arrows included, on a 0.6 em advance.
    expect(Metrics.width(fonts, "iM→", 10, Mono.name)).toBeCloseTo(18)
    expect(fonts.families.Inter?.ascent).toBeGreaterThan(0.8)
    expect(fonts.families.Inter?.descent).toBeGreaterThan(0.15)

    const garbage = path.join(yield* fs.makeTempDirectoryScoped(), "garbage.ttf")
    yield* fs.writeFile(garbage, new Uint8Array(16))
    const error = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("Garbage", garbage)] }))
    expect(error.message).toContain("is not a font corte can read")
  }).pipe(Effect.provide(services)),
)

it.effect("draws exact frames of a shot in a strip, counted from the shot's start", () =>
  Effect.gen(function* () {
    const video = { width: 32, height: 16, fps: 10 }
    const Blank = Video.view({ name: "Blank", view: (h) => h.group() })
    const made = yield* prepare(
      Film.make({
        video,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            const { fonts } = yield* Assets.Assets
            expect(fonts.defaultFamily).toBe("Inter")
            yield* Film.shot(Blank, { key: "a", length: "0.3 seconds" })
            yield* Film.shot(Blank, { key: "b", length: "0.3 seconds" })
          }),
      }),
    )
    // The frames the strip asks the film for.
    const seen: Array<number> = []
    const prepared: typeof made = {
      ...made,
      sceneAt: (frame) => Effect.suspend(() => (seen.push(frame), made.sceneAt(frame))),
    }

    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const output = path.join(yield* fs.makeTempDirectoryScoped(), "sheet.png")
    const shot = prepared.shots[1]?.key
    yield* Strip.write(prepared, { output, shot, frames: [FrameIndex.make(0), FrameIndex.make(2)] })
    expect(seen).toEqual([3, 5])
    expect(yield* fs.exists(output)).toBe(true)
    const outside = yield* Effect.flip(Strip.write(prepared, { output, shot, frames: [FrameIndex.make(3)] }))
    expect(outside._tag).toBe("FrameError")
    expect(outside.message).toContain("outside")
    // A film with no font has frames without labels.
    const fontless = yield* prepare(Film.make({ video, timeline: () => Film.shot(Blank, { length: "0.1 seconds" }) }))
    yield* Strip.write(fontless, { output, frames: [FrameIndex.make(0)] })
  }).pipe(withCache, Effect.scoped, Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))),
)

it("lays a contact sheet's pictures out where they show, a crop a pixel thin included", () => {
  const picture = (width: number, height: number) => ({ png: new Uint8Array(), width, height, label: "x" })
  // Each tile's image, where it's drawn and how large.
  const shownOf = (pictures: ReadonlyArray<ReturnType<typeof picture>>) => {
    const { frame } = Strip.sheetOf(pictures, true)
    return {
      sheet: [frame.width, frame.height],
      images: frame.root.children.map((tile) => {
        const image = tile._tag === "Group" ? tile.children[1] : undefined
        const at = image?._tag === "Image" && image.at !== undefined && "x" in image.at ? image.at : undefined
        return image?._tag === "Image" ? [at?.x, at?.y, image.width, image.height] : undefined
      }),
    }
  }
  // A film's frames: a 480 by 270 tile each, the picture filling it.
  expect(shownOf([picture(1920, 1080), picture(1920, 1080)])).toEqual({
    sheet: [2 * (480 + 8) + 8, 270 + 32 + 16],
    images: [
      [8, 8, 480, 270],
      [496, 8, 480, 270],
    ],
  })
  // A region a pixel wide down a 1080-high frame: a tile wide enough for its label, the pixel in it.
  expect(shownOf([picture(1, 1080)])).toEqual({ sheet: [160 + 16, 480 + 32 + 16], images: [[87, 8, 1, 480]] })
  // And a pixel high across one.
  expect(shownOf([picture(1920, 1)])).toEqual({ sheet: [480 + 16, 160 + 32 + 16], images: [[8, 87, 480, 1]] })
  // A crop that follows a view changes shape: fitted in the first one's tile, not stretched.
  expect(shownOf([picture(200, 100), picture(100, 100)]).images).toEqual([
    [8, 8, 480, 240],
    [616, 8, 240, 240],
  ])
})

it.effect("sizes a group around its label, pinned by its anchor", () =>
  Effect.gen(function* () {
    const boxed = (x: "start" | "center") =>
      Scene.Group({
        at: { x: 100, y: 60 },
        anchor: { x, y: "baseline" },
        layout: { direction: "overlap", padding: { x: 12, y: 6 } },
        fill: "#FFFFFF",
        radius: 6,
        children: [
          {
            _tag: "Text",
            fontSize: 24,
            fill: "#000000",
            text: "HELLO",
            runs: [{ text: "HEL" }, { text: "LO", family: mono.family }],
          },
        ],
      })
    const { inkColumns } = yield* raster(boxed("center"))
    const columns = inkColumns()
    const left = columns[0] ?? 0
    const right = columns.at(-1) ?? 0
    // Centered on x = 100, wider than the text by its padding on both sides.
    expect(Math.abs(100 - left - (right - 100))).toBeLessThanOrEqual(2)
    // "HEL" in Inter (1.916 em) and "LO" in JetBrains Mono (1.2 em) at 24 px, plus 12 px a side.
    const expected = (1.916 + 1.2) * 24 + 24
    expect(Math.abs(right - left + 1 - expected)).toBeLessThan(3)
    // Pinned by its start, the box begins at the point, its label 12 px in.
    const started = (yield* raster(boxed("start"))).inkColumns()
    expect(started[0]).toBe(100)
  }).pipe(Effect.provide(services)),
)

it.effect("sizes runs on one baseline and makes room for badges", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const laidText = (node: Scene.Text) => {
      const laid = Layout.lay(
        Scene.Frame({ width: viewport.width, height: viewport.height, root: Scene.Group({ children: [node] }) }),
        loaded.fonts,
        new Map(),
      )
      const text = laid.frame.root.children[0]
      if (text?._tag !== "Text") throw new Error("Expected laid Text")
      return layoutText(text, loaded.fonts)
    }
    // A smaller run flows on the line's baseline without badge positioning.
    const sizedNode: Scene.Text = {
      _tag: "Text",
      at: { x: 10, y: 60 },
      anchor: { y: "baseline" },
      fontSize: 40,
      fill: "#FFFFFF",
      opacity: 1,
      text: "12 / 99",
      runs: [{ text: "12" }, { text: " / 99", fontSize: 16 }],
    }
    const sizedLayout = laidText(sizedNode)
    expect(sizedLayout.lines[0]?.badges).toBe(false)
    expect(sizedLayout.lines[0]?.pieces.map(({ text, size }) => [text, size])).toEqual([
      ["12", 40],
      [" / 99", 16],
    ])
    expect((yield* raster(sizedNode)).inkColumns().length).toBeGreaterThan(0)

    // A badge gets room for its padding: the text after it starts past the badge's right edge.
    const badge = { fill: "#FF0000", padding: { x: 10, y: 4 }, radius: 0 } as const
    const badgedNode: Scene.Text = {
      _tag: "Text",
      at: { x: 20, y: 60 },
      anchor: { y: "baseline" },
      fontSize: 24,
      fill: "#00FF00",
      opacity: 1,
      family: mono.family,
      text: "TAG ok",
      runs: [{ text: "TAG", box: badge, fill: "#FFFFFF" }, { text: " ok" }],
    }
    const badgedLayout = laidText(badgedNode)
    const { at } = yield* raster(badgedNode)
    const tagWidth = 3 * 0.6 * 24
    const badgeEnd = 20 + tagWidth + 20
    expect(badgedLayout.lines[0]?.pieces[0]?.x).toBe(30)
    expect(badgedLayout.lines[0]?.pieces[1]?.x).toBeCloseTo(badgeEnd)
    expect(at(21, 50)).toEqual([255, 0, 0])
    expect(at(Math.floor(badgeEnd) - 1, 50)).toEqual([255, 0, 0])
    expect(at(Math.ceil(badgeEnd) + 1, 50)).not.toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)
