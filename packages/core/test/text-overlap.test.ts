import { vi } from "vitest"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie, Scene, Transition, Video } from "corte-video"
import { Mono, services, skiaOver } from "../../../tests/support.ts"

const video = { width: 640, height: 240, fps: 24 }
const style = { fontSize: 50, fill: "#ffffff" }
const First = Video.view({
  name: "First",
  view: (h) =>
    h.label
      .geometry({ at: { x: 135, y: 90 } })
      .style(style)
      .children("corte"),
})
const Second = Video.view({
  name: "Second",
  reads: { time: Video.Time },
  view: (h) => {
    const frame = Video.frame(h.reads.time)
    const scale = (frame >= 4 && frame <= 7) || frame === 10 ? 1.8 : 1
    return h.label
      .geometry({ at: { x: 295, y: 90 } })
      .style({ ...style, transform: { scale, origin: "center" } })
      .children("video")
  },
})
const Title = Video.view({ name: "Title", view: (h) => h.group(First(h, {}), Second(h, {})) })
const prepare = Film.prepare(
  Film.make({ video, defaultFont: Mono, timeline: () => Film.shot(Title, Effect.sleep("500 millis")) }),
)

it.effect("checks moving lettering on every selected frame and reports each continuous interval", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare
    const report = yield* Movie.check(prepared)
    expect(report.errors).toEqual([])
    const pair = {
      code: "text_overlap",
      shot: "Title",
      severity: "warning",
      node: "r.0",
      text: "corte",
      view: "First",
      other: { node: "r.1", text: "video", view: "Second" },
    }
    expect(report.warnings).toMatchObject([
      { ...pair, firstFrame: 4, lastFrame: 7, frames: 4 },
      { ...pair, firstFrame: 10, lastFrame: 10, frames: 1 },
    ])
    const range = yield* Movie.check(prepared, { span: { startFrame: 6, durationInFrames: 3 } })
    expect(range.warnings).toMatchObject([{ ...pair, firstFrame: 6, lastFrame: 7, frames: 2 }])
    const scene = yield* prepared.sceneAt(Film.FrameIndex.make(4))
    const { look } = yield* skiaOver(prepared.assets)
    const alone = (child: Scene.Node) => look({ ...scene, root: Scene.Group({ children: [child] }) })
    const [one, two] = scene.root.children
    if (!one || !two) return expect.unreachable()
    const a = yield* alone(one)
    const b = yield* alone(two)
    const xs: Array<number> = []
    const ys: Array<number> = []
    for (let i = 0; i < video.width * video.height; i++) {
      if (a.pixels[4 * i + 3] && b.pixels[4 * i + 3]) {
        xs.push(i % video.width)
        ys.push(Math.floor(i / video.width))
      }
    }
    expect(xs.length).toBeGreaterThan(0)
    expect(report.warnings[0]).toMatchObject({
      box: { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs) + 1, bottom: Math.max(...ys) + 1 },
    })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("an intentional crossfade only permits overlaps across that group's children", () =>
  Effect.gen(function* () {
    const Card = Video.view({
      name: "Card",
      view: (h) => {
        const text = (word: string) => h.label.style(style).children(word)
        const group = h.group.allowTextOverlap(true)
        return h.group(
          group.children(group.allowTextOverlap(false).children(text("ONE"), text("TWO")), text("NEW")),
          text("TOP"),
        )
      },
    })
    const prepared = yield* Film.prepare(
      Film.make({ video, defaultFont: Mono, timeline: () => Film.shot(Card, Effect.sleep("100 millis")) }),
    )
    const result = yield* Movie.check(prepared)
    expect(result.errors).toEqual([])
    expect(
      result.warnings.flatMap((w) => (w.code === "text_overlap" ? [w.text + "-" + w.other.text] : [])).sort(),
    ).toEqual(["NEW-TOP", "ONE-TOP", "ONE-TWO", "TWO-TOP"])
  }).pipe(Effect.provide(services)),
)

it.effect("a built-in fade allows overlaps between shots and still checks each shot during the blend", () =>
  Effect.gen(function* () {
    const Before = Video.view({
      name: "Before",
      view: (h) => h.group(h.label.style(style).children("ONE"), h.label.style(style).children("TWO")),
    })
    const After = Video.view({ name: "After", view: (h) => h.label.style(style).children("NEW") })
    const prepared = yield* Film.prepare(
      Film.make({
        video,
        defaultFont: Mono,
        timeline: () =>
          Effect.gen(function* () {
            yield* Film.shot(Before, { length: "1 second" })
            yield* Film.shot(After, { length: "1 second", transition: Transition.fade("250 millis") })
          }),
      }),
    )
    const report = yield* Movie.check(prepared)
    expect(report.errors).toEqual([])
    const blend = report.warnings.filter((w) => w.code === "text_overlap" && w.shot === undefined)
    expect(blend).toMatchObject([{ code: "text_overlap", text: "ONE", other: { text: "TWO" }, frames: 6 }])
  }).pipe(Effect.provide(services)),
)

it.effect("tests actual ink, including span motion, transparent paint, masks and separate texture spaces", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare
    const check = (children: ReadonlyArray<Scene.Node>) =>
      Movie.check(
        { ...prepared, sceneAt: () => Effect.succeed(Scene.Frame({ ...video, root: Scene.Group({ children }) })) },
        { span: { startFrame: 0, durationInFrames: 1 } },
      )
    const title = Scene.Text({ ...style, text: "A     A" })
    const center = Scene.Text({ ...style, text: "A", at: { x: 90, y: 0 } })
    const hidden = Scene.Text({ ...style, text: "A", fill: "#ffffff00" })
    const mask = Scene.Group({ mask: [center], children: [title] })
    const result = yield* check([title, center, hidden, mask])
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([])
    const moved = Scene.Text({ ...style, text: "A", runs: [{ text: "A", translate: { x: 90, y: 0 } }] })
    expect((yield* check([moved, center])).warnings).toMatchObject([
      { code: "text_overlap", node: "r.0", other: { node: "r.1" } },
    ])
    // Identical glyphs revealed by disjoint paths. Their clip bounds overlap.
    const left = Scene.Group({ clip: { d: "M0 0 H210 L0 70 Z" }, children: [title] })
    const right = Scene.Group({ clip: { d: "M210 70 H12 L210 4 Z" }, children: [title] })
    const clipped = yield* check([left, right])
    expect(clipped.errors).toEqual([])
    expect(clipped.warnings).toEqual([])
    const onPath = Scene.TextPath({ ...style, text: "CURVE", path: { d: "M0 80 H300" } })
    expect((yield* check([onPath, onPath])).warnings).toMatchObject([{ code: "text_overlap", text: "CURVE" }])
    const tiled = Scene.Text({
      ...style,
      text: "A",
      fill: Scene.Paint.Pattern({
        width: 8,
        height: 8,
        children: [Scene.Rect({ width: 8, height: 8, fill: "#000000" })],
      }),
    })
    const patterned = yield* check([tiled, title])
    expect(patterned.errors).toEqual([])
    expect(patterned.warnings).toMatchObject([{ code: "text_overlap", text: "A" }])
    // The first and last letter land in different native scratch tiles.
    const wide = Scene.Text({ ...style, text: "A                  A" })
    const warning = (yield* check([wide, wide])).warnings[0]
    if (warning?.code !== "text_overlap") return expect.unreachable()
    expect(warning.box.left).toBeLessThan(30)
    expect(warning.box.right).toBeGreaterThan(570)
    const source = Scene.Pixels({
      source: "source",
      inputs: [
        { name: "a", width: 240, height: 120, children: [title, title] },
        { name: "b", width: 240, height: 120, children: [title] },
      ],
    })
    expect((yield* check([title, source])).warnings).toMatchObject([{ code: "text_overlap", texture: { name: "a" } }])
  }).pipe(Effect.provide(services)),
)

// A built CLI and a film importing the checkout use different copies of the library.
it.effect("keeps the font engine and the views when another copy checks the film", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare
    vi.resetModules()
    const other = yield* Effect.tryPromise(() => import("corte-video/Movie"))
    expect(other.check).not.toBe(Movie.check)
    const report = yield* other.check(prepared, { span: { startFrame: 6, durationInFrames: 3 } })
    expect(report.warnings).toMatchObject([
      { code: "text_overlap", view: "First", other: { view: "Second" }, firstFrame: 6, lastFrame: 7, frames: 2 },
    ])
  }).pipe(Effect.provide(services)),
)
