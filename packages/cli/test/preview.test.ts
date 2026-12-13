import { expect, it } from "@effect/vitest"
import { Console, Effect, Exit, Layer, Schedule, Stream } from "effect"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Skia, Video } from "corte-video"
import { Rasterizer } from "corte-video/Rasterizer"
import { answerOnce, serve } from "../src/preview/server.ts"
import nested from "./fixtures/nest.ts"
import { services } from "../../../tests/support.ts"

const Dot = Video.view({
  name: "Dot",
  reads: { time: Video.Time },
  view: (h) =>
    h.group(
      h.rect.geometry({ at: { x: 0, y: 0 }, width: 64, height: 32 }).style({ fill: "#000000" }),
      h.rect
        .geometry({ at: { x: Video.frame(h.reads.time) * 4, y: 8 }, width: 16, height: 16 })
        .style({ fill: "#DCFF47" }),
    ),
})
const film = Film.make({
  video: { width: 64, height: 32, fps: 10 },
  defaultFont: Assets.font("Inter", inter),
  timeline: () => Film.shot(Dot, Effect.void, { length: "1 second" }),
})
const prepare = Effect.gen(function* () {
  const prepared = yield* Film.prepare(film, undefined)
  const rasterizer = yield* Rasterizer
  const canvas = yield* rasterizer.prepare(prepared.assets)
  return { prepared, canvas }
})

it.live("serves the page, the timeline, frames drawn by the export's rasterizer, and live-reload events", () =>
  Effect.gen(function* () {
    const port = 40_000 + Math.floor(Math.random() * 20_000)
    yield* Effect.forkScoped(serve({ prepare, file: "Dot.ts", port, json: false }))
    const get = (route: string) =>
      Effect.tryPromise(() => fetch(`http://localhost:${port}${route}`)).pipe(
        Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 60 }),
      )
    const page = yield* get("/")
    expect(page.headers.get("content-type")).toContain("text/html")
    expect(yield* Effect.promise(() => page.text())).toContain("corte preview")

    const response = yield* get("/timeline")
    const timeline = yield* Effect.promise(() => response.json())
    expect(timeline).toMatchObject({ file: "Dot.ts", video: { width: 64, height: 32, fps: 10 }, audio: false })

    const half = yield* get("/frame/3?scale=0.5")
    expect(half.headers.get("content-type")).toBe("image/png")
    const png = new Uint8Array(yield* Effect.promise(() => half.arrayBuffer()))
    // A PNG's IHDR says its size: half of 64×32.
    const view = new DataView(png.buffer)
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([32, 16])

    const outside = yield* get("/frame/10")
    expect(outside.status).toBe(500)
    expect(yield* Effect.promise(() => outside.text())).toBe("Frame 10 is outside [0, 10)")

    const events = yield* get("/events")
    const reader = events.body?.getReader()
    const first = yield* Effect.promise(() => reader?.read() ?? Promise.resolve({ value: undefined, done: true }))
    expect(new TextDecoder().decode(first.value)).toContain("event: hello")
    yield* Effect.promise(() => reader?.cancel() ?? Promise.resolve())
  }).pipe(Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))),
)

it.live("serves a film whose only sound comes from a nest at half speed", () =>
  Effect.gen(function* () {
    const port = 40_000 + Math.floor(Math.random() * 20_000)
    const ready = Effect.gen(function* () {
      const prepared = yield* Film.prepare(nested, undefined)
      const canvas = yield* (yield* Rasterizer).prepare(prepared.assets)
      return { prepared, canvas }
    })
    yield* Effect.forkScoped(serve({ prepare: ready, file: "nest.ts", port, json: false }))
    const get = (route: string) =>
      Effect.tryPromise((signal) => fetch(`http://localhost:${port}${route}`, { signal })).pipe(
        Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 60 }),
      )
    const timeline = yield* get("/timeline")
    expect(yield* Effect.tryPromise(() => timeline.json())).toMatchObject({ audio: true })
    const audio = yield* get("/audio.wav")
    expect(audio.headers.get("content-type")).toContain("audio/wav")
    const wav = new DataView(yield* Effect.tryPromise(() => audio.arrayBuffer()))
    const sample = (at: number) => wav.getInt16(44 + at * 4, true)
    expect(sample(48_000 + 30)).toBe(0)
    expect(Math.abs(sample(96_000 + 30))).toBeGreaterThan(100)
    expect(sample(120_000 + 30)).toBe(0)
  }).pipe(Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))),
)

const quiet = () => {}
/** A console that keeps what is logged to stdout, and to stderr. */
const recording = (lines: Array<string>, errors: Array<string> = []): Console.Console => ({
  assert: quiet,
  clear: quiet,
  count: quiet,
  countReset: quiet,
  debug: quiet,
  dir: quiet,
  dirxml: quiet,
  error: (...args) => {
    errors.push(args.map(String).join(" "))
  },
  group: quiet,
  groupCollapsed: quiet,
  groupEnd: quiet,
  info: quiet,
  log: (...args) => {
    lines.push(args.map(String).join(" "))
  },
  table: quiet,
  time: quiet,
  timeEnd: quiet,
  timeLog: quiet,
  trace: quiet,
  warn: quiet,
})

it.live("says where to look only once it listens: a port in use answers nothing on stdout", () =>
  Effect.gen(function* () {
    const port = 40_000 + Math.floor(Math.random() * 20_000)
    yield* Effect.forkScoped(serve({ prepare, file: "Dot.ts", port, json: false }))
    yield* Effect.tryPromise(() => fetch(`http://localhost:${port}/`)).pipe(
      Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 60 }),
    )
    const lines: Array<string> = []
    const second = yield* serve({ prepare, file: "Dot.ts", port, json: true }).pipe(
      Effect.provideService(Console.Console, recording(lines)),
      Effect.exit,
    )
    expect(Exit.isFailure(second)).toBe(true)
    expect(lines).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))),
)

it.effect("answers once across the server's restarts: the first line to stdout, the rest to stderr", () =>
  Effect.gen(function* () {
    const lines: Array<string> = []
    const errors: Array<string> = []
    yield* answerOnce(Stream.make('{"ok":true}', '{"ok":true,"again":1}', '{"ok":true,"again":2}')).pipe(
      Effect.provideService(Console.Console, recording(lines, errors)),
    )
    expect(lines).toEqual(['{"ok":true}'])
    expect(errors).toEqual(['{"ok":true,"again":1}', '{"ok":true,"again":2}'])
  }),
)
