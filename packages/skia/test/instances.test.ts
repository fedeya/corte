import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Animation, Path, Points, Scene, Video, VideoUI } from "corte-video"
import * as Inspect from "../../core/src/layout/inspect.ts"
import { services, skia } from "../../../tests/support.ts"

const size = { width: 100, height: 60 }
const box = (name: string, fill: string) => ({ name, children: [Scene.Rect({ width: 10, height: 6, fill })] })
const frame = (batch: Scene.Instances) =>
  Scene.Frame({ ...size, root: Scene.Group({ children: [Scene.Rect({ fill: "#000000" }), batch] }) })

it.effect("draws an ordered batch with separate variant, tint, rotation and opacity per copy", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia()
    const scene = frame(
      Scene.Instances({
        inputs: [box("white", "#ffffff"), box("blue", "#0000ff")],
        placements: [
          { variant: "white", x: 15, y: 15, rotation: 90, scale: 2, tint: "red" },
          { variant: "white", x: 40, y: 15, tint: "red" },
          { variant: "blue", x: 40, y: 15, opacity: 0.5 },
          { variant: "blue", x: 70, y: 15 },
          { variant: "white", x: 70, y: 15, tint: "lime" },
          { variant: "white", x: 88, y: 15, scale: 0 },
        ],
      }),
    )
    const { at } = yield* look(scene)
    expect(at(15, 23)).toEqual([255, 0, 0])
    expect(at(23, 15)).toEqual([0, 0, 0])
    expect(at(40, 15)).toEqual([127, 0, 128])
    expect(at(70, 15)).toEqual([0, 255, 0])
    expect(at(88, 15)).toEqual([0, 0, 0])
    expect(Inspect.layout(scene, loaded.fonts, new Map()).find((n) => n.kind === "Instances")).toMatchObject({
      copies: 6,
      box: { left: 9, top: 5, right: 75, bottom: 25 },
    })
  }).pipe(Effect.provide(services)),
)

it.effect("multiplies tint alpha by copy opacity when the template uses a pattern", () =>
  Effect.gen(function* () {
    const Drawing = Video.view({
      name: "PatternedCopies",
      view: (h) => {
        const tile = h.pattern.geometry({ width: 4, height: 4 }).children(h.rect.style({ fill: "white" }))
        return h.group(
          h.rect.style({ fill: "black" }),
          h.instances
            .placements([
              { x: 15, y: 15, tint: "rgb(255 0 0 / 50%)", opacity: 0.5 },
              { x: 40, y: 15, tint: "#0000FF80" },
              { x: 70, y: 15, tint: "transparent" },
            ])
            .children(h.rect.geometry({ width: 12, height: 12 }).style({ fill: tile })),
        )
      },
    })
    const { look } = yield* skia()
    const { scene } = yield* VideoUI.prerender(Drawing, {}, size)
    const { at } = yield* look(scene)
    expect(at(15, 15)).toEqual([64, 0, 0])
    expect(at(40, 15)).toEqual([0, 0, 128])
    expect(at(70, 15)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("composites inside a mask, clips the batch and fades all its copies together", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const Drawing = Video.view({
      name: "Copies",
      view: (h) =>
        h.group(
          h.rect.style({ fill: "black" }),
          h.group(
            h.mask.children(h.rect.geometry({ width: 28, height: 60 }).style({ fill: "white" })),
            h.instances
              .geometry({ at: { x: 10, y: 5 }, width: 50, height: 30 })
              .placements([
                { x: 0, y: 10, tint: "red" },
                { x: 15, y: 10, tint: "red" },
                { x: 15, y: 10, tint: "blue" },
              ])
              .children(h.layer.geometry({ width: 12, height: 12 }).children(h.rect.style({ fill: "white" })))
              .style({ opacity: 0.5, blendCopies: "plus", sampling: "pixelated" }),
          ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Drawing, {}, size)
    const { at } = yield* look(scene)
    expect(at(8, 15)).toEqual([0, 0, 0])
    expect(at(12, 15)).toEqual([128, 0, 0])
    expect(at(24, 15)).toEqual([128, 0, 128])
    expect(at(29, 15)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("skips batches hidden by masks, transforms or nested clips and draws their visible sibling", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const inputs = [box("", "#ffffff")] as const
    const batch = Scene.Instances({ ...size, inputs, placements: [{ x: 10, y: 10 }] })
    const hidden = [
      Scene.Group({ mask: [], children: [batch] }),
      Scene.Group({ mask: [Scene.Rect({ fill: "#ffffff", opacity: 0 })], children: [batch] }),
      Scene.Group({ transform: { scale: 0 }, children: [batch] }),
      Scene.Group({
        clip: { x: 0, y: 0, width: 20, height: 20 },
        children: [Scene.Group({ clip: { x: 30, y: 0, width: 20, height: 20 }, children: [batch] })],
      }),
    ]
    const { at } = yield* look(
      Scene.Frame({
        ...size,
        root: Scene.Group({
          children: [
            Scene.Rect({ fill: "#000000" }),
            ...hidden,
            Scene.Instances({ inputs, placements: [{ x: 70, y: 10 }] }),
          ],
        }),
      }),
    )
    expect(at(10, 10)).toEqual([0, 0, 0])
    expect(at(70, 10)).toEqual([255, 255, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("renders thousands of copies as one node, identically out of order", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const points = Points.grid({ columns: 100, rows: 60, spacing: 1 })
    const Dust = Video.view({
      name: "Dust",
      reads: { time: Video.Time },
      view: (h) => {
        const t = h.reads.time.age
        return h.group(
          h.instances
            .placements(points.map((p) => ({ ...p, opacity: Animation.random(2, p.id) * t })))
            .children(h.rect.geometry({ width: 1, height: 1 }).style({ fill: "white" })),
        )
      },
    })
    const at = Effect.fnUntraced(function* (age: number) {
      const { scene } = yield* VideoUI.prerender(Dust, {}, size, {
        shared: [[Video.Time, Video.makeNow({ age, fps: 30, length: "2 seconds" })]],
      })
      expect(scene.root.children).toHaveLength(1)
      return (yield* look(scene)).pixels
    })
    const later = yield* at(1)
    expect(later.some((n) => n > 0)).toBe(true)
    expect(yield* at(0)).not.toEqual(later)
    expect(yield* at(1)).toEqual(later)
  }).pipe(Effect.provide(services)),
)

it("rejects missing, ambiguous and duplicate variants with their names", () => {
  const decode = Schema.decodeUnknownSync(Scene.Instances)
  const one = box("one", "black")
  const two = box("two", "white")
  const placements = [{ x: 1, y: 2 }]
  expect(() => decode({ _tag: "Instances", inputs: [one, two], placements })).toThrow(/Placement 0.*one, two/)
  expect(() => decode({ _tag: "Instances", inputs: [one, one], placements })).toThrow(/one.*twice/)
  expect(() => decode({ _tag: "Instances", inputs: [one], placements: [{ x: 2, y: 1, variant: "typo" }] })).toThrow(
    /typo/,
  )
  expect(() => decode({ _tag: "Instances", inputs: [], placements })).toThrow(/inputs/)
})

it.effect("places a path distribution directly and keeps its direction for inspection", () =>
  Effect.gen(function* () {
    const points = Points.along(yield* Schema.decodeEffect(Path.Path)("M5 5V50"), { spacing: 10 })
    const Line = Video.view({
      name: "Line",
      view: (h) =>
        h.group(
          h.instances.placements(points).children(h.rect.geometry({ width: 6, height: 2 }).style({ fill: "white" })),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Line, {}, size)
    expect(scene.root.children[0]).toMatchObject({ placements: points })
    const { look } = yield* skia()
    const { at } = yield* look(scene)
    expect(at(7, 15)).toEqual([255, 255, 255])
    expect(at(5, 17)).toEqual([0, 0, 0])
    expect(points[0]?.tangent).toEqual({ x: 0, y: 1 })
  }).pipe(Effect.provide(services)),
)

it.effect("draws a single measured component and keeps off-center shadows outside its box", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const Dot = Video.view({
      name: "Dot",
      view: (h) =>
        h.rect
          .geometry({ width: 10, height: 6 })
          .style({ fill: "white", shadow: { x: 12, y: 0, blur: 0, color: "red", opacity: 1 } }),
    })
    const Pair = Video.view({
      name: "Pair",
      view: (h) =>
        h.instances.children(Dot(h, {})).placements([
          { x: 20, y: 16 },
          { x: 60, y: 16 },
        ]),
    })
    const { scene } = yield* VideoUI.prerender(Pair, {}, size)
    const { at } = yield* look(scene)
    expect(at(20, 16)).toEqual([255, 255, 255])
    expect(at(32, 16)).toEqual([255, 0, 0])
    expect(at(60, 16)).toEqual([255, 255, 255])
    expect(at(72, 16)).toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("interleaves drawings in placement order, scopes duplicate components and keeps the local size", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const Color = Video.view({
      name: "Swatch",
      reads: { size: Video.Size },
      props: Schema.Struct({ color: Schema.String }),
      view: (h) =>
        h.rect.geometry({ width: h.reads.size.width, height: h.reads.size.height }).style({ fill: h.props.color }),
    })
    const Picture = Video.view({
      name: "Swatches",
      view: (h) => {
        const fill = (color: string) => Video.sized(h, { width: 8, height: 8 }, () => Color(h, { props: { color } }))
        const variants = { red: fill("red"), blue: fill("blue") }
        return h.group(
          h.instances
            .key("first")
            .variants(variants)
            .placements([
              { x: 20, y: 20, variant: "red", opacity: 0.5 },
              { x: 20, y: 20, variant: "blue", opacity: 0.5 },
              { x: 20, y: 20, variant: "red", opacity: 0.5 },
            ]),
          h.instances
            .variants(variants)
            .placements([{ x: 60, y: 20, variant: "blue" }])
            .key("second"),
        )
      },
    })
    const { scene } = yield* VideoUI.prerender(Picture, {}, size)
    const { at } = yield* look(scene)
    expect(at(20, 20)).toEqual([182, 0, 73])
    expect(at(60, 20)).toEqual([0, 0, 255])
    expect(at(65, 20)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("reports an unsized shape instead of making each instance as big as its batch", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const MissingSize = Video.view({
      name: "MissingSize",
      view: (h) => h.instances.placements([{ x: 10, y: 20 }]).children(h.ellipse),
    })
    const { scene } = yield* VideoUI.prerender(MissingSize, {}, size)
    const error = yield* Effect.flip(look(scene))
    expect(String(error)).toContain("fills a group")
  }).pipe(Effect.provide(services)),
)
