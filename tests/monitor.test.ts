import { Worker } from "node:worker_threads"
import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, Console, Effect, Sink, Stdio, Stream } from "effect"
import * as Monitor from "../packages/cli/src/monitor.ts"
import * as Painter from "../packages/cli/src/painter.ts"
import * as Screen from "../packages/cli/src/screen.ts"

const ink: Screen.Ink = { color: true, depth: "truecolor" }
const plain: Screen.Ink = { color: false }

// A 16×9 picture, a gradient from red to blue.
const picture = (width = 16, height = 9): Screen.Picture => {
  const rgba = new Uint8Array(width * height * 4)
  for (let at = 0; at < width * height; at++) {
    const x = at % width
    rgba[at * 4] = Math.round((255 * (width - 1 - x)) / (width - 1))
    rgba[at * 4 + 2] = Math.round((255 * x) / (width - 1))
    rgba[at * 4 + 3] = 255
  }
  return { width, height, rgba, transparent: false }
}

const renderOf = (lanes: number, count = 240): Screen.Render => {
  const shares = Array.from({ length: lanes }, (_, index) => ({
    from: Math.floor((count * index) / lanes),
    to: Math.floor((count * (index + 1)) / lanes),
  }))
  const render: Screen.Render = {
    file: "examples/turbina/Turbina.ts",
    scene: undefined,
    width: 1920,
    height: 1080,
    fps: 30,
    how: "resvg · 16 at once",
    offset: 0,
    count,
    shots: [
      { name: "Avance", from: 0, to: 20 },
      { name: "Pampas con un nombre muy largo que no entra", from: 20, to: 150 },
      { name: "Spot", from: 150, to: count },
    ],
    lanes: shares.map((share) => ({ ...share, done: 30, head: share.from + 29, picture: picture() })),
    colors: new Int32Array(count).fill(-1).map((_, index) => (index % 7 === 0 ? -1 : 0x33_66_99)),
    startedAt: 0,
    stamps: [900, 950, 1000],
    speeds: [10, 20, 15, 30],
    sceneMs: 120,
    rasterMs: 2400,
    phase: undefined,
    memory: 812,
  }
  return render
}

describe("the render monitor", () => {
  it("never draws a line wider than the terminal, nor more lines than it has", () => {
    for (const lanes of [1, 2, 4, 8]) {
      for (const [columns, rows] of [
        [40, 12],
        [80, 24],
        [120, 40],
        [200, 60],
        [300, 90],
      ] as const) {
        for (const shown of [ink, plain]) {
          const lines = Screen.monitor(shown, renderOf(lanes), 1000, columns, rows)
          expect(lines.length).toBeLessThan(rows)
          for (const line of lines) expect(Screen.width(line)).toBeLessThan(columns)
        }
      }
    }
  })

  it("shows the frame, the shot it's in and the timecode, in words a person reads", () => {
    const text = Screen.monitor(plain, renderOf(1), 1000, 140, 50).join("\n")
    expect(text).toContain("30/240")
    expect(text).toContain("00:00:00:29")
    expect(text).toContain("Pampas")
    expect(text).toContain("Turbina.ts")
  })

  it("leaves a card no wider than the terminal, with the file and where the time went", () => {
    const written: Screen.Written = {
      output: "/tmp/out/film.mp4",
      shown: "out/film.mp4",
      url: "file:///tmp/out/film.mp4",
      size: 11_500_000,
      milliseconds: 26_900,
      prepareMs: 2740,
      sceneMs: 2320,
      rasterMs: 326_000,
      ffmpeg: { cpuSeconds: 11.4, wallSeconds: 24 },
      processes: 1,
      memory: 3037,
    }
    for (const columns of [40, 100, 200]) {
      const lines = Screen.card(ink, renderOf(1), written, columns)
      for (const line of lines) expect(Screen.width(line)).toBeLessThan(columns)
    }
    const text = Screen.card(plain, renderOf(1), written, 120).join("\n")
    expect(text).toContain("wrote out/film.mp4")
    expect(text).toContain("11.5 MB")
    expect(text).toContain("prepare 2.74s")
  })

  it("tiles four 16:9 pictures two by two where that makes them largest", () => {
    expect(Screen.grid(4, 78, 22, 9 / 16)).toEqual({ perRow: 2, width: 36, height: 10 })
    expect(Screen.grid(2, 120, 20, 9 / 16).perRow).toBe(2)
  })

  it("draws a picture in half blocks, its colours from the pixels under each cell", () => {
    const [line] = Screen.viewport(ink, picture(), 4, 1)
    expect(Screen.width(line ?? "")).toBe(4)
    // Its left is red, its right blue.
    expect(line?.startsWith("\u001b[38;2;2")).toBe(true)
  })

  it("writes timecodes at the film's rate", () => {
    expect(Screen.timecode(0, 30)).toBe("00:00:00:00")
    expect(Screen.timecode(3 * 3600 * 30 + 61 * 30 + 29, 30)).toBe("03:01:01:29")
    expect(Screen.timecode(48, 24)).toBe("00:00:02:00")
  })
})

describe("a render's parts", () => {
  it("tell their parent each frame and a picture of it, and anything else passes through", () => {
    const frame = Monitor.readPart(Monitor.framePart({ index: 12, color: 0x33_66_99, sceneMs: 1.5, rasterMs: 40 }))
    expect(frame).toEqual({ _tag: "Frame", index: 12, color: 0x33_66_99, sceneMs: 1.5, rasterMs: 40 })
    const sent = picture()
    const read = Monitor.readPart(Monitor.picturePart(3, sent))
    expect(read._tag).toBe("Picture")
    if (read._tag === "Picture") expect([...read.picture.rgba]).toEqual([...sent.rgba])
    expect(Monitor.readPart("Warning: a font fell back")).toEqual({ _tag: "Said", line: "Warning: a font fell back" })
    expect(Monitor.readPart("\u001ecorte {broken")._tag).toBe("Said")
  })
})

describe("the painter", () => {
  it("fills in what moves with time as it writes, so it moves while the render's thread is busy", () => {
    const written: Array<string> = []
    let now = 10_000
    const painter = Painter.core(
      (text) => written.push(text),
      () => now,
    )
    const line = `${Screen.ticking.spin(0)} ${Screen.ticking.since(0, 10_000)}|${Screen.ticking.until(20_000, 10_000)}|${Screen.ticking.blink("●", 0)}|`
    // As drawn, the line is as wide as what it shows.
    expect(Screen.width(line)).toBe(1 + 1 + 7 + 1 + 7 + 1 + 1 + 1)
    painter.show([line], 80)
    painter.paint()
    now = 72_000
    painter.paint()
    const screens = written.map(Screen.strip)
    expect(screens[0]).toContain("10.0s  |10.0s  |●|")
    expect(screens[1]).toContain("1m 12s |0.00s  | |")
    painter.close()
    expect(written.at(-1)?.endsWith("\u001b[?25h\u001b[?7h")).toBe(true)
  })

  it.effect(
    "is one function that refers to nothing outside it, for a worker to run from its source",
    () =>
      Effect.gen(function* () {
        const source = `
        const { parentPort } = require("node:worker_threads")
        const written = []
        const painter = (${Painter.core.toString()})((text) => written.push(text), () => 0)
        painter.show(["drawn"], 80)
        painter.paint()
        parentPort.postMessage(written.join(""))
      `
        const worker = new Worker(source, { eval: true })
        const said = yield* Effect.callback<unknown>((resume) => {
          worker.once("message", (message: unknown) => resume(Effect.succeed(message)))
          worker.once("error", (error: unknown) => resume(Effect.succeed(error)))
        })
        yield* Effect.promise(() => worker.terminate())
        expect(String(said)).toContain("drawn")
      }),
    // A thread can take a while to start while the rest of the suite runs.
    20_000,
  )
})

// The monitor as a program sees it, and as a terminal does.
const run = <A, E>(effect: Effect.Effect<A, E, Stdio.Stdio>, terminal: boolean) =>
  Effect.gen(function* () {
    const said: Array<string> = []
    const written: Array<string> = []
    const say = (...args: ReadonlyArray<unknown>) => {
      said.push(args.map(String).join(" "))
    }
    const console: Console.Console = { ...globalThis.console, error: say, log: say }
    const stdio = Stdio.layerTest({
      stderrIsTerminal: Effect.succeed(terminal),
      stdoutIsTerminal: Effect.succeed(terminal),
      stderr: () => Sink.forEach((chunk: string | Uint8Array) => Effect.sync(() => written.push(String(chunk)))),
    })
    const result = yield* effect.pipe(
      Effect.provide(stdio),
      Effect.provideService(Console.Console, console),
      Effect.provideService(Painter.Painter, Painter.inline),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: { TERM: "xterm-256color" } })),
    )
    return { result, said, written: written.join("") }
  })

const plan: Monitor.Plan = {
  file: "Film.ts",
  scene: undefined,
  width: 16,
  height: 9,
  fps: 30,
  how: "resvg · 4 at once",
  offset: 0,
  count: 95,
  shots: [{ name: "Only", from: 0, to: 95 }],
  shares: [{ from: 0, to: 95 }],
}

const drawAll = (monitor: Monitor.Monitor) =>
  Stream.range(0, plan.count - 1).pipe(
    Stream.runForEach((index) => monitor.drawn({ lane: 0, index, picture: picture(), sceneMs: 1, rasterMs: 2 })),
  )

describe("watching a render", () => {
  it.effect("tells a program how far it's got at each tenth, not each frame", () =>
    Effect.gen(function* () {
      const { said } = yield* run(Monitor.watch(plan, drawAll), false)
      expect(said).toHaveLength(10)
      expect(said[0]).toBe("Drew 10/95 frames · 10%")
      expect(said.at(-1)).toBe("Drew 95/95 frames · 100%")
    }),
  )

  it.effect("at a terminal, draws above nothing it doesn't own and leaves the cursor as it found it", () =>
    Effect.gen(function* () {
      const { said, written } = yield* run(
        Monitor.watch(plan, (monitor) => drawAll(monitor).pipe(Effect.andThen(Console.error("a warning")))),
        true,
      )
      // What the render said while the monitor was up comes out above it, on stderr.
      expect(said).toEqual([])
      expect(written).toContain("a warning\u001b[0m\r\n")
      expect(written.startsWith("\u001b[?25l\u001b[?7l")).toBe(true)
      expect(written.endsWith("\u001b[?25h\u001b[?7h")).toBe(true)
    }),
  )
})
