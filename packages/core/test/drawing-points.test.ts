import { expect, it } from "@effect/vitest"
import { Effect, Result } from "effect"
import { Assets, Deform, Scene, Video, VideoUI } from "corte-video"
import { services } from "../../../tests/support.ts"
import * as Rooms from "../src/effect-ui/rooms.ts"
import * as Inspect from "../src/layout/inspect.ts"
import * as Layout from "../src/layout/layout.ts"
import * as Metrics from "../src/text/metrics.ts"

const viewport = { width: 400, height: 300 }
const fonts = Metrics.empty()
// A head 200 by 100 pixels, its crown at the top of its middle, facing up; a hat 100 by 50, its
// band at the middle of its foot, facing up.
const sizes = new Map<string, Scene.Viewport>([
  ["Head", { width: 200, height: 100 }],
  ["Hat", { width: 100, height: 50 }],
])
const Head = Assets.image("Head", "head.png", {
  points: { crown: { x: 100, y: 0, angle: -90 }, chin: { x: 100, y: 100, angle: 90 } },
})
const Hat = Assets.image("Hat", "hat.png", { points: { band: { x: 50, y: 50, angle: -90 } } })
const head = Video.ref("head", Head)
const hat = Video.ref("hat", Hat)
const laid = (root: Scene.Group) => Layout.lay(Scene.Frame({ ...viewport, root }), fonts, sizes)
const inspect = (root: Scene.Group) => Inspect.nodes(laid(root), fonts)
const near = (point: { readonly x: number; readonly y: number } | undefined, x: number, y: number) => {
  expect(point?.x).toBeCloseTo(x, 6)
  expect(point?.y).toBeCloseTo(y, 6)
}
const corners = (nodes: ReadonlyArray<Inspect.InspectedNode>, id: string) => {
  const found = nodes.find((node) => node.id === id)?.geometry?.corners
  if (found === undefined) throw new Error(`no ${id}`)
  return found
}
const headImage = (fields: Partial<Scene.Image> = {}) =>
  Scene.Image({ id: "head", asset: Scene.AssetId.make("Head"), points: Head.points, width: 100, height: 50, ...fields })

it("pins a drawing by pixels and shares of its own box", () => {
  const nodes = inspect(
    Scene.Group({
      children: [
        Scene.Rect({ id: "moth", at: { x: 100, y: 100 }, anchor: { x: 12, y: 40 }, width: 120, height: 90 }),
        Scene.Rect({ id: "share", at: { x: 100, y: 100 }, anchor: { x: "25%", y: "end" }, width: 40, height: 20 }),
      ],
    }),
  )
  near(corners(nodes, "moth")[0], 88, 60)
  near(corners(nodes, "share")[0], 90, 80)
})

it("turns and scales a drawing about its anchor unless its origin says another", () => {
  const nodes = inspect(
    Scene.Group({
      children: [
        Scene.Rect({
          id: "corner",
          at: { x: 100, y: 100 },
          anchor: "start",
          width: 40,
          height: 20,
          transform: { rotation: 90, scale: 2 },
        }),
        Scene.Rect({ id: "middle", at: { x: 100, y: 100 }, width: 40, height: 20, transform: { rotation: 180 } }),
        Scene.Rect({
          id: "foot",
          at: { x: 100, y: 100 },
          anchor: { x: 12, y: 20 },
          width: 40,
          height: 20,
          transform: { rotation: 90 },
        }),
      ],
    }),
  )
  // Its anchor stays where it's pinned, and the box turns round it.
  near(corners(nodes, "corner")[0], 100, 100)
  near(corners(nodes, "corner")[1], 100, 180)
  // Without an anchor it turns about its middle, as before.
  near(corners(nodes, "middle")[0], 140, 120)
  near(corners(nodes, "foot")[0], 120, 88)
})

it("reads an image's named point through its fit, its transforms and an anchor of a part inside", () => {
  const nodes = inspect(
    Scene.Group({
      children: [
        Scene.Group({
          at: { x: 200, y: 150 },
          anchor: "center",
          width: 100,
          height: 100,
          transform: { rotation: 90 },
          // contain: the 200 by 100 picture fills the 100 by 50 middle of its 100 by 100 box.
          children: [headImage({ width: 100, height: 100 })],
        }),
        Scene.Rect({ id: "dot", at: head.point("crown"), anchor: "center", width: 2, height: 2 }),
        Scene.Group({
          id: "puppet",
          at: { x: 20, y: 30 },
          anchor: Video.ref("hand").point({ x: "center", y: "center" }),
          children: [
            Scene.Rect({ width: 50, height: 50 }),
            Scene.Rect({ id: "hand", at: { x: 40, y: 10 }, width: 10, height: 10 }),
          ],
        }),
      ],
    }),
  )
  // The crown, (100, 0) of 200 by 100 drawn at half size from y = 25, is (50, 25) of the box: turned
  // 90° about the box's middle (50, 50), it's (75, 50), so 25 right of the middle on the frame.
  near(corners(nodes, "dot")[0], 225 - 1, 150 - 1)
  // The hand's middle, (45, 15) of the puppet, sits at (20, 30).
  near(corners(nodes, "puppet")[0], 20 - 45, 30 - 15)
  const named = nodes.find((node) => node.named)?.named
  expect(named?.crown?.x).toBeCloseTo(225)
  expect(named?.crown?.y).toBeCloseTo(150)
  // Facing up in the picture, turned a quarter clockwise: right.
  expect(named?.crown?.angle).toBeCloseTo(0)
})

it("hangs a hat by its band on a crown, turning and scaling with it, and reports the joint", () => {
  const scene = (rotation: number, scale: number, weight: Scene.Inherit) =>
    Scene.Group({
      children: [
        headImage({ at: { x: 200, y: 200 }, anchor: "center", transform: { rotation, scale } }),
        Scene.Image({
          id: "hat",
          asset: Scene.AssetId.make("Hat"),
          points: Hat.points,
          at: head.point("crown"),
          anchor: hat.point("band"),
          inherit: weight,
          width: 100,
          height: 50,
        }),
      ],
    })
  for (const [rotation, scale] of [
    [0, 1],
    [30, 1],
    [-45, 2],
  ] as const) {
    const nodes = inspect(scene(rotation, scale, { rotation: 1, scale: 1 }))
    const joint = nodes.find((node) => node.joint)?.joint
    // The head is drawn at half its picture's pixels: the hat is 100 of them wide, so 50 times its scale.
    const across = 0.5 * scale
    const turn = (rotation * Math.PI) / 180
    // The crown: 25 above the head's middle, turned and scaled with it.
    const crown = { x: 200 + 25 * scale * Math.sin(turn), y: 200 - 25 * scale * Math.cos(turn) }
    near(joint?.at, crown.x, crown.y)
    near(joint?.anchor, crown.x, crown.y)
    expect(joint?.gap).toBeCloseTo(0, 6)
    expect(joint?.rotation).toBeCloseTo(rotation, 6)
    expect(joint?.scale).toBeCloseTo(across, 6)
    // Its foot's left corner: half its width back along the head's turned axis.
    const [, , , foot] = corners(nodes, "hat")
    near(foot, crown.x - 50 * across * Math.cos(turn), crown.y - 50 * across * Math.sin(turn))
  }
  // Half the weight: half the turn, and halfway to the scale.
  const half = inspect(scene(40, 1, { rotation: 0.5, scale: 0.5 })).find((node) => node.joint)?.joint
  expect(half?.rotation).toBeCloseTo(20, 6)
  expect(half?.scale).toBeCloseTo(0.75, 6)
  expect(half?.gap).toBeCloseTo(0, 6)
  // Without inherit, it stays upright and its size, with its band on the crown.
  const upright = inspect(scene(40, 1, {}))
  const still = upright.find((node) => node.joint)?.joint
  expect(still?.rotation).toBe(0)
  expect(still?.gap).toBeCloseTo(0, 6)
  const [topLeft, topRight] = corners(upright, "hat")
  expect(topRight.x - topLeft.x).toBeCloseTo(100, 6)
  expect(topRight.y - topLeft.y).toBeCloseTo(0, 6)
})

it("mirrors what hangs with a mirrored point, and faces where the point faces", () => {
  const nodes = inspect(
    Scene.Group({
      children: [
        headImage({ at: { x: 200, y: 200 }, anchor: "center", transform: { scaleX: -1 } }),
        Scene.Rect({
          id: "beard",
          at: head.point("chin"),
          anchor: { x: "start", y: "center" },
          inherit: { rotation: 1, scale: 1 },
          width: 20,
          height: 10,
        }),
      ],
    }),
  )
  // The chin faces down: the beard's right runs down from it, at half size. On an unflipped head
  // its top would face the frame's right; the head is flipped, so it faces left.
  const [topLeft, topRight, , bottomLeft] = corners(nodes, "beard")
  near(topLeft, 200 - 2.5, 225)
  near(topRight, 200 - 2.5, 225 + 10)
  near(bottomLeft, 200 + 2.5, 225)
})

it("names the points an image has when one is missing, and refuses an anchor on another drawing", () => {
  const Eared = Assets.image("Eared", "eared.png", { points: { ear: { x: 0, y: 0 } } })
  const missing = laid(
    Scene.Group({
      children: [
        headImage(),
        // References made with images that declare these, to drawings that don't.
        Scene.Rect({ at: Video.ref("head", Eared).point("ear"), width: 2, height: 2 }),
        Scene.Rect({ id: "box", width: 10, height: 10 }),
        Scene.Rect({ at: Video.ref("box", Eared).point("ear"), width: 2, height: 2 }),
      ],
    }),
  ).errors
  expect(missing.map((error) => error.problem)).toEqual(["MissingPoint", "MissingPoint"])
  expect(missing[0]?.message).toContain('its points are "crown", "chin"')
  expect(missing[1]?.message).toContain("only an image declares points by name")
  const outside = laid(
    Scene.Group({
      children: [headImage(), Scene.Rect({ at: { x: 0, y: 0 }, anchor: head.point("crown"), width: 2, height: 2 })],
    }),
  ).errors
  expect(outside.map((error) => error.problem)).toEqual(["AnchorOutside"])
})

it.effect("draws an image's points from the view and measures them", () =>
  Effect.gen(function* () {
    const Crowned = Video.view({
      name: "Crowned",
      view: (h) => {
        const face = Video.ref(h.id("head"), Head)
        return h.group(
          h.image
            .source(Head)
            .id(face.id)
            .geometry({ at: { x: 100, y: 100 }, width: 100, height: 50 }),
          Video.measure(h, { points: { crown: face.point("crown") } }, (points) =>
            h.rect.id("dot").geometry({ at: points.crown, anchor: "center", width: 2, height: 2 }),
          ),
        )
      },
    })
    // A film gives its pictures' sizes; drawn alone, the view is given these.
    const { scene } = yield* VideoUI.prerender(Crowned, {}, viewport).pipe(
      Effect.provideService(Rooms.PictureSizes, sizes),
    )
    const nodes = Inspect.layout(scene, fonts, sizes)
    expect(nodes.find((node) => node.points)?.points?.crown?.picture).toEqual({ x: 150, y: 100 })
    near(corners(nodes, "dot")[0], 149, 99)
  }).pipe(Effect.provide(services)),
)

it("types a point's name by the image the reference reads", () => {
  const Plain = Assets.image("Plain", "plain.png")
  const pose = Math.random() > 0.5 ? Head : Assets.image("Other", "other.png", { points: { crown: { x: 0, y: 0 } } })
  expect(Video.ref("a", pose).point("crown").point).toBe("crown")
  // @ts-expect-error not every pose has a chin
  Video.ref("a", pose).point("chin")
  // @ts-expect-error a box word isn't a point's name: write { x: "center", y: "center" }
  head.point("center")
  // @ts-expect-error a plain image declares none
  Video.ref("a", Plain).point("crown")
  // @ts-expect-error a reference without its image reads its box
  Video.ref("a").point("crown")
})

it("keeps a hung drawing's own translate and explicit origin over the pin", () => {
  const hung = (style: Partial<Scene.Image>) =>
    inspect(
      Scene.Group({
        children: [
          headImage({ at: { x: 200, y: 200 }, anchor: "center" }),
          Scene.Image({
            id: "hat",
            asset: Scene.AssetId.make("Hat"),
            points: Hat.points,
            at: head.point("crown"),
            anchor: hat.point("band"),
            width: 100,
            height: 50,
            ...style,
          }),
        ],
      }),
    ).find((node) => node.joint)?.joint
  // Its translate moves it on from the crown, and the joint says how far.
  const moved = hung({ translate: { x: 20, y: 0 }, inherit: { rotation: 1 } })
  near(moved?.anchor, 220, 175)
  expect(moved?.gap).toBeCloseTo(20, 6)
  // It turns about its band unless its origin says another.
  expect(hung({ transform: { rotation: 30 } })?.gap).toBeCloseTo(0, 6)
  expect(hung({ transform: { rotation: 30, origin: "start" } })?.gap).toBeGreaterThan(1)
})

it("pins a puppet by a part pinned by its own point, with no cycle between them", () => {
  const glove = Video.ref("glove", Hat)
  const result = laid(
    Scene.Group({
      children: [
        Scene.Group({
          id: "puppet",
          at: { x: 300, y: 200 },
          anchor: glove.point("band"),
          children: [
            Scene.Rect({ width: 50, height: 50 }),
            Scene.Image({
              id: "glove",
              asset: Scene.AssetId.make("Hat"),
              points: Hat.points,
              at: { x: 40, y: 10 },
              anchor: glove.point("band"),
              width: 100,
              height: 50,
            }),
          ],
        }),
      ],
    }),
  )
  expect(result.errors).toEqual([])
  const nodes = Inspect.nodes(result, fonts)
  // The band sits at (40, 10) of the puppet, and so at (300, 200).
  near(corners(nodes, "puppet")[0], 260, 190)
  near(nodes.find((node) => node.id === "glove")?.named?.band, 300, 200)
})

it("warns that inherit needs a point, and leaves an aligned drawing where it was", () => {
  const result = laid(
    Scene.Group({
      width: 400,
      height: 300,
      children: [Scene.Rect({ id: "box", align: "center", inherit: { rotation: 1 }, width: 40, height: 20 })],
    }),
  )
  expect(result.findings.map((finding) => finding.kind)).toEqual(["ignored"])
  near(corners(Inspect.nodes(result, fonts), "box")[0], 180, 140)
})

it("reports a declared point where a deformation draws it", () => {
  const stretch = Result.getOrThrow(
    Deform.grid({ columns: 1, rows: 1 }, ({ u, v }) => ({ across: u, down: 2 * v, depth: 0 })),
  )
  const nodes = inspect(
    Scene.Group({
      children: [
        Scene.Group({
          at: { x: 100, y: 100 },
          width: 100,
          height: 50,
          deformation: stretch,
          children: [headImage({ points: { ...Head.points, middle: { x: 100, y: 50 } } })],
        }),
        Scene.Rect({ id: "dot", at: Video.ref("head", Head).point("chin"), anchor: "center", width: 2, height: 2 }),
      ],
    }),
  )
  const chin = nodes.find((node) => node.named)?.named?.chin
  const dot = corners(nodes, "dot")[0]
  expect(chin?.x).toBeCloseTo(dot.x + 1, 6)
  expect(chin?.y).toBeCloseTo(dot.y + 1, 6)
})

it("finds only the points an image declares, not an object's own names", () => {
  const Odd = Assets.image("Odd", "odd.png", { points: { constructor: { x: 1, y: 2 } } })
  const errors = laid(
    Scene.Group({
      children: [headImage(), Scene.Rect({ at: Video.ref("head", Odd).point("constructor"), width: 2, height: 2 })],
    }),
  ).errors
  expect(errors.map((error) => error.problem)).toEqual(["MissingPoint"])
  // @ts-expect-error an image claims the names it declares
  Assets.image<"crown">("Plain", "plain.png")
})

it("moves a hung drawing by its translate in its group's axes, whatever it inherits", () => {
  const joint = inspect(
    Scene.Group({
      children: [
        headImage({ at: { x: 200, y: 200 }, anchor: "center", transform: { rotation: 45, scale: 3 } }),
        Scene.Rect({
          at: head.point("crown"),
          anchor: { x: "center", y: "end" },
          inherit: { rotation: 1, scale: 1 },
          translate: { x: 20, y: 0 },
          width: 10,
          height: 10,
        }),
      ],
    }),
  ).find((node) => node.joint)?.joint
  // The crown, 25 above the middle scaled by 3 and turned an eighth, faces up and right: the
  // rect's right turns to it, and it's half as big again, but its translate stays across.
  const reach = 75 * Math.SQRT1_2
  near(joint?.at, 200 + reach, 200 - reach)
  near(joint?.anchor, 220 + reach, 200 - reach)
  expect(joint?.rotation).toBeCloseTo(-45, 6)
  expect(joint?.scale).toBeCloseTo(1.5, 6)
})

it("pins a deformed group by a point inside it as the deformation draws it", () => {
  const stretch = Result.getOrThrow(
    Deform.grid({ columns: 1, rows: 1 }, ({ u, v }) => ({ across: u, down: 2 * v, depth: 0 })),
  )
  const nodes = inspect(
    Scene.Group({
      children: [
        Scene.Group({
          at: { x: 200, y: 150 },
          anchor: Video.ref("mark").point({ x: "center", y: "center" }),
          width: 100,
          height: 100,
          deformation: stretch,
          children: [Scene.Rect({ id: "mark", at: { x: 49, y: 24 }, width: 2, height: 2 })],
        }),
      ],
    }),
  )
  const joint = nodes.find((node) => node.joint)?.joint
  near(joint?.at, 200, 150)
  expect(joint?.gap).toBeCloseTo(0, 6)
})

it("takes no turn from an aligned drawing's point when it has no at", () => {
  const nodes = inspect(
    Scene.Group({
      width: 400,
      height: 300,
      children: [
        Scene.Image({
          id: "hat",
          asset: Scene.AssetId.make("Hat"),
          points: Hat.points,
          align: "center",
          anchor: hat.point("band"),
          inherit: { rotation: 1 },
          width: 100,
          height: 50,
        }),
      ],
    }),
  )
  expect(nodes.find((node) => node.joint)?.joint?.rotation).toBe(0)
  const [topLeft, topRight] = corners(nodes, "hat")
  expect(topRight.y - topLeft.y).toBeCloseTo(0, 6)
})

it("puts a drawing pinned by its own point, with no at, at its group's align point", () => {
  const nodes = inspect(
    Scene.Group({
      width: 400,
      height: 300,
      layout: { direction: "overlap", align: "center" },
      children: [
        Scene.Image({
          id: "hat",
          asset: Scene.AssetId.make("Hat"),
          points: Hat.points,
          anchor: hat.point("band"),
          width: 100,
          height: 50,
        }),
      ],
    }),
  )
  // Its band, the middle of its foot, sits at the group's middle.
  near(corners(nodes, "hat")[3], 150, 150)
})

it("hangs a drawing on a point at a deformation's edge", () => {
  const still = Result.getOrThrow(
    Deform.grid({ columns: 1, rows: 1 }, ({ u, v }) => ({ across: u, down: v, depth: 0 })),
  )
  const result = laid(
    Scene.Group({
      children: [
        Scene.Rect({ id: "edge", at: { x: 200, y: 50 }, width: 2, height: 2 }),
        Scene.Group({
          width: 202,
          height: 100,
          deformation: still,
          children: [
            Scene.Rect({
              at: Video.ref("edge").point({ x: "end", y: "end" }),
              anchor: "center",
              inherit: { rotation: 1, scale: 1 },
              width: 4,
              height: 4,
            }),
          ],
        }),
      ],
    }),
  )
  expect(result.errors).toEqual([])
  near(Inspect.nodes(result, fonts).find((node) => node.joint)?.joint?.at, 202, 52)
})

it("aligns each occurrence of one node by the group it's drawn in", () => {
  const shared = Scene.Image({
    id: "hat",
    asset: Scene.AssetId.make("Hat"),
    points: Hat.points,
    anchor: hat.point("band"),
    width: 100,
    height: 50,
  })
  const holder = (align: "center" | "end", x: number) =>
    Scene.Group({
      anchorScope: "isolated",
      at: { x, y: 0 },
      width: 200,
      height: 200,
      layout: { direction: "overlap", align },
      children: [shared],
    })
  const bands = Inspect.nodes(
    laid(Scene.Group({ children: [holder("center", 0), holder("end", 200)] })),
    fonts,
  ).flatMap((node) => (node.named?.band === undefined ? [] : [node.named.band]))
  expect(bands).toHaveLength(2)
  near(bands[0], 100, 100)
  near(bands[1], 400, 200)
})
