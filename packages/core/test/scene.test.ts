import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Filters, Scene, Video, VideoUI } from "corte-video"
import { skia, services } from "../../../tests/support.ts"
import * as Traversal from "../src/scene/traversal.ts"

const describe = Scene.Node.match({
  Group: ({ children }) => `a group of ${children.length}`,
  Rect: ({ width, height }) => `a rect ${width} by ${height}`,
  Ellipse: ({ width }) => `an ellipse ${width} across`,
  Path: ({ d }) => `a path ${d}`,
  LinkedPath: () => "a path resolved after layout",
  Text: ({ text }) => `the text ${text}`,
  TextPath: ({ text, path }) => `the text ${text} along ${path.d}`,
  Image: ({ asset }) => `the image ${asset}`,
  Video: ({ asset, time }) => `the video ${asset} at ${time}`,
  Instances: ({ placements }) => `${placements.length} copies`,
  Pixels: ({ source }) => `the source ${source}`,
})

const root = Scene.Group({
  at: { x: 10, y: 0 },
  children: [
    Scene.Rect({ at: { x: 0, y: 0 }, width: 40, height: 20, fill: "#FF0000" }),
    Scene.Ellipse({ at: { x: 0, y: 0 }, anchor: "center", width: 10, height: 10 }),
    Scene.Path({ d: "M 0 0 L 10 10" }),
    Scene.Text({ at: { x: 0, y: 20 }, anchor: { y: "baseline" }, fontSize: 12, fill: "#FFFFFF", text: "Hola" }),
    Scene.TextPath({ at: { x: 0, y: 0 }, path: { d: "M 0 0 L 100 0" }, fontSize: 12, fill: "#FFFFFF", text: "along" }),
    Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("photo"), width: 10, height: 10 }),
    Scene.Video({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("clip"), width: 10, height: 10, time: 1.5 }),
    Scene.Pixels({ at: { x: 0, y: 0 }, source: "noise", width: 10, height: 10 }),
  ],
})

it("visits shared drawings in each scope and skips the paint of an excluded shot", () => {
  const shared = Scene.Rect({ id: "shared" })
  const fill = Scene.Paint.Pattern({ width: 8, height: 8, children: [shared] })
  const shot = Scene.Group({ id: "shot", fill, children: [shared] })
  const nested = Scene.Group({ id: "nest", fill, children: [shared] })
  const card = Scene.Group({ children: [shared] })
  const tree = Scene.Group({ children: [shot, nested, card, shared] })
  const seen: Array<readonly [number, Scene.Node]> = []
  Traversal.walk(
    tree,
    0,
    (node, level) => {
      seen.push([level, node])
      return node === nested ? undefined : level + 1
    },
    new Set([shot]),
  )
  expect(seen).toEqual([
    [0, tree],
    [1, shared],
    [1, nested],
    [1, card],
    [2, shared],
    [1, shared],
  ])
})

it("builds each node with its tag, its fields side by side", () => {
  expect(root).toEqual({ _tag: "Group", at: { x: 10, y: 0 }, children: expect.any(Array) })
  expect(root.children[0]).toEqual({ _tag: "Rect", at: { x: 0, y: 0 }, width: 40, height: 20, fill: "#FF0000" })
  expect(root.children.map((node) => node._tag)).toEqual([
    "Rect",
    "Ellipse",
    "Path",
    "Text",
    "TextPath",
    "Image",
    "Video",
    "Pixels",
  ])
  expect(Scene.Frame({ width: 320, height: 180, root })).toEqual({ version: 4, width: 320, height: 180, root })
  // The constructors are the Schemas too.
  expect(Schema.decodeSync(Scene.Rect)({ _tag: "Rect", at: { x: 0, y: 0 }, width: -1, height: 2 })).toEqual({
    _tag: "Rect",
    at: { x: 0, y: 0 },
    width: 0,
    height: 2,
  })
})

it("tells nodes apart by their tags", () => {
  expect([root, ...root.children].map(describe)).toEqual([
    "a group of 8",
    "a rect 40 by 20",
    "an ellipse 10 across",
    "a path M 0 0 L 10 10",
    "the text Hola",
    "the text along along M 0 0 L 100 0",
    "the image photo",
    "the video clip at 1.5",
    "the source noise",
  ])
  expect(root.children.filter(Scene.Node.isAnyOf(["Text", "TextPath"])).map(({ text }) => text)).toEqual([
    "Hola",
    "along",
  ])
  // Compared by tag first, then as that node.
  const same = Schema.toEquivalence(Scene.Node)
  expect(
    same(
      Scene.Rect({ at: { x: 0, y: 0 }, width: 1, height: 1 }),
      Scene.Rect({ at: { x: 0, y: 0 }, width: 1, height: 1 }),
    ),
  ).toBe(true)
  expect(
    same(
      Scene.Rect({ at: { x: 0, y: 0 }, width: 1, height: 1 }),
      Scene.Ellipse({ at: { x: 0, y: 0 }, anchor: "center", width: 2, height: 2 }),
    ),
  ).toBe(false)
})

it.effect("refuses a frame of another version, and names the tags a node could have", () =>
  Effect.gen(function* () {
    const old = yield* Effect.flip(
      Scene.decode({
        version: 1,
        width: 8,
        height: 8,
        root: { kind: "group", children: [{ kind: "rect", paint: { x: 0, y: 0, width: 8, height: 8 } }] },
      }),
    )
    expect(old.message).toBe(
      'This frame is of another version of the Scene IR than corte draws, 4: build it again with this corte\n  at ["version"]',
    )

    const decode = (node: unknown) =>
      Effect.flip(Scene.decode({ version: 4, width: 8, height: 8, root: { _tag: "Group", children: [node] } }))
    expect((yield* decode({ kind: "rect", paint: { x: 0, y: 0, width: 8, height: 8 } })).message).toBe(
      "Expected a node, whose _tag is Group, Rect, Ellipse, Path, LinkedPath, Text, TextPath, Image, Video, Pixels or Instances\n" +
        '  at ["root"]["children"][0]',
    )
    // A node with a tag it has says what's wrong in it.
    expect((yield* decode({ _tag: "Rect", at: { x: 0, y: 0 }, width: 8, height: 8, fil: "#000000" })).message).toBe(
      'Expected no excess property\n  at ["root"]["children"][0]["fil"]',
    )
    expect(
      (yield* decode({
        _tag: "Rect",
        at: { x: 0, y: 0 },
        width: 8,
        height: 8,
        fill: { kind: "linear", from: { x: 0, y: 0 }, to: { x: 8, y: 0 }, stops: [{ offset: 0, color: "#000000" }] },
      })).message,
    ).toBe('Expected a Linear, Radial or Conic gradient, or a Pattern\n  at ["root"]["children"][0]["fill"]')
  }),
)

it("decodes gradients and filters by tag, and clamps them", () => {
  const gradient = Schema.decodeSync(Scene.Paint)({
    _tag: "Radial",
    center: { x: 0, y: 0 },
    radius: -4,
    stops: [{ offset: 1.5, color: "rgb(255 0 0)", opacity: -0.2 }],
  })
  expect(gradient).toEqual({
    _tag: "Radial",
    center: { x: 0, y: 0 },
    radius: 0,
    stops: [{ offset: 1, color: "#FF0000", opacity: 0 }],
  })
  expect(Scene.Paint.is("Radial")(gradient)).toBe(true)
  expect(
    Scene.Paint.Linear({ from: { x: 0, y: 0 }, to: { x: 0, y: 10 }, stops: [{ offset: 0, color: "#000000" }] }),
  ).toEqual({ _tag: "Linear", from: { x: 0, y: 0 }, to: { x: 0, y: 10 }, stops: [{ offset: 0, color: "#000000" }] })

  // A filter is its name and its params as data: they're decoded as it draws.
  expect(Schema.decodeSync(Scene.Filter)(Filters.Dither.with({ palette: ["#000", "#FFF"], bias: 3 }))).toEqual({
    filter: "corte/Dither",
    params: { palette: ["#000", "#FFF"], bias: 3 },
  })
  expect(Schema.decodeSync(Scene.Filter)(Filters.Grain.with({ amount: 0.1 }))).toEqual({
    filter: "corte/Grain",
    params: { amount: 0.1 },
  })
  expect(Schema.decodeSync(Scene.Filter)(Filters.Posterize.with({ levels: 4 }))).toEqual({
    filter: "corte/Posterize",
    params: { levels: 4 },
  })
  expect(Schema.decodeSync(Scene.Filter)(Filters.Displace.with({ amount: 2, size: 12, seed: 3 }))).toEqual({
    filter: "corte/Displace",
    params: { amount: 2, size: 12, seed: 3 },
  })
  expect(Schema.decodeSync(Scene.Filter)(Filters.Holes.with({ amount: 0.3, size: 1.5, softness: undefined }))).toEqual({
    filter: "corte/Holes",
    params: { amount: 0.3, size: 1.5 },
  })
  expect(() => Schema.decodeUnknownSync(Scene.Filter)({ kind: "grain", amount: 0.1 })).toThrow(
    'Missing key\n  at ["filter"]',
  )
})

it("needs a size and a fill for text built by hand", () => {
  // @ts-expect-error: text built without decoding has no default size or fill
  const bare: Scene.Text = Scene.Text({ at: { x: 0, y: 0 }, anchor: { y: "baseline" }, text: "Hola" })
  // @ts-expect-error: nor along a curve
  const along: Scene.TextPath = Scene.TextPath({ at: { x: 0, y: 0 }, path: { d: "M 0 0 L 10 0" }, text: "Hola" })
  expect([bare._tag, along._tag]).toEqual(["Text", "TextPath"])
})

it.effect("draws a shape whose fill is undefined without a fill", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const selected = false
    const ring = Scene.Rect({
      at: { x: 10, y: 10 },
      width: 40,
      height: 40,
      fill: selected ? "#FFFFFF" : undefined,
      stroke: { paint: "#FFFFFF", width: 4 },
    })
    const backdrop = Scene.Rect({ at: { x: 0, y: 0 }, width: 60, height: 60, fill: "#000000" })
    const drawn = yield* look(Scene.Frame({ width: 60, height: 60, root: Scene.Group({ children: [backdrop, ring] }) }))
    expect(drawn.at(10, 30)).toEqual([255, 255, 255])
    expect(drawn.at(30, 30)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("requires a template for a batch and checks variant names", () =>
  Effect.gen(function* () {
    const missing = Video.view<"Missing">({
      name: "Missing",
      // @ts-expect-error A list of placements needs a template.
      view: (h) => h.group(h.instances.placements([])),
    })
    const shape = Video.view<"Shape">({
      name: "Shape",
      // @ts-expect-error Unknown variant.
      view: (h) => h.group(h.instances.variants({ dot: h.ellipse }).placements([{ x: 0, y: 0, variant: "typo" }])),
    })
    const size = { width: 10, height: 10 }
    expect((yield* Effect.flip(VideoUI.prerender(missing, {}, size))).message).toContain("children or named variants")
    expect((yield* Effect.flip(VideoUI.prerender(shape, {}, size))).message).toContain("typo")
    // @ts-expect-error A batch constructed directly has the same requirement.
    const empty = Scene.Instances({ inputs: [], placements: [] })
    expect((yield* Effect.flip(Schema.decodeEffect(Scene.Instances)(empty))).message).toContain("inputs")
  }),
)
