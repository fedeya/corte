import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Film, Path, Scene, Transition, Video, VideoUI } from "corte-video"
import * as SvgPath from "../src/internal/path-data.ts"
import { pointThrough } from "../src/render/affine.ts"
import * as Layout from "../src/render/layout.ts"
import * as Inspect from "../src/render/inspect.ts"
import * as Metrics from "../src/text/metrics.ts"
import { services, skia } from "../../../tests/support.ts"

const viewport = { width: 240, height: 180 }
const center = (id: string) => Video.ref(id).point({ x: "center", y: "center" })
const line = (from: Scene.AnchorRef, to: Scene.AnchorRef) =>
  Scene.LinkedPath({
    commands: [
      ["M", from],
      ["L", to],
    ],
  })
const frame = (...children: ReadonlyArray<Scene.Node>) => Scene.Frame({ ...viewport, root: Scene.Group({ children }) })
const endpoints = (path: Inspect.InspectedNode["path"]) => {
  if (path === undefined) return []
  return (
    SvgPath.read(path.d)?.segments.flatMap((segment) => {
      if (segment[0] === "Z") return []
      const [x, y] = segment.slice(-2)
      return typeof x === "number" && typeof y === "number" ? [pointThrough({ x, y }, path.transform)] : []
    }) ?? []
  )
}

it.effect("joins a wrapped label to the same local edge of a rotated card", () =>
  Effect.gen(function* () {
    const { loaded, look } = yield* skia()
    const Diagram = Video.view({
      name: "Diagram",
      props: Schema.Struct({ title: Schema.String, rotation: Schema.Finite }),
      view: (h) => {
        const label = Video.ref(h.id("label"))
        const card = Video.ref(h.id("card"))
        return h.group.style({ fill: "#000000" }).children(
          h.label
            .id(label.id)
            .geometry({ at: { x: 20, y: 35 }, maxWidth: 60 })
            .style({ fontSize: 16 })
            .children(h.props.title),
          h.group
            .geometry({ at: { x: 140, y: 70 }, width: 40, height: 30 })
            .style({ transform: { rotation: h.props.rotation, origin: "start" } })
            .children(h.rect.id(card.id).style({ fill: "#0055FF" })),
          h.path
            .style({ stroke: { paint: "#FF0000", width: 3 } })
            .moveTo(label.point({ x: "end", y: "center" }))
            .cubicTo({
              control1: { x: 80, y: 55 },
              control2: { x: 90, y: 75 },
              to: card.point({ x: "end", y: "center" }),
            }),
        )
      },
    })
    const before = yield* VideoUI.prerender(Diagram, { title: "In", rotation: 0 }, viewport)
    const after = yield* VideoUI.prerender(Diagram, { title: "Input from source", rotation: 90 }, viewport)
    const inspect = (scene: Scene.Frame) =>
      Inspect.layout(scene, loaded.fonts, new Map()).find(({ kind }) => kind === "LinkedPath")?.path
    expect(inspect(after.scene)?.d).toContain(" C 80 55 90 75 ")
    const [firstFrom, firstTo] = endpoints(inspect(before.scene))
    const [lastFrom, lastTo] = endpoints(inspect(after.scene))
    expect(firstTo).toEqual({ x: 180, y: 85 })
    expect(lastTo?.x).toBeCloseTo(125)
    expect(lastTo?.y).toBeCloseTo(110)
    expect(lastFrom?.y ?? 0).toBeGreaterThan(firstFrom?.y ?? 0)
    const { at } = yield* look(after.scene)
    expect(at(124, 109)).toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("places an anchored callout and a line outside row spacing, with forward and chained references", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const first = Scene.Rect({ id: "first", width: 20, height: 20 })
    const second = Scene.Rect({ id: "second", width: 20, height: 20 })
    const callout = Scene.Rect({ id: "callout", at: center("second"), anchor: "center", width: 90, height: 8 })
    const cable = line(center("first"), Video.ref("callout").point({ x: "75%", y: "end" }))
    const scene = frame(
      Scene.Group({ layout: { direction: "row", gap: 10 }, children: [first, cable, callout, second] }),
    )
    const laid = Layout.lay(scene, loaded.fonts, new Map())
    expect(laid.errors).toEqual([])
    expect(laid.findings).toEqual([])
    expect(laid.boxes.get(second)).toEqual({ x: 30, y: 0, width: 20, height: 20 })
    expect(laid.boxes.get(callout)).toEqual({ x: -5, y: 6, width: 90, height: 8 })
    expect(
      endpoints(Inspect.layout(scene, loaded.fonts, new Map()).find(({ kind }) => kind === "LinkedPath")?.path),
    ).toEqual([
      { x: 10, y: 10 },
      { x: 62.5, y: 14 },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("reports missing targets, duplicate IDs and attachment cycles through typed layout errors", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    const target = () => Scene.Rect({ id: "same", width: 12, height: 12 })
    const missing = line(center("gone"), center("same"))
    const cycle = Scene.Group({
      at: center("its child"),
      children: [Scene.Rect({ id: "its child", width: 12, height: 12 })],
    })
    const scene = frame(missing, target(), target(), cycle)
    const { errors } = Layout.lay(scene, loaded.fonts, new Map())
    expect(errors).toHaveLength(3)
    expect(errors.map(({ problem, node }) => [problem, node])).toEqual(
      expect.arrayContaining([
        ["MissingAnchor", "r.0"],
        ["DuplicateAnchor", "r.0"],
        ["AnchorCycle", "r.3"],
      ]),
    )
    const failure = yield* Effect.flip(canvas.rgba(frame(missing, target(), target())))
    expect(failure).toMatchObject({ _tag: "FrameLayoutError", problem: "MissingAnchor" })
  }).pipe(Effect.provide(services)),
)

it.effect("can place the same rendered view twice and keeps each line in its picture", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const Connector = Video.view({
      name: "Connector",
      view: (h) => {
        const start = Video.ref(h.id("start"))
        return h.group.children(
          h.rect.id(start.id).geometry({ width: 20, height: 20 }),
          h.path.commands([Path.moveTo(center(start.id)), Path.lineTo(start.point({ x: "end", y: "end" }))]),
        )
      },
    })
    const { scene } = yield* VideoUI.prerender(Connector, {}, viewport)
    const combined = frame(scene.root, Scene.Group({ translate: { x: 60, y: 0 }, children: [scene.root] }))
    expect(Layout.lay(combined, loaded.fonts, new Map()).errors).toEqual([])
    expect(
      Inspect.layout(combined, loaded.fonts, new Map()).flatMap(({ path }) =>
        path === undefined ? [] : [endpoints(path)],
      ),
    ).toEqual([
      [
        { x: 10, y: 10 },
        { x: 20, y: 20 },
      ],
      [
        { x: 70, y: 10 },
        { x: 80, y: 20 },
      ],
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("can still attach to a scoped group's own box and inspects each placement of a shared node", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const target = (x: number) => Scene.Rect({ id: "target", at: { x, y: 0 }, width: 20, height: 20 })
    const attachment = Scene.Group({
      id: "picture",
      anchorScope: "isolated",
      at: center("target"),
      width: 40,
      height: 20,
      children: [line(center("picture"), Video.ref("picture").point({ x: "end", y: "end" }))],
    })
    const section = (x: number, inside: number) =>
      Scene.Group({
        anchorScope: "isolated",
        at: { x, y: 0 },
        children: [target(inside), attachment, line(center("target"), center("picture"))],
      })
    const scene = frame(section(0, 20), section(100, 60))
    expect(Layout.lay(scene, loaded.fonts, new Map()).errors).toEqual([])
    const inspected = Inspect.layout(scene, loaded.fonts, new Map())
    expect(inspected.filter(({ id }) => id === "picture").map(({ place }) => place?.left)).toEqual([30, 170])
    expect(inspected.flatMap(({ path }) => (path === undefined ? [] : [endpoints(path)[0]?.x]))).toEqual([
      50, 30, 190, 170,
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("can animate a group with a line to zero scale while its target stays outside", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    const target = Scene.Rect({ id: "outside", at: { x: 80, y: 0 }, width: 20, height: 20 })
    const connector = Scene.Group({
      transform: { scale: 0 },
      children: [line(center("outside"), Video.ref("outside").point({ x: "end", y: "center" }))],
    })
    const scene = frame(target, connector)
    expect(Layout.lay(scene, loaded.fonts, new Map()).errors).toEqual([])
    expect(Inspect.layout(scene, loaded.fonts, new Map()).some(({ path }) => path !== undefined)).toBe(false)
    yield* canvas.rgba(scene)
  }).pipe(Effect.provide(services)),
)

it("resolves a long chain of sibling attachments without recursing through the chain", () => {
  const count = 10_000
  const nodes = Array.from({ length: count }, (_, index) => {
    const size = { id: String(index), width: 1, height: 1 }
    return index === count - 1
      ? Scene.Rect({ ...size, at: { x: 4, y: 2 } })
      : Scene.Rect({ ...size, at: Video.ref(String(index + 1)).point({ x: "start", y: "start" }) })
  })
  const [first] = nodes
  const laid = Layout.lay(frame(...nodes), Metrics.empty(), new Map())
  expect(laid.errors).toEqual([])
  expect(first === undefined ? undefined : laid.boxes.get(first)).toEqual({ x: 4, y: 2, width: 1, height: 1 })
})

it.effect("draws a padded outline around the turned box and keeps its resolved geometry after JSON round-trip", () =>
  Effect.gen(function* () {
    const { loaded, look } = yield* skia()
    const Highlight = Video.view({
      name: "Highlight",
      view: (h) => {
        const card = Video.ref(h.id("card"))
        const [topLeft, topRight, bottomRight, bottomLeft] = card.box({ padding: 8 }).corners
        return h.group.style({ fill: "#000000" }).children(
          h.rect
            .id(card.id)
            .geometry({ at: { x: 80, y: 20 }, width: 60, height: 40 })
            .style({ fill: "#0000FF", transform: { rotation: 90, origin: "start" } }),
          h.path
            .moveTo(topLeft)
            .lineTo(topRight)
            .lineTo(bottomRight)
            .lineTo(bottomLeft)
            .closePath()
            .style({ stroke: { paint: "#00FF00", width: 2 }, translate: { x: 3, y: 4 } }),
        )
      },
    })
    const { scene } = yield* VideoUI.prerender(Highlight, {}, viewport)
    const wire = Schema.fromJsonString(Scene.Frame)
    const encoded = yield* Schema.encodeEffect(wire)(scene)
    const revived = yield* Schema.decodeEffect(wire)(encoded)
    const inspected = Inspect.layout(revived, loaded.fonts, new Map())
    const rounded = (points: ReadonlyArray<{ x: number; y: number }>) =>
      points.map(({ x, y }) => [Math.round(x), Math.round(y)])
    const target = inspected.find(({ id }) => id !== undefined)?.geometry
    expect(rounded(target?.corners ?? [])).toEqual([
      [80, 20],
      [80, 80],
      [40, 80],
      [40, 20],
    ])
    expect(target?.bounds).toMatchObject({ left: 40, top: 20, right: 80, bottom: 80 })
    const outline = inspected.find(({ kind }) => kind === "LinkedPath")?.path
    expect(rounded(endpoints(outline))).toEqual([
      [91, 16],
      [91, 92],
      [35, 92],
      [35, 16],
    ])
    const { at } = yield* look(revived)
    expect(at(91, 42)).toEqual([0, 255, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("composes generated path commands with fluent segments and keeps each branch of a shared path", () =>
  Effect.gen(function* () {
    const stop = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
    const Routes = Video.view({
      name: "Routes",
      props: Schema.Struct({ waypoints: Schema.Array(stop) }),
      view: (h) => {
        const route = h.path.style({ stroke: { paint: "#FFAA00", width: 2 } }).moveTo({ x: 10, y: 30 })
        const legs = h.props.waypoints.map(Path.lineTo)
        return h.group.children(
          route.append(legs).quadraticTo({ control: { x: 80, y: 10 }, to: { x: 95, y: 30 } }),
          route
            .append([])
            .prop("pathCommands", "untyped element property")
            .lineTo({ x: 20, y: 55 })
            .moveTo({ x: 130, y: 90 })
            .ellipticalArcTo({
              to: { x: 160, y: 90 },
              radiusX: 15,
              radiusY: 10,
              size: "large",
              direction: "clockwise",
            }),
          h.path
            .commands([Path.moveTo({ x: 20, y: 90 }), ...legs, Path.closePath()])
            .style({ stroke: { paint: "#0066FF", width: 2 } }),
        )
      },
    })
    const { scene } = yield* VideoUI.prerender(
      Routes,
      {
        waypoints: [
          { x: 45, y: 50 },
          { x: 65, y: 45 },
        ],
      },
      viewport,
    )
    expect(
      Inspect.layout(scene, Metrics.empty(), new Map()).flatMap(({ path }) => (path === undefined ? [] : [path.d])),
    ).toEqual([
      "M 10 30 L 45 50 L 65 45 Q 80 10 95 30",
      "M 10 30 L 20 55 M 130 90 A 15 10 0 1 1 160 90",
      "M 20 90 L 45 50 L 65 45 Z",
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("draws and measures the same generated commands in the parent group's coordinates", () =>
  Effect.gen(function* () {
    const points = [
      { x: 30, y: 10 },
      { x: 50, y: 20 },
    ]
    const steps = [
      Path.moveTo({ x: 10, y: 10 }),
      ...points.map(Path.lineTo),
      Path.quadraticTo({ control: { x: 60, y: 0 }, to: { x: 70, y: 30 } }),
      Path.cubicTo({ control1: { x: 85, y: 5 }, control2: { x: 100, y: 10 }, to: { x: 110, y: 30 } }),
      Path.ellipticalArcTo({
        radiusX: 30,
        radiusY: 20,
        rotationDegrees: 45,
        size: "large",
        direction: "counterclockwise",
        to: { x: 140, y: 60 },
      }),
      Path.closePath(),
    ] as const
    const route = Result.getOrThrow(Path.fromCommands(steps))
    expect(Path.commands(route)).toEqual(steps)
    expect(Path.sample(route, 10 / Path.length(route)).position).toEqual({ x: 20, y: 10 })
    const Drawing = Video.view({
      name: "Drawing",
      props: Schema.Struct({}),
      view: (h) => h.group.children(h.path.commands(steps).style({ stroke: { paint: "blue", width: 2 } })),
    })
    const { scene } = yield* VideoUI.prerender(Drawing, {}, viewport)
    const paths = Inspect.layout(scene, Metrics.empty(), new Map()).flatMap(({ path }) =>
      path === undefined ? [] : [path.d],
    )
    expect(paths).toEqual([Path.toSvg(route)])
    expect(paths).toEqual(["M 10 10 L 30 10 L 50 20 Q 60 0 70 30 C 85 5 100 10 110 30 A 30 20 45 1 0 140 60 Z"])
  }).pipe(Effect.provide(services)),
)

it("allows layout references in a curve but requires coordinates for measurement", () => {
  const point = { x: 10, y: 20 }
  const target = center("card")
  const steps = [
    Path.moveTo({ x: 0, y: 0 }),
    Path.quadraticTo({ control: target, to: point }),
    Path.cubicTo({ control1: point, control2: target, to: point }),
    Path.lineTo(target),
  ] as const
  expect(Schema.decodeSync(Path.LinkedCommands)(steps)).toEqual(steps)
  // @ts-expect-error A quadratic control point can only be resolved after layout.
  expect(Result.isFailure(Path.fromCommands([steps[0], steps[1]]))).toBe(true)
  // @ts-expect-error A cubic control point can only be resolved after layout.
  expect(Result.isFailure(Path.fromCommands([steps[0], steps[2]]))).toBe(true)
  // @ts-expect-error The endpoint still depends on layout.
  expect(Result.isFailure(Path.fromCommands([steps[0], steps[3]]))).toBe(true)
})

it.effect("checks the same arc radii before drawing and measuring", () =>
  Effect.gen(function* () {
    const arc = (radiusX: number) =>
      [
        Path.moveTo({ x: 0, y: 0 }),
        Path.ellipticalArcTo({ to: { x: 30, y: 40 }, radiusX, radiusY: 20, size: "small", direction: "clockwise" }),
      ] as const
    const Drawing = Video.view({
      name: "Drawing",
      props: Schema.Struct({ radius: Schema.Finite }),
      view: (h) => h.group.children(h.path.commands(arc(h.props.radius))),
    })
    expect(Result.isFailure(Path.fromCommands(arc(-5)))).toBe(true)
    const error = yield* Effect.flip(VideoUI.prerender(Drawing, { radius: -5 }, viewport))
    expect(error.message).toContain("commands")
    expect(Path.length(Result.getOrThrow(Path.fromCommands(arc(0))))).toBe(50)
    yield* VideoUI.prerender(Drawing, { radius: 0 }, viewport)
  }).pipe(Effect.provide(services)),
)

it("uses the same schema for reusable command fragments and complete paths", () => {
  const start = Path.moveTo({ x: 10, y: 20 })
  const target = center("card")
  const arc = Path.ellipticalArcTo({ to: target, radiusX: 0, radiusY: 20, size: "small", direction: "clockwise" })
  const decodeFragment = Schema.decodeUnknownSync(Schema.Array(Path.LinkedCommand))
  const fragment = decodeFragment([Path.lineTo(target), arc])
  expect(fragment).toEqual([
    ["L", target],
    ["A", 0, 20, 0, 0, 1, target],
  ])
  const decodePath = Schema.decodeUnknownSync(Path.LinkedCommands)
  expect(decodePath([start, ...fragment])).toEqual([start, ...fragment])
  expect(() => decodePath(fragment)).toThrow()
})

it.effect(
  "keeps a shot overlay with its own target when the same view and ID appear on both sides of a transition",
  () =>
    Effect.gen(function* () {
      const { look, loaded } = yield* skia()
      const Screen = Video.view({
        name: "Screen",
        props: Schema.Struct({ x: Schema.Finite }),
        view: (h) => h.group(h.rect.id("button").geometry({ at: { x: h.props.x, y: 40 }, width: 40, height: 20 })),
      })
      const Marker = Video.view({
        name: "Marker",
        view: (h) =>
          h.ellipse
            .id(h.id("marker"))
            .geometry({ at: center("button"), anchor: "center", width: 10, height: 10 })
            .style({ fill: "#FFA044" }),
      })
      const held = (x: number) =>
        Effect.gen(function* () {
          yield* Film.overlay(Marker)
          yield* Effect.sleep("1 second")
          return { x }
        })
      const prepared = yield* Film.prepare(
        Film.make({
          video: { ...viewport, fps: 30 },
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Screen, held(30), { key: "before" })
              yield* Film.shot(Screen, held(130), { key: "after", transition: Transition.fade("0.4 seconds") })
            }),
        }),
      )
      for (const [index, expected] of [
        [0, [45]],
        [30, [45, 145]],
        [45, [145]],
      ] as const) {
        const scene = yield* prepared.sceneAt(Film.FrameIndex.make(index))
        const inspected = Inspect.layout(scene, loaded.fonts, new Map())
        expect(inspected.filter(({ id }) => id?.endsWith("-marker")).map(({ place }) => place?.left)).toEqual(expected)
        yield* look(scene)
      }
    }).pipe(Effect.provide(services)),
)
