import { expect, it } from "@effect/vitest"
import { Cause, Effect } from "effect"
import { Film, Movie, Video } from "corte-video"
import * as Direct from "corte-video/Movie"
import { Inter, services } from "../../../tests/support.ts"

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
