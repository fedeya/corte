import { expect, it } from "@effect/vitest"
import { Cause, Effect } from "effect"
import { Film, Movie, Scene, Video } from "corte-video"
import * as Direct from "corte-video/Movie"
import { Inter, services, skiaOver } from "../../../tests/support.ts"

const Intro = Video.view({
  name: "Intro",
  view: (h) => h.rect.geometry({ width: 60, height: 20 }).style({ fill: "#ffffff" }),
})

const Card = Video.view({
  name: "Card",
  reads: { time: Video.Time },
  view: (h) => {
    const frame = Video.frame(h.reads.time)
    if (frame === 4) throw new Error("No title")
    return h.group(
      h.label
        .geometry({ at: { x: 30, y: 40 }, maxWidth: 65 })
        .style({ fontSize: 16, fill: "#ffffff" })
        .children(frame === 2 || frame === 6 ? "UnbreakableLongTitle" : "Title"),
      h.label
        .geometry({ at: { x: 3, y: 80 }, anchor: { y: "baseline" } })
        .style({ fontSize: 14, fill: "#ffffff" })
        .children("Caption"),
    )
  },
})

const prepare = Film.prepare(
  Film.make({
    video: { width: 240, height: 120, fps: 10 },
    defaultFont: Inter,
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Intro, Effect.sleep("1 second"))
        yield* Film.shot(Card, Effect.sleep("1 second"))
      }),
  }),
)

it.effect("reports each asset once per frame, including textures and the contents of a nested picture", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare
    const size = { width: 12, height: 12 }
    const image = (name: string) => Scene.Image({ asset: Scene.AssetId.make(name), ...size })
    const root = Scene.Group({
      fill: Scene.Paint.Pattern({ ...size, children: [image("tile")] }),
      mask: [image("mask")],
      children: [
        Scene.Instances({
          inputs: [{ name: "badge", children: [image("badge")] }],
          placements: [{ x: 6, y: 6, variant: "badge" }],
        }),
        Scene.Pixels({ source: "screen", inputs: [{ name: "map", ...size, children: [image("map")] }] }),
        Scene.Group({
          nestedPicture: { ...size, fit: "fill", reference: { asset: Scene.AssetId.make("inset"), time: 0 } },
          children: [Scene.Video({ asset: Scene.AssetId.make("clip"), time: 0 }), image("tile")],
        }),
      ],
    })
    const scene = Scene.Frame({ width: 240, height: 120, root })
    const report = yield* Movie.check(
      { ...prepared, sceneAt: () => Effect.succeed(scene) },
      { span: { startFrame: 0, durationInFrames: 2 } },
    )
    expect(report.errors.flatMap((e) => (e.code === "undeclared_asset" ? [[e.kind, e.key, e.frames]] : []))).toEqual([
      ["image", "tile", 2],
      ["image", "mask", 2],
      ["image", "badge", 2],
      ["source", "screen", 2],
      ["image", "map", 2],
      ["video", "clip", 2],
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("groups repeated errors across gaps and keeps checking after a frame fails", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare
    const report = yield* Movie.check(prepared)
    expect(report.startFrame).toBe(0)
    expect(report.durationInFrames).toBe(20)
    expect(report.errors).toHaveLength(2)
    const title = report.errors.find((error) => error.code === "text_overflow")
    expect(title).toMatchObject({
      shot: "Card",
      text: "UnbreakableLongTitle",
      firstFrame: 12,
      lastFrame: 16,
      frames: 2,
    })
    const failed = report.errors.find((error) => error.code === "frame_failed")
    expect(failed?.firstFrame).toBe(14)
    if (failed === undefined) return expect.unreachable()
    expect(Cause.pretty(failed.cause)).toContain("No title")
    expect(report.warnings).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("checks a shot-relative span, reports film frames and separates warnings from errors", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare
    const span = { startFrame: 7, durationInFrames: 3 }
    const report = yield* Direct.check(prepared, { shot: "Card", span, safeArea: 0.05 })
    expect(report).toMatchObject({
      startFrame: 17,
      durationInFrames: 3,
      errors: [],
      warnings: [
        {
          code: "text_off_safe_area",
          shot: "Card",
          text: "Caption",
          firstFrame: 17,
          lastFrame: 19,
          frames: 3,
          within: { left: 12 },
        },
      ],
    })
    expect(
      yield* Movie.check(prepared, { span: report, safeArea: { left: 0.05, top: 0, right: 0, bottom: 0 } }),
    ).toEqual({
      ...report,
      warnings: [
        expect.objectContaining({ code: "text_off_safe_area", within: { left: 12, top: 0, right: 240, bottom: 120 } }),
      ],
    })
  }).pipe(Effect.provide(services)),
)

it.effect("rejects invalid margins and selections before checking a frame", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare
    const onProgress = () => Effect.die("unexpected check")
    for (const safeArea of [Number.NaN, -0.01, 0.46, { top: 0, right: 0, bottom: 0, left: Infinity }]) {
      const bad = yield* Effect.flip(Movie.check(prepared, { safeArea, onProgress }))
      expect(bad._tag).toBe("SchemaError")
    }
    const bad = yield* Effect.flip(Movie.check(prepared, { shot: "Missing", onProgress }))
    expect(bad).toMatchObject({ _tag: "FrameError", reason: { _tag: "UnknownShotError" } })
    const clean = yield* Movie.check(prepared, { shot: "Intro" })
    expect(clean).toEqual({ startFrame: 0, durationInFrames: 10, errors: [], warnings: [] })
  }).pipe(Effect.provide(services)),
)

it.effect("propagates progress failures separately from errors in a frame", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare
    const stopped = yield* Effect.flip(
      Movie.check(prepared, { onProgress: (done) => (done === 1 ? Effect.fail("stop") : Effect.void) }),
    )
    expect(stopped).toBe("stop")
  }).pipe(Effect.provide(services)),
)

it.effect("checks the lettering at the frame edge against a render with room above it", () =>
  Effect.gen(function* () {
    for (const [value, stroked, cut] of [
      ["8888", false, false],
      ["ÁÉ", false, true],
      ["8888", true, true],
    ] as const) {
      const Card = Video.view({
        name: "Card",
        reads: { time: Video.Time },
        view: (h) =>
          h.label
            .geometry({ at: { x: 20, y: Video.frame(h.reads.time) === 0 ? 20 : 60 }, anchor: { y: "baseline" } })
            .style({ fontSize: 24, fill: "#FFFFFF", ...(stroked ? { stroke: { width: 10, paint: "#FFFFFF" } } : {}) })
            .children(value),
      })
      const prepared = yield* Film.prepare(
        Film.make({
          video: { width: 240, height: 120, fps: 10 },
          defaultFont: Inter,
          timeline: () => Film.shot(Card, Effect.sleep("0.2 seconds")),
        }),
      )
      const { look } = yield* skiaOver(prepared.assets)
      const reference = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(1)))
      const top = reference.inkRows()[0]
      if (top === undefined) return expect.unreachable()
      const clipped = top < 40
      expect(clipped).toBe(cut)
      // Hold the same lettering for a shot of its own, with no moving entrance.
      const still = yield* Film.prepare(
        Film.make({
          video: { width: 240, height: 120, fps: 10 },
          defaultFont: Inter,
          timeline: () => Film.shot(Card, Effect.sleep("0.1 seconds")),
        }),
      )
      const report = yield* Movie.check(still)
      expect(report.warnings.map(({ code }) => code)).toEqual(clipped ? ["text_off_frame"] : [])
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("checking one frame sees a hold on either side and ignores neighboring failures and moving spans", () =>
  Effect.gen(function* () {
    const Edge = Video.view({
      name: "Edge",
      reads: { time: Video.Time },
      view: (h) => {
        const frame = Video.frame(h.reads.time)
        if (frame === 3) throw new Error("neighbor")
        return h.label
          .geometry({ at: { x: 20, y: 50 } })
          .style({ fontSize: 24, fill: "#FFFFFF" })
          .children(h.span.style({ translate: { x: frame === 0 ? -35 : -30, y: 0 } }).children("Caption"))
      },
    })
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: 240, height: 120, fps: 10 },
        defaultFont: Inter,
        timeline: () => Film.shot(Edge, Effect.sleep("0.4 seconds")),
      }),
    )
    expect((yield* Movie.check(prepared)).warnings).toMatchObject([
      { code: "text_off_frame", firstFrame: 1, lastFrame: 2, frames: 2 },
    ])
    for (const startFrame of [0, 1, 2]) {
      const report = yield* Movie.check(prepared, { span: { startFrame, durationInFrames: 1 } })
      expect(report.errors).toEqual([])
      expect(report.warnings).toMatchObject(
        startFrame === 0 ? [] : [{ code: "text_off_frame", firstFrame: startFrame, lastFrame: startFrame, frames: 1 }],
      )
    }
  }).pipe(Effect.provide(services)),
)

it.effect("warns for paint without size, keeping the affected axes separate across frames", () =>
  Effect.gen(function* () {
    const Panel = Video.view({
      name: "Panel",
      reads: { time: Video.Time },
      view: (h) => {
        const frame = Video.frame(h.reads.time)
        const red = h.group.style({ fill: "#ff0000" })
        const panel =
          frame === 0
            ? red
            : frame === 1
              ? red.geometry({ width: 0 })
              : frame === 2
                ? red.geometry({ height: 0 })
                : red.geometry({ width: 0, height: 12 })
        return h.group.children(
          panel,
          h.group(),
          h.group.style({ fill: "#ffffff", fillOpacity: 0 }),
          h.rect.geometry({ width: frame * 10, height: 12 }).style({ fill: "#ffffff" }),
        )
      },
    })
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: 192, height: 108, fps: 10 },
        timeline: () => Film.shot(Panel, Effect.sleep("400 millis")),
      }),
    )
    const inspection = yield* Movie.inspect(prepared, Film.FrameIndex.make(0))
    expect(inspection.findings).toMatchObject([{ kind: "missingSize", axis: "both", node: "r.0" }])
    const report = yield* Movie.check(prepared)
    expect(report.errors).toEqual([])
    expect(report.warnings).toMatchObject([
      {
        code: "layout_missing_size",
        axis: "both",
        firstFrame: 0,
        frames: 1,
        node: "r.0",
        message: expect.stringContaining('.geometry({ width: "fill", height: "fill" })'),
      },
      { code: "layout_missing_size", axis: "height", firstFrame: 1, frames: 1, node: "r.0" },
      { code: "layout_missing_size", axis: "width", firstFrame: 2, frames: 1, node: "r.0" },
    ])
  }).pipe(Effect.provide(services)),
)
