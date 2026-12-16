import { expect, it } from "@effect/vitest"
import { Effect, pipe, Result, Schema } from "effect"
import { Camera, Deform, Film, Footage, Kinematics, Movie, Path, Pixels, Scene, Video, VideoUI } from "corte-video"
import { services, skia } from "../../../tests/support.ts"
import * as Inspect from "../src/layout/inspect.ts"
import * as Layout from "../src/layout/layout.ts"
import * as Metrics from "../src/text/metrics.ts"

const viewport = { width: 240, height: 180 }
const center = { x: "center", y: "center" } as const
const lift = Video.offset({ space: "picture", y: -45 })
const fonts = Metrics.empty()
const sizes = new Map<string, Scene.Viewport>()
const inspect = (scene: Scene.Frame) => Inspect.layout(scene, fonts, sizes)
const grip = Video.ref("lever").point(center)
const position = { x: 60, y: 50 }

it.effect("moves the target, fixed-length arm and path together under a live camera", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const Cabin = Video.view({
      name: "Cabin",
      props: Schema.Struct({ zoom: Schema.Finite }),
      view: (h) => {
        const { zoom } = h.props
        const raised = pipe(grip, lift)
        const options = { key: "controls", points: { grip: raised, original: grip } }
        return h.camera.frame(Camera.fixed({ left: 0, top: 0, right: 240 / zoom, bottom: 180 / zoom })).children(
          h.rect.id("lever").geometry({ at: position, anchor: "center", width: 4, height: 4 }),
          h.path
            .moveTo(grip)
            .lineTo(raised)
            .style({ stroke: { paint: "white", width: 1 } }),
          h.rect.id("pin").geometry({ at: raised, anchor: "center", width: 8, height: 8 }).style({ fill: "red" }),
          Video.measure(h, options, (points) => {
            const arm = Kinematics.reach({
              root: { x: 20, y: 25 },
              lengths: [35, 35],
              target: points.grip,
              bend: "right",
            })
            return h.rect
              .id("hand")
              .geometry({ at: arm.end, anchor: "center", width: 4, height: 4 })
              .style({ fill: "lime" })
          }),
        )
      },
    })
    const live = yield* VideoUI.mount(Cabin, { zoom: 1 }, viewport)
    for (const zoom of [1, 2, 1]) {
      const { scene } = yield* live.capture({ props: { zoom } })
      const laid = inspect(scene)
      const target = { x: 60 * zoom, y: 50 * zoom - 45 }
      expect(laid.find((node) => node.points)?.points?.grip).toEqual({
        local: { x: 60, y: 50 - 45 / zoom },
        picture: target,
      })
      expect(laid.find((node) => node.path)?.path?.d).toBe(`M 60 50 L 60 ${50 - 45 / zoom}`)
      for (const id of ["pin", "hand"]) {
        const bounds = laid.find((node) => node.id === id)?.geometry?.bounds
        if (!bounds) throw new Error(id)
        expect((bounds.left + bounds.right) / 2).toBeCloseTo(target.x)
        expect((bounds.top + bounds.bottom) / 2).toBeCloseTo(target.y)
      }
      const { at } = yield* look(scene)
      expect(at(target.x, target.y)).toEqual([0, 255, 0])
    }
  }).pipe(Effect.provide(services)),
)

it.effect("measures a sibling under rotation, skew and nonuniform scale without taking room in a row", () =>
  Effect.gen(function* () {
    const Row = Video.view({
      name: "Row",
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .style({ transform: { rotation: 37, scaleX: 0.6, scaleY: 1.5, skewX: 12 } })
          .children(
            h.rect.id("lever").geometry({ width: 40, height: 30 }),
            h.rect.id("floating").geometry({ at: lift(grip), width: 2, height: 2 }),
            Video.measure(h, { points: { grip, above: lift(grip) } }, (points) =>
              h.rect.id("bar").geometry({ at: points.above, width: 10, height: 1 }),
            ),
            h.rect.id("after").geometry({ width: 10, height: 10 }),
          ),
    })
    const { scene } = yield* VideoUI.prerender(Row, {}, viewport)
    const result = inspect(scene)
    const points = result.find((node) => node.points)?.points
    if (!points?.grip || !points.above) throw new Error("Missing measured points")
    expect(points.grip.local).toEqual({ x: 20, y: 15 })
    // The rect after it in the row starts where the lever ends: measuring took none of the row.
    const after = result.find((node) => node.id === "after")?.geometry?.corners[0]
    const leverEnd = result.find((node) => node.id === "lever")?.geometry?.corners[1]
    expect(after?.x).toBeCloseTo(leverEnd?.x ?? Number.NaN)
    expect(after?.y).toBeCloseTo(leverEnd?.y ?? Number.NaN)
    expect(points.above.picture.x).toBeCloseTo(points.grip.picture.x)
    expect(points.above.picture.y).toBeCloseTo(points.grip.picture.y - 45)
    for (const id of ["bar", "floating"]) {
      const target = result.find((node) => node.id === id)?.geometry?.corners[0]
      expect(target?.x).toBeCloseTo(points.above.picture.x)
      expect(target?.y).toBeCloseTo(points.above.picture.y)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("inverts a sheet at the displaced point and reports ambiguous and collapsed receivers", () =>
  Effect.gen(function* () {
    const stretch = Result.getOrThrow(
      Deform.grid({ columns: 1, rows: 1 }, ({ u, v }) => ({ across: u, down: 2 * v, depth: 0 })),
    )
    const fold = Result.getOrThrow(
      Deform.grid({ columns: 2, rows: 1 }, ({ u, v }) => ({ across: 1 - Math.abs(u * 2 - 1), down: v, depth: 0 })),
    )
    const sheet = (deformation: Deform.Grid, scale: number) =>
      Video.view({
        name: "Sheet",
        view: (h) =>
          h.group
            .deform(deformation)
            .style({ transform: { scale } })
            .children(
              Video.measure(h, { key: "fabric", points: { star: lift(position) } }, (points) =>
                h.rect.geometry({ at: points.star, width: 5, height: 5 }),
              ),
            ),
      })
    const { scene } = yield* VideoUI.prerender(sheet(stretch, 1), {}, viewport)
    const star = inspect(scene).find((node) => node.points)?.points?.star
    expect(star?.local.y).toBeCloseTo(27.5)
    expect(star?.picture.y).toBeCloseTo(55)
    for (const view of [sheet(fold, 1), sheet(stretch, 0)]) {
      const error = yield* Effect.flip(VideoUI.prerender(view, {}, viewport))
      expect(error.reason).toMatchObject({ _tag: "FrameLayoutError", problem: "AnchorTransform" })
      expect(error.message).toContain('measure "fabric" › points.star')
    }
  }).pipe(Effect.provide(services)),
)

it.effect("waits for an independently measured target and reports an absent target by name", () =>
  Effect.gen(function* () {
    const test = (show: boolean) =>
      Video.view({
        name: "Siblings",
        view: (h) =>
          h.group(
            Video.measure(h, { key: "hand", points: { grip } }, (points) =>
              h.rect.geometry({ at: points.grip, width: 3, height: 3 }),
            ),
            show && Video.room(h, { key: "lever" }, () => h.rect.id("lever").geometry({ width: 40, height: 20 })),
          ),
      })
    const { scene } = yield* VideoUI.prerender(test(true), {}, viewport)
    expect(inspect(scene).find((node) => node.points)?.points?.grip?.local).toEqual({ x: 20, y: 10 })
    const error = yield* Effect.flip(VideoUI.prerender(test(false), {}, viewport))
    expect(error.reason).toMatchObject({ _tag: "FrameLayoutError", problem: "MissingAnchor" })
    expect(error.message).toContain("points.grip")
    expect(error.message).toContain("lever")
  }).pipe(Effect.provide(services)),
)

it("keeps IDs private but measures through ancestors of an isolated group", () => {
  const down = Video.offset({ space: "picture", y: 10 })
  const moved = down({ x: 0, y: 0 })
  const isolated = Scene.Group({
    anchorScope: "isolated",
    ...viewport,
    children: [
      Scene.Group({ ...viewport, measures: { moved, grip, below: down(grip) }, children: [] }),
      Scene.Rect({ id: "lever", width: 10, height: 10 }),
      Scene.Rect({ id: "badge", at: moved, width: 1, height: 1 }),
      Scene.LinkedPath({
        commands: [
          ["M", grip],
          ["L", down(grip)],
        ],
      }),
    ],
  })
  const scene = Scene.Frame({
    ...viewport,
    root: Scene.Group({
      transform: { scale: 2, origin: "start" },
      children: [Scene.Rect({ id: "lever", width: 20, height: 20 }), isolated],
    }),
  })
  const laid = inspect(scene)
  expect(laid.find((node) => node.id === "badge")?.geometry?.corners[0]).toEqual({ x: 0, y: 10 })
  expect(laid.find((node) => node.points)?.points).toEqual({
    moved: { local: { x: 0, y: 5 }, picture: { x: 0, y: 10 } },
    grip: { local: { x: 5, y: 5 }, picture: { x: 10, y: 10 } },
    below: { local: { x: 5, y: 10 }, picture: { x: 10, y: 20 } },
  })
  expect(laid.find((node) => node.path)?.path?.d).toBe("M 5 5 L 5 10")
})

it("detects a camera framing a target that uses its own frame displacement", () => {
  const node = Scene.Rect({ id: "lever", at: lift(position), width: 20, height: 10 })
  const scene = Scene.Frame({
    ...viewport,
    root: Scene.Group({ framing: { _tag: "Hold", target: Video.ref("lever").box() }, children: [node] }),
  })
  expect(Layout.lay(scene, fonts, sizes).errors.map((error) => error.problem)).toContain("AnchorCycle")
})

it.effect("preserves percentages inside padding, composed offsets and measurements through JSON", () =>
  Effect.gen(function* () {
    const point = { x: "50%", y: "75%" } satisfies Scene.Position
    const moved = Video.offset(lift(point), { space: "picture", x: 10 })
    const Card = Video.view({
      name: "Card",
      view: (h) =>
        h.group.overlap({ padding: { left: 40, top: 20 } }).children(
          h.rect.id("badge").geometry({ at: moved, width: 3, height: 3 }),
          h.path.moveTo(point).lineTo(moved),
          Video.measure(h, { points: { badge: moved } }, (points) =>
            h.rect.geometry({ at: points.badge, width: 1, height: 1 }),
          ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Card, {}, viewport)
    const wire = Schema.fromJsonString(Scene.Frame)
    const laid = inspect(yield* Schema.decodeEffect(wire)(yield* Schema.encodeEffect(wire)(scene)))
    expect(laid.find((node) => node.points)?.points?.badge).toEqual({
      local: { x: 110, y: 75 },
      picture: { x: 150, y: 95 },
    })
    expect(laid.find((node) => node.id === "badge")?.geometry?.corners[0]).toEqual({ x: 150, y: 95 })
    expect(laid.find((node) => node.path)?.path?.d).toBe("M 140 140 L 150 95")
  }).pipe(Effect.provide(services)),
)

it("uses the whole box for a mask and each group's own padding for its contents", () => {
  const stay = Video.offset({ space: "picture", y: 0 })
  const origin = { x: 0, y: 0 }
  const relative = { x: "25%", y: "75%" } satisfies Scene.Position
  const mark = (id: string, point: Scene.Position) =>
    Scene.Rect({ id, at: stay(point), width: 2, height: 2, fill: "white" })
  const scene = Scene.Frame({
    ...viewport,
    root: Scene.Group({
      layout: { direction: "overlap", padding: 20 },
      children: [mark("content", relative)],
      mask: [
        mark("corner", origin),
        mark("relative", relative),
        Scene.LinkedPath({
          commands: [
            ["M", relative],
            ["L", Video.offset(relative, { space: "picture", y: 5 })],
          ],
        }),
        Scene.Group({ ...viewport, layout: { direction: "overlap", padding: 8 }, children: [mark("nested", origin)] }),
      ],
    }),
  })
  const laid = inspect(scene)
  const corner = (id: string) => laid.find((node) => node.id === id)?.geometry?.corners[0]
  expect(corner("corner")).toEqual(origin)
  expect(corner("relative")).toEqual({ x: 60, y: 135 })
  expect(laid.find((node) => node.path)?.path?.d).toBe("M 60 135 L 60 140")
  expect(corner("nested")).toEqual({ x: 8, y: 8 })
  expect(corner("content")).toEqual({ x: 70, y: 125 })
})

it.effect("keeps offsets in the nested film's own pixels before fitting it into a smaller picture", () =>
  Effect.gen(function* () {
    const Inner = Video.view({
      name: "Inner",
      view: (h) =>
        h.group(
          h.rect.id("pin").geometry({ at: lift({ x: 100, y: 85 }), width: 4, height: 4 }),
          Video.measure(h, { points: { hand: lift({ x: 100, y: 85 }) } }, (points) =>
            h.rect.id("hand").geometry({ at: points.hand, width: 2, height: 2 }),
          ),
        ),
    })
    const Outer = Video.view({
      name: "Outer",
      props: Schema.Struct({ clip: Footage.Clip }),
      reads: { time: Video.Time },
      view: (h) =>
        h.group(h.video.clip(h.props.clip, h.reads.time).geometry({ at: { x: 0, y: 0 }, width: 120, height: 90 })),
    })
    const film = Film.make({
      video: { ...viewport, fps: 10 },
      timeline: () =>
        Effect.gen(function* () {
          const nest = yield* Film.nest("detail", Film.shot(Inner, Effect.sleep("1 second")), { size: viewport })
          yield* Film.shot(
            Outer,
            Effect.gen(function* () {
              const clip = yield* Footage.play(nest, { gain: 0 })
              yield* Film.until(clip.end)
              return { clip }
            }),
          )
        }),
    })
    const prepared = yield* Film.prepare(film, undefined)
    const { layout: laid, errors } = yield* Movie.inspect(prepared, Film.FrameIndex.make(0))
    expect(errors).toEqual([])
    for (const id of ["pin", "hand"]) {
      expect(laid.find((item) => item.id === id)?.geometry?.corners[0]).toEqual({ x: 50, y: 20 })
    }
    expect(laid.find((item) => item.points)?.points?.hand?.picture).toEqual({ x: 100, y: 40 })
    const scene = yield* prepared.sceneAt(Film.FrameIndex.make(0))
    const wire = Schema.fromJsonString(Scene.Frame)
    const restored = inspect(yield* Schema.decodeEffect(wire)(yield* Schema.encodeEffect(wire)(scene)))
    expect(restored.find((item) => item.id === "pin")?.geometry?.corners[0]).toEqual({ x: 50, y: 20 })
    expect(restored.find((item) => item.points)?.points?.hand?.picture).toEqual({ x: 100, y: 40 })
  }).pipe(Effect.provide(services)),
)

it("keeps numeric, relative and linked coordinates distinct at compile time", () => {
  const draw = (h: Video.H) => {
    // @ts-expect-error supply at least one axis
    Video.offset(grip, { space: "picture" })
    const mixed = { ...lift(grip), x: 10, y: 20 }
    // @ts-expect-error a frame displacement cannot be a fixed position
    h.rect.geometry({ at: mixed, grow: 2 })
    // @ts-expect-error a referenced point has no numeric coordinates before layout
    Path.moveTo({ ...grip, x: 10, y: 20 })
    // @ts-expect-error a percentage depends on layout
    Path.fromCommands([Path.moveTo({ x: "50%", y: 20 })])
    const invalid = { key: "a", points: { hand: "wrong" } }
    // @ts-expect-error a measured point must be a point
    Video.measure(h, invalid, () => h.rect)
    // @ts-expect-error only a reference moves in its drawing's axes
    Video.offset({ x: 10, y: 20 }, { space: "drawing", x: 4 })
    // @ts-expect-error move in the drawing before moving in the picture
    Video.offset(lift(grip), { space: "drawing", x: 4 })
    // @ts-expect-error a reference's point is moved with Video.offset
    Video.ref("lever").point(center, { offset: { x: 1, y: 0 } })
    const legacy = { region: "picture" as const, offset: { x: 1, y: 0 } }
    // @ts-expect-error even through a variable
    Video.ref("lever").point(center, legacy)
    return Video.measure(h, { key: "controls", points: { grip } }, (points) => {
      // @ts-expect-error only requested points are available
      void points.other
      return h.rect.geometry({ at: points.grip })
    })
  }
  expect(draw).toBeTypeOf("function")
})

it.effect("measures inside the texture before its picture is scaled", () =>
  Effect.gen(function* () {
    const Copy = Pixels.source("PointTexture", { params: Schema.Struct({}), inputs: ["map"], draw: () => {} })
    const Shot = Video.view({
      name: "Texture",
      view: (h) =>
        h.group.style({ transform: { scale: 2 } }).children(
          h.pixels
            .source(Copy.with({}), {
              map: Video.texture(
                { width: 100, height: 120 },
                Video.measure(h, { points: { marker: lift({ x: "50%", y: "50%" }) } }, (points) =>
                  h.rect.geometry({ at: points.marker, width: 1, height: 1 }),
                ),
              ),
            })
            .geometry({ width: 40, height: 60 }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Shot, {}, viewport)
    const marker = inspect(scene).find((node) => node.points)
    expect(marker?.texture?.name).toBe("map")
    expect(marker?.points?.marker).toEqual({ local: { x: 50, y: 15 }, picture: { x: 50, y: 15 } })
  }).pipe(Effect.provide(services)),
)

it("moves in the drawing's axes as it turns, and in the picture's whatever it does", () => {
  const handle = Video.ref("mug").point({ x: "end", y: "center" })
  const mark = (id: string, at: Scene.DrawingPoint) => Scene.Rect({ id, at, width: 1, height: 1 })
  const scene = Scene.Frame({
    ...viewport,
    root: Scene.Group({
      children: [
        Scene.Rect({ id: "mug", at: { x: 100, y: 80 }, width: 20, height: 10, transform: { rotation: 90 } }),
        mark("on", handle),
        mark("drawing", Video.offset(handle, { space: "drawing", x: 4 })),
        mark("picture", Video.offset(handle, { space: "picture", x: 4 })),
        mark("both", pipe(handle, Video.offset({ space: "drawing", x: 4 }), Video.offset({ space: "picture", x: 4 }))),
      ],
    }),
  })
  const laid = inspect(scene)
  const at = (id: string) => {
    const corner = laid.find((node) => node.id === id)?.geometry?.corners[0]
    if (corner === undefined) throw new Error(id)
    return corner
  }
  const on = at("on")
  // Turned a quarter, the mug's own x runs down the picture.
  expect(at("drawing").x).toBeCloseTo(on.x)
  expect(at("drawing").y).toBeCloseTo(on.y + 4)
  expect(at("picture").x).toBeCloseTo(on.x + 4)
  expect(at("picture").y).toBeCloseTo(on.y)
  expect(at("both").x).toBeCloseTo(on.x + 4)
  expect(at("both").y).toBeCloseTo(on.y + 4)
})

it.effect("refuses a point of what the measure draws, whatever an earlier capture measured", () =>
  Effect.gen(function* () {
    const Loop = Video.view({
      name: "Loop",
      props: Schema.Struct({ own: Schema.Boolean }),
      view: (h) =>
        h.group(
          Video.measure(h, { key: "hand", points: { p: h.props.own ? grip : position } }, (points) =>
            h.rect.id("lever").geometry({ at: points.p, width: 4, height: 4 }),
          ),
        ),
    })
    const fresh = yield* Effect.flip(VideoUI.prerender(Loop, { own: true }, viewport))
    const live = yield* VideoUI.mount(Loop, { own: false }, viewport)
    yield* live.capture()
    const after = yield* Effect.flip(live.capture({ props: { own: true } }))
    for (const error of [fresh, after]) {
      expect(error.reason._tag).toBe("FrameLayoutError")
      expect(error.message).toContain("lever")
    }
    expect(after.reason).toMatchObject({ problem: "AnchorCycle" })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it("reports each drawn occurrence of one measuring group", () => {
  const reader = Scene.Group({ width: 20, height: 20, measures: { p: { x: 0, y: 0 } }, children: [] })
  const at = (x: number) => Scene.Group({ width: 40, height: 40, translate: { x, y: 0 }, children: [reader] })
  const scene = Scene.Frame({ ...viewport, root: Scene.Group({ children: [at(0), at(100)] }) })
  const found = inspect(scene).flatMap((node) => (node.points?.p === undefined ? [] : [node.points.p.picture.x]))
  expect(found).toEqual([0, 100])
})
