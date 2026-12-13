import { expect, it } from "@effect/vitest"
import { Duration, Effect, Result } from "effect"
import { Camera, Easing, Moment, Scene, Video, VideoUI } from "corte-video"
import * as Inspect from "../src/render/inspect.ts"
import * as Layout from "../src/render/layout.ts"
import { services, skia } from "../../../tests/support.ts"

const viewport = { width: 240, height: 180 }
const frame = (...children: ReadonlyArray<Scene.Node>) => Scene.Frame({ ...viewport, root: Scene.Group({ children }) })
const stage = (target: Scene.FrameTarget, ...children: ReadonlyArray<Scene.Node>) =>
  Scene.Group({ ...viewport, framing: { _tag: "Hold", target }, children })
const asset = Scene.AssetId.make("picture")
const ref = Video.ref("screen")
const image = (fit: Scene.Fit) => Scene.Image({ id: ref.id, width: 100, height: 100, asset, fit })
const sizes = new Map([[asset, { width: 200, height: 100 }]])
const diagonal = ({ corners }: Scene.AnchorBox) =>
  Scene.LinkedPath({
    commands: [
      ["M", corners[0]],
      ["L", corners[2]],
    ],
  })

it.effect("projects source pixels through the picture fit and ancestors for paths without a camera", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const region = ref.region({ left: 60, top: 20, right: 140, bottom: 60 })
    const paths = (fit: Scene.Fit) => {
      const scene = frame(
        Scene.Group({ at: { x: 10, y: 5 }, transform: { scale: 1.5, origin: "start" }, children: [image(fit)] }),
        diagonal(ref.box()),
        diagonal(ref.region()),
        diagonal(region),
      )
      expect(Layout.lay(scene, loaded.fonts, sizes).errors).toEqual([])
      return Inspect.layout(scene, loaded.fonts, sizes).flatMap(({ path }) => (path ? [path.d] : []))
    }
    expect(paths("contain")).toEqual(["M 10 5 L 160 155", "M 10 42.5 L 160 117.5", "M 55 57.5 L 115 87.5"])
    expect(paths("cover")).toEqual(["M 10 5 L 160 155", "M 10 5 L 160 155", "M 25 35 L 145 95"])
    expect(paths("fill")).toEqual(["M 10 5 L 160 155", "M 10 5 L 160 155", "M 55 35 L 115 95"])
  }).pipe(Effect.provide(services)),
)

it.effect("fits a turned, attached target, clips the stage and leaves the outside marker at its own size", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia()
    const Detail = Video.view({
      name: "Detail",
      view: (h) => {
        const dot = Video.ref(h.id("dot"))
        const card = Video.ref(h.id("card"))
        const box = card.box()
        return h.group.style({ fill: "black" }).children(
          h.camera
            .geometry({ at: { x: 10, y: 10 }, width: 120, height: 120 })
            .frame(Camera.fit(box, { padding: 10 }))
            .children(
              h.rect.style({ fill: "blue" }),
              h.rect
                .id(card.id)
                .geometry({ at: dot.point({ x: "center", y: "center" }), width: 20, height: 10 })
                .style({ fill: "white", transform: { rotation: 90 } }),
              h.rect.id(dot.id).geometry({ at: { x: 40, y: 40 }, width: 10, height: 10 }),
            ),
          h.rect.id("marker").geometry({ at: box.corners[0], width: 6, height: 6 }).style({ fill: "red" }),
        )
      },
    })
    const { scene } = yield* VideoUI.prerender(Detail, {}, viewport)
    const laid = Inspect.layout(scene, loaded.fonts, sizes)
    expect(laid.find(({ camera }) => camera)?.camera).toMatchObject({ zoom: 5, center: { x: 55, y: 50 } })
    expect(laid.find(({ id }) => id === "marker")?.place).toEqual({ left: 95, top: 20, right: 101, bottom: 26 })
    const { at } = yield* look(scene)
    expect(at(5, 70)).toEqual([0, 0, 0])
    expect(at(15, 70)).toEqual([0, 0, 255])
    expect(at(70, 70)).toEqual([255, 255, 255])
    expect(at(99, 24)).toEqual([255, 0, 0])
    expect(at(103, 24)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("reads an absolute push across a cut out of order, holds, then pulls back on the local clock", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const wide = Camera.fixed({ left: 0, top: 0, right: 240, bottom: 180 })
    const end = Moment.makeUnsafe("4 seconds")
    const Shot = Video.view({
      name: "Shot",
      reads: { time: Video.Time },
      view: (h) => {
        const card = Video.ref(h.id("card"))
        const plan = Camera.start(wide)
          .to(card.box(), { end, length: "2 seconds" }, { easing: Easing.linear })
          .to(wide, { last: "1 second" })
        return h.camera
          .frame(plan, h.reads.time)
          .children(h.reads.time.age !== 0 && h.rect.id(card.id).geometry({ width: 60, height: 45 }))
      },
    })
    const sample = Effect.fnUntraced(function* (at: number, age: number) {
      const now = Video.makeNow({ age, fps: 30, length: "6 seconds", at: Moment.makeUnsafe(Duration.seconds(at)) })
      const { scene } = yield* VideoUI.prerender(Shot, {}, viewport, { shared: [[Video.Time, now]] })
      expect(Layout.lay(scene, loaded.fonts, sizes).errors).toEqual([])
      return Inspect.layout(scene, loaded.fonts, sizes).find(({ camera }) => camera)?.camera
    })
    expect((yield* sample(4, 2))?.zoom).toBe(4)
    expect((yield* sample(2, 0))?.zoom).toBe(1)
    const middle = yield* sample(3, 3)
    expect(middle).toMatchObject({ center: { x: 75, y: 56.25 }, zoom: 2 })
    expect(yield* sample(3, 1)).toEqual(middle)
    expect((yield* sample(7, 5))?.zoom).toBe(4)
    expect((yield* sample(7.5, 5.5))?.zoom).toBeCloseTo(2)
    expect((yield* sample(8, 6))?.zoom).toBe(1)
  }).pipe(Effect.provide(services)),
)

it.effect("tracks a moving subject on screen in both directions, independently of zoom and margins", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const wide = Camera.fit(Camera.fixed({ left: 0, top: 0, right: 220, bottom: 180 }), { padding: { right: 20 } })
    const delayed = Easing.piecewise([
      [0, 0],
      [0.5, 0],
      [1, 1],
    ])
    const Shot = Video.view({
      name: "Track",
      reads: { time: Video.Time },
      view: (h) => {
        const card = Video.ref(h.id("card"))
        const detail = Camera.fit(card.box(), { padding: { left: 40, bottom: 60 } })
        const plan = Camera.start(wide)
          .to(detail, { length: "2 seconds" }, { anchor: "to", easing: { pan: Easing.linear, zoom: delayed } })
          .to(wide, { last: "2 seconds" }, { anchor: "from", easing: Easing.linear })
        return h.group(
          h.camera
            .frame(plan, h.reads.time)
            .children(h.rect.id(card.id).geometry({ at: { x: h.reads.time.age * 10, y: 15 }, width: 50, height: 30 })),
          h.rect.id("center").geometry({ at: card.point({ x: "center", y: "center" }), width: 1, height: 1 }),
        )
      },
    })
    const sample = Effect.fnUntraced(function* (age: number) {
      const now = Video.makeNow({ age, fps: 30, length: "4 seconds" })
      const { scene } = yield* VideoUI.prerender(Shot, {}, viewport, { shared: [[Video.Time, now]] })
      const layout = Inspect.layout(scene, loaded.fonts, sizes)
      const marker = layout.find(({ id }) => id === "center")?.place
      return { x: marker?.left, y: marker?.top, zoom: layout.find(({ camera }) => camera)?.camera?.zoom }
    })
    // In the wide view the center is (25 + 10 * age, 30); framed, it is (140, 60).
    expect(yield* sample(3)).toEqual({ x: 97.5, y: 45, zoom: 2 })
    expect(yield* sample(0)).toEqual({ x: 25, y: 30, zoom: 1 })
    expect(yield* sample(1)).toEqual({ x: 87.5, y: 45, zoom: 1 })
    expect(yield* sample(2)).toEqual({ x: 140, y: 60, zoom: 4 })
    expect(yield* sample(1.5)).toEqual({ x: 115, y: 52.5, zoom: 2 })
    expect(yield* sample(4)).toEqual({ x: 65, y: 30, zoom: 1 })
  }).pipe(Effect.provide(services)),
)

it.effect("lets either curve overshoot and keeps equal-scale moves at constant zoom", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const wide = Camera.fixed({ left: 0, top: 0, right: 240, bottom: 180 })
    const close = Camera.fixed({ left: 0, top: 0, right: 60, bottom: 45 })
    const next = Camera.fixed({ left: 240, top: 0, right: 300, bottom: 45 })
    const past = Easing.piecewise([
      [0, 0],
      [0.5, 1.5],
      [1, 1],
    ])
    const push = Camera.start(wide).to(close, { length: "1 second" }, { easing: { pan: Easing.linear, zoom: past } })
    const slide = Camera.start(close).to(next, { length: "1 second" }, { anchor: "from", easing: past })
    const Shot = Video.view({
      name: "Overshoot",
      view: (h) => {
        const now = Video.makeNow({ age: 0.5, fps: 30, length: "1 second" })
        return h.group(h.camera.frame(push, now).children(h.rect), h.camera.frame(slide, now).children(h.rect))
      },
    })
    const { scene } = yield* VideoUI.prerender(Shot, {}, viewport)
    const cameras = Inspect.layout(scene, loaded.fonts, sizes).flatMap(({ camera }) => (camera ? [camera] : []))
    expect(cameras).toMatchObject([
      { center: { x: 75, y: 56.25 }, zoom: 8 },
      { center: { x: 390, y: 22.5 }, zoom: 4 },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("matches a region across two recordings and resolves independent cameras on the same frame", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const half = (id: string, top: number, x: number) => {
      const region = Video.ref(id).region({ left: 54, top, right: 1314, bottom: top + 32 })
      const screen = Scene.Image({ id, asset, ...viewport })
      return [Scene.Group({ at: { x, y: 0 }, ...viewport, children: [stage(region, screen)] }), diagonal(region)]
    }
    const scene = Scene.Frame({
      width: 480,
      height: 180,
      root: Scene.Group({ children: [...half("a", 561, 0), ...half("b", 57, 240)] }),
    })
    const laid = Inspect.layout(scene, loaded.fonts, new Map([[asset, { width: 2560, height: 1440 }]]))
    const zooms = laid.flatMap(({ camera }) => (camera ? [camera.zoom] : []))
    expect(zooms).toHaveLength(2)
    expect(zooms[0]).toBe(zooms[1])
    const lines = laid.flatMap(({ path }) => (path ? [path.d.split(" ").map(Number)] : []))
    expect(lines).toHaveLength(2)
    for (const [index, line] of lines.entries()) {
      expect(line[1]).toBeCloseTo(index * 240)
      expect(line[4]).toBeCloseTo((index + 1) * 240)
      expect(line[2]).toBeCloseTo(90 - (16 * 240) / 1260)
      expect(line[5]).toBeCloseTo(90 + (16 * 240) / 1260)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("reserves a lower third and follows a source point only when the camera follows the image", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const rect = { left: 50, top: 25, right: 150, bottom: 75 }
    const center = ref.point({ x: "center", y: "center" }, { region: rect })
    const marker = Scene.Rect({ id: "marker", at: center, width: 4, height: 4 })
    const position = (x: number, follow: boolean) => {
      const subject = follow ? ref.region(rect) : Camera.fixed({ left: 25, top: 25, right: 75, bottom: 75 })
      const camera = Camera.fit(subject, { padding: { x: 10, bottom: 60 } })
      const scene = frame(marker, stage(camera, { ...image("fill"), translate: { x, y: 0 } }))
      const layout = Layout.lay(scene, loaded.fonts, sizes)
      expect(layout.errors).toEqual([])
      return layout.boxes.get(marker)
    }
    expect(position(0, false)).toMatchObject({ x: 120, y: 60 })
    expect(position(10, false)).toMatchObject({ x: 144, y: 60 })
    expect(position(10, true)).toMatchObject({ x: 120, y: 60 })
  }).pipe(Effect.provide(services)),
)

it.effect("names missing, ambiguous, cropped, cyclic and impossible camera targets", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const problem = (...children: ReadonlyArray<Scene.Node>) =>
      Layout.lay(frame(...children), loaded.fonts, sizes).errors.map(({ problem }) => problem)
    const region = ref.region({ left: 0, top: 0, right: 90, bottom: 40 })
    expect(problem(stage(region))).toEqual(["MissingAnchor"])
    expect(problem(stage(region, image("cover"), image("fill")))).toEqual(["DuplicateAnchor"])
    expect(problem(stage(region, image("cover")))).toEqual(["UnavailableRegion"])
    expect(problem(stage(region, Scene.Rect({ id: ref.id })))).toEqual(["UnavailableRegion"])
    expect(problem(stage(ref.box()), image("fill"))).toEqual(["InvalidFraming"])
    expect(problem(stage(Camera.fit(region, { padding: 90 }), image("fill")))).toEqual(["InvalidFraming"])
    const outside = Video.ref("outside")
    expect(
      problem(
        stage(ref.box(), Scene.Rect({ id: ref.id, width: 10, height: 10, at: outside.box().corners[0] })),
        Scene.Rect({ id: outside.id, width: 10, height: 10 }),
      ),
    ).toEqual(["AnchorCycle"])
  }).pipe(Effect.provide(services)),
)

it.effect("rejects overlapping moves even before the first one starts", () =>
  Effect.gen(function* () {
    const Bad = Video.view({
      name: "Bad",
      view: (h) => {
        const target = ref.box()
        const plan = Camera.start(target)
          .to(target, { start: "1 second", length: "2 seconds" })
          .to(target, { last: "2 seconds" })
        return h.camera.frame(plan, Video.makeNow({ age: 0, length: "4 seconds", fps: 30 })).children(h.rect.id(ref.id))
      },
    })
    const error = yield* Effect.flip(VideoUI.prerender(Bad, {}, viewport))
    expect(error.message).toContain("moves 1 and 2 overlap")
  }).pipe(Effect.provide(services)),
)

function framingContracts(h: Video.H, now: Video.Now) {
  const target = ref.box()
  const hold = { _tag: "Hold", target } as const
  // @ts-expect-error A target by itself cannot describe a move.
  h.camera.frame({ ...target, _tag: "Move" })
  // @ts-expect-error Put the padding on the target, not on the sampled framing.
  h.camera.frame({ ...hold, padding: 48 })
  // @ts-expect-error A sampling failure must explain what went wrong.
  h.camera.frame({ sample: () => Result.fail(1) }, now)
  // @ts-expect-error A sampler needs a clock.
  h.camera.frame({ sample: () => Result.succeed(hold) })
}
void framingContracts

it.effect("asks only for the current framing and reports a sampler's failure", () =>
  Effect.gen(function* () {
    const target = { fixed: { left: 0, top: 0, right: 240, bottom: 180 } }
    const source = {
      sample: (now: Video.Now): Result.Result<Scene.Framing, { readonly message: string }> =>
        now.age < 1 ? Result.succeed({ _tag: "Hold", target }) : Result.fail({ message: "Subject left the shot" }),
    }
    const shot = (age: number) =>
      Video.view({
        name: "Follow",
        view: (h) => h.camera.frame(source, Video.makeNow({ age, fps: 30, length: "2 seconds" })).children(h.rect),
      })
    const { scene } = yield* VideoUI.prerender(shot(0), {}, viewport)
    expect(scene.root.children[0]).toMatchObject({ framing: { _tag: "Hold", target } })
    const error = yield* Effect.flip(VideoUI.prerender(shot(1), {}, viewport))
    expect(error.message).toContain("Subject left the shot")
  }),
)

it.effect("draws the same framing from a checked sample and a plan", () =>
  Effect.gen(function* () {
    const wide = Camera.fixed({ left: 0, top: 0, right: 240, bottom: 180 })
    const close = Camera.fixed({ left: 0, top: 0, right: 60, bottom: 45 })
    const plan = Camera.start(wide).to(close, { length: "1 second" })
    for (const age of [0, 0.5, 1]) {
      const now = Video.makeNow({ age, fps: 30, length: "2 seconds" })
      const sample = Result.getOrThrow(plan.sample(now))
      const shot = (checked: boolean) =>
        Video.view({
          name: "Sample",
          view: (h) =>
            (checked ? h.camera.frame(sample) : h.camera.frame(plan, now)).children(h.rect.style({ fill: "red" })),
        })
      const direct = yield* VideoUI.prerender(shot(true), {}, viewport)
      const automatic = yield* VideoUI.prerender(shot(false), {}, viewport)
      expect(direct.scene).toEqual(automatic.scene)
    }
  }),
)
