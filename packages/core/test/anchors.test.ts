import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Scene, Video, VideoUI } from "corte-video"
import * as Layout from "../src/render/layout.ts"
import * as Svg from "../src/render/svg.ts"
import * as Metrics from "../src/text/metrics.ts"
import { services, skia } from "../../../tests/support.ts"

const viewport = { width: 240, height: 180 }
const center = (id: string) => Video.anchor(id, { x: "center", y: "center" })
const frame = (...children: ReadonlyArray<Scene.Node>) => Scene.Frame({ ...viewport, root: Scene.Group({ children }) })

it.effect("joins a wrapped label to the same local edge of a rotated card", () =>
  Effect.gen(function* () {
    const { loaded, look } = yield* skia()
    const Diagram = Video.view({
      name: "Diagram",
      props: Schema.Struct({ title: Schema.String, rotation: Schema.Finite }),
      view: (h) => {
        const label = h.id("label")
        const card = h.id("card")
        return h.group.style({ fill: "#000000" }).children(
          h.label
            .id(label)
            .geometry({ at: { x: 20, y: 35 }, maxWidth: 60 })
            .style({ fontSize: 16 })
            .children(h.props.title),
          h.group
            .geometry({ at: { x: 140, y: 70 }, width: 40, height: 30 })
            .style({ transform: { rotation: h.props.rotation, origin: "start" } })
            .children(h.rect.id(card).style({ fill: "#0055FF" })),
          h.line
            .between({
              from: Video.anchor(label, { x: "end", y: "center" }),
              to: Video.anchor(card, { x: "end", y: "center" }),
            })
            .style({ stroke: { color: "#FF0000", width: 3 } }),
        )
      },
    })
    const before = yield* VideoUI.prerender(Diagram, { title: "In", rotation: 0 }, viewport)
    const after = yield* VideoUI.prerender(Diagram, { title: "Input from source", rotation: 90 }, viewport)
    const line = (scene: Scene.Frame) =>
      Svg.layout(scene, loaded.fonts, new Map()).find(({ kind }) => kind === "Line")?.line
    const first = line(before.scene)
    const last = line(after.scene)
    expect(first?.to).toEqual({ x: 180, y: 85 })
    expect(last?.to.x).toBeCloseTo(125)
    expect(last?.to.y).toBeCloseTo(110)
    expect(last?.from.y ?? 0).toBeGreaterThan(first?.from.y ?? 0)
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
    const line = Scene.Line({ from: center("first"), to: Video.anchor("callout", { x: "75%", y: "end" }) })
    const scene = frame(
      Scene.Group({ layout: { direction: "row", gap: 10 }, children: [first, line, callout, second] }),
    )
    const laid = Layout.lay(scene, loaded.fonts, new Map())
    expect(laid.errors).toEqual([])
    expect(laid.findings).toEqual([])
    expect(laid.boxes.get(second)).toEqual({ x: 30, y: 0, width: 20, height: 20 })
    expect(laid.boxes.get(callout)).toEqual({ x: -5, y: 6, width: 90, height: 8 })
    expect(Svg.layout(scene, loaded.fonts, new Map()).find(({ kind }) => kind === "Line")?.line).toEqual({
      from: { x: 10, y: 10 },
      to: { x: 62.5, y: 14 },
    })
  }).pipe(Effect.provide(services)),
)

it.effect("reports missing targets, duplicate IDs and attachment cycles through typed layout errors", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    const target = () => Scene.Rect({ id: "same", width: 12, height: 12 })
    const missing = Scene.Line({ from: center("gone"), to: center("same") })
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
        const start = h.id("start")
        return h.group.children(
          h.rect.id(start).geometry({ width: 20, height: 20 }),
          h.line.between({ from: center(start), to: Video.anchor(start, { x: "end", y: "end" }) }),
        )
      },
    })
    const { scene } = yield* VideoUI.prerender(Connector, {}, viewport)
    const combined = frame(scene.root, Scene.Group({ translate: { x: 60, y: 0 }, children: [scene.root] }))
    expect(Layout.lay(combined, loaded.fonts, new Map()).errors).toEqual([])
    expect(
      Svg.layout(combined, loaded.fonts, new Map()).flatMap(({ line }) => (line === undefined ? [] : [line])),
    ).toEqual([
      { from: { x: 10, y: 10 }, to: { x: 20, y: 20 } },
      { from: { x: 70, y: 10 }, to: { x: 80, y: 20 } },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("can still attach to a scoped group's own box and inspects each placement of a shared node", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const target = (x: number) => Scene.Rect({ id: "target", at: { x, y: 0 }, width: 20, height: 20 })
    const attachment = Scene.Group({
      id: "picture",
      anchorScope: true,
      at: center("target"),
      width: 40,
      height: 20,
      children: [Scene.Line({ from: center("picture"), to: Video.anchor("picture", { x: "end", y: "end" }) })],
    })
    const section = (x: number, inside: number) =>
      Scene.Group({
        anchorScope: true,
        at: { x, y: 0 },
        children: [target(inside), attachment, Scene.Line({ from: center("target"), to: center("picture") })],
      })
    const scene = frame(section(0, 20), section(100, 60))
    expect(Layout.lay(scene, loaded.fonts, new Map()).errors).toEqual([])
    const inspected = Svg.layout(scene, loaded.fonts, new Map())
    expect(inspected.filter(({ id }) => id === "picture").map(({ place }) => place?.left)).toEqual([30, 170])
    expect(inspected.flatMap(({ line }) => (line === undefined ? [] : [line.from.x]))).toEqual([50, 30, 190, 170])
  }).pipe(Effect.provide(services)),
)

it.effect("can animate a group with a line to zero scale while its target stays outside", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    const target = Scene.Rect({ id: "outside", at: { x: 80, y: 0 }, width: 20, height: 20 })
    const connector = Scene.Group({
      transform: { scale: 0 },
      children: [Scene.Line({ from: center("outside"), to: Video.anchor("outside", { x: "end", y: "center" }) })],
    })
    const scene = frame(target, connector)
    expect(Layout.lay(scene, loaded.fonts, new Map()).errors).toEqual([])
    expect(Svg.layout(scene, loaded.fonts, new Map()).some(({ line }) => line !== undefined)).toBe(false)
    yield* canvas.rgba(scene)
  }).pipe(Effect.provide(services)),
)

it("resolves a long chain of sibling attachments without recursing through the chain", () => {
  const count = 10_000
  const nodes = Array.from({ length: count }, (_, index) => {
    const size = { id: String(index), width: 1, height: 1 }
    return index === count - 1
      ? Scene.Rect({ ...size, at: { x: 4, y: 2 } })
      : Scene.Rect({ ...size, at: Video.anchor(String(index + 1), { x: "start", y: "start" }) })
  })
  const [first] = nodes
  const laid = Layout.lay(frame(...nodes), Metrics.empty(), new Map())
  expect(laid.errors).toEqual([])
  expect(first === undefined ? undefined : laid.boxes.get(first)).toEqual({ x: 4, y: 2, width: 1, height: 1 })
})
