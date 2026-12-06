import { stripVTControlCharacters } from "node:util"
import { OpenTuiTest } from "@effect/ui-opentui/testing"
import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, Console, Effect, Sink, Stdio, Stream } from "effect"
import { TestClock } from "effect/testing"
import * as Footer from "../packages/cli/src/terminal/footer.ts"
import type * as Shown from "../packages/cli/src/terminal/shown.ts"
import * as Monitor from "../packages/cli/src/terminal/monitor.ts"
import * as Screen from "../packages/cli/src/terminal/screen.ts"
import * as Terminal from "../packages/cli/src/terminal/terminal.ts"
import * as Tui from "../packages/cli/src/terminal/tui.ts"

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

// A render as the footer is shown it: `lanes` processes, thirty frames into their shares each.
const renderingOf = (lanes: number, count = 240): Shown.Rendering => ({
  _tag: "Rendering",
  file: "examples/turbina/Turbina.ts",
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
  lanes: Array.from({ length: lanes }, (_, index) => {
    const from = Math.floor((count * index) / lanes)
    return { from, to: Math.floor((count * (index + 1)) / lanes), done: 30, head: from + 29, picture: picture() }
  }),
  colors: Array.from({ length: count }, (_, index) => (index % 7 === 0 ? -1 : 0x33_66_99)),
  startedAt: 0,
  at: 1000,
  speed: 30,
  speeds: [10, 20, 15, 30],
  sceneMs: 120,
  rasterMs: 2400,
  memory: 812,
})

// The footer in a terminal `width` wide, told it's `columns × rows`: its text, row by row, and its
// colours.
const drawn = (shows: Shown.Shows, columns: number, rows: number, width = columns) =>
  Effect.scoped(
    Effect.gen(function* () {
      const props = { shows, columns, rows }
      const app = yield* OpenTuiTest.mount(Footer.Footer, props, {
        width,
        height: Footer.height(props),
        renderables: Tui.renderables,
      })
      yield* app.settle
      return { lines: app.captureFrame().split("\n"), spans: app.setup.captureSpans(), height: Footer.height(props) }
    }),
  )

describe("the render monitor", () => {
  it.effect("never draws past the terminal's edge, nor takes all its rows", () =>
    Effect.gen(function* () {
      for (const lanes of [1, 2, 4, 8]) {
        for (const [columns, rows] of [
          [40, 12],
          [80, 24],
          [120, 40],
          [200, 60],
        ] as const) {
          const { lines, height } = yield* drawn(renderingOf(lanes), columns, rows, columns + 40)
          expect(height, `${lanes} lanes at ${columns}×${rows}`).toBeLessThan(rows)
          for (const line of lines) expect(line.slice(columns).trim(), `${lanes} lanes at ${columns}`).toBe("")
        }
      }
    }),
  )

  it.effect("shows how far it's got, the shot and the file, in words a person reads", () =>
    Effect.gen(function* () {
      const text = (yield* drawn(renderingOf(1), 140, 50)).lines.join("\n")
      expect(text).toContain("30/240")
      expect(text).toContain("Pampas")
      expect(text).toContain("Turbina.ts")
    }),
  )

  it.effect("draws a picture in half blocks, its colours from the pixels under each cell", () =>
    Effect.gen(function* () {
      const { spans } = yield* drawn(renderingOf(1), 140, 50)
      const blocks = spans.lines.flatMap((line) => line.spans).filter((span) => span.text.includes("▀"))
      expect(blocks.length).toBeGreaterThan(0)
      // Its left is red, its right blue.
      const [first] = blocks
      const last = blocks.at(-1)
      expect(first?.fg.r).toBeGreaterThan(first?.fg.b ?? 1)
      expect(last?.fg.b).toBeGreaterThan(last?.fg.r ?? 1)
    }),
  )

  it.effect("spins while a command prepares, on one row", () =>
    Effect.gen(function* () {
      const { lines, height } = yield* drawn({ _tag: "Spinning", label: "preparing Film.ts", startedAt: 0 }, 80, 24)
      expect(height).toBe(1)
      expect(lines.join("\n")).toContain("preparing Film.ts")
    }),
  )

  it("tiles four 16:9 pictures two by two where that makes them largest", () => {
    expect(Screen.grid(4, 78, 22, 9 / 16)).toEqual({ perRow: 2, width: 36, height: 10 })
    expect(Screen.grid(2, 120, 20, 9 / 16).perRow).toBe(2)
  })

  it("wraps text between words, and breaks a word only when it's longer than a row", () => {
    expect(Screen.wrap("corte frame Film.ts --at 0", 11)).toEqual(["corte frame", "Film.ts", "--at 0"])
    expect(Screen.wrap("abcdefghij xy", 4)).toEqual(["abcd", "efgh", "ij", "xy"])
    expect(Screen.wrap("", 10)).toEqual([""])
  })

  it("writes timecodes at the film's rate", () => {
    expect(Screen.timecode(0, 30)).toBe("00:00:00:00")
    expect(Screen.timecode(3 * 3600 * 30 + 61 * 30 + 29, 30)).toBe("03:01:01:29")
    expect(Screen.timecode(48, 24)).toBe("00:00:02:00")
  })
})

describe("what a command logs above the footer", () => {
  it("is written as the console writes it, whatever it is", () => {
    const plain = (args: ReadonlyArray<unknown>) => stripVTControlCharacters(Terminal.said(args))
    const circular = new Map<string, unknown>()
    circular.set("self", circular)
    expect(plain([1n])).toBe("1n")
    expect(plain([{ big: 2n }])).toContain("2n")
    expect(plain([circular])).toContain("Circular")
    expect(plain(["%s frames", 12])).toBe("12 frames")
    expect(plain([new Error("broken")])).toContain("Error: broken")
  })
})

describe("a render's parts", () => {
  it("tell their parent each frame and a picture of it, and anything else passes through", () => {
    const sent = {
      index: 12,
      color: 0x33_66_99,
      sceneMs: 1.5,
      rasterMs: 40,
      waitMs: 12.5,
      cpuMs: 30,
      rssMiB: 812,
      parts: [{ kind: "source", name: "Rain", ms: 9 }],
    }
    const frame = Monitor.readPart(Monitor.framePart(sent))
    expect(frame).toEqual({ _tag: "Frame", ...sent })
    const shown = picture()
    const read = Monitor.readPart(Monitor.picturePart(3, shown))
    expect(read._tag).toBe("Picture")
    if (read._tag === "Picture") expect([...read.picture.rgba]).toEqual([...shown.rgba])
    expect(Monitor.readPart("Warning: a font fell back")).toEqual({ _tag: "Said", line: "Warning: a font fell back" })
    expect(Monitor.readPart("\u001ecorte {broken")._tag).toBe("Said")
  })
})

// The monitor as a program sees it, and as a terminal does: what it said, and what it showed.
const run = <A, E>(effect: Effect.Effect<A, E, Stdio.Stdio | Terminal.Terminal>, terminal: boolean) =>
  Effect.gen(function* () {
    const said: Array<string> = []
    const shown: Array<Shown.Shows | undefined> = []
    const say = (...args: ReadonlyArray<unknown>) => {
      said.push(args.map(String).join(" "))
    }
    const console: Console.Console = { ...globalThis.console, error: say, log: say }
    const stdio = Stdio.layerTest({
      stderrIsTerminal: Effect.succeed(terminal),
      stdoutIsTerminal: Effect.succeed(terminal),
      stderr: () => Sink.drain,
    })
    const result = yield* effect.pipe(
      Effect.provide(stdio),
      Effect.provideService(
        Terminal.Terminal,
        Terminal.Terminal.of({
          show: (shows) => Effect.sync(() => shown.push(shows)),
          leave: () => Effect.succeed(true),
        }),
      ),
      Effect.provideService(Console.Console, console),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: { TERM: "xterm-256color" } })),
    )
    return { result, said, shown }
  })

const plan: Monitor.Plan = {
  file: "Film.ts",
  scene: undefined,
  width: 1920,
  height: 1080,
  fps: 30,
  how: "resvg · 4 at once",
  offset: 0,
  count: 95,
  shots: [{ name: "Only", from: 0, to: 95 }],
  shares: [{ from: 0, to: 95 }],
}

const drawAll = (monitor: Monitor.Monitor) =>
  Stream.range(0, plan.count - 1).pipe(
    Stream.runForEach((index) =>
      monitor.drawn({ lane: 0, index, picture: picture(480, 270), sceneMs: 1, rasterMs: 2 }),
    ),
  )

describe("watching a render", () => {
  it.effect("tells a program how far it's got at each tenth, not each frame", () =>
    Effect.gen(function* () {
      const { said, shown } = yield* run(Monitor.watch(plan, drawAll), false)
      expect(said).toHaveLength(10)
      expect(said[0]).toBe("Drew 10/95 frames · 10%")
      expect(said.at(-1)).toBe("Drew 95/95 frames · 100%")
      expect(shown).toEqual([])
    }),
  )

  it.effect("at a terminal, shows the render in the footer, its pictures shrunk, and takes it away", () =>
    Effect.gen(function* () {
      const { said, shown } = yield* run(Monitor.watch(plan, drawAll), true)
      expect(said).toEqual([])
      const renders = shown.filter((shows) => shows?._tag === "Rendering")
      expect(renders.length).toBeGreaterThan(0)
      // Not every frame: a dozen times a second at most, and the clock stands still here.
      expect(renders.length).toBeLessThan(plan.count)
      for (const shows of renders) {
        for (const lane of shows.lanes) expect(lane.picture?.width ?? 0).toBeLessThanOrEqual(192)
      }
      expect(shown.at(-1)).toBeUndefined()
    }),
  )
})

describe("where a render's time went", () => {
  // Frames 2 to 9 of a film, in three shots; Swap's first two frames are Open's last two.
  const film = {
    offset: 2,
    count: 8,
    shots: [
      { name: "Open", from: 0, to: 4 },
      { name: "Swap", from: 2, to: 6 },
      { name: "End", from: 6, to: 8 },
    ],
  }
  const spentOf = (costs: ReadonlyArray<readonly [scene: number, raster: number, wait: number]>) => {
    const spent = Screen.unspent(film.count)
    costs.forEach(([scene, raster, wait], index) => {
      spent.sceneMs[index] = scene
      spent.rasterMs[index] = raster
      spent.waitMs[index] = wait
      // Two cores busy, and memory growing by a mebibyte a frame.
      spent.cpuMs[index] = 2 * wait
      spent.rssMiB[index] = 100 + index
    })
    return spent
  }

  it("sums each shot's frames, counting a transition's in both, and finds the costliest frames", () => {
    const spent = spentOf([
      [1, 10, 20],
      [1, 10, 20],
      [2, 50, 60],
      [2, 40, 60],
      [1, 5, 10],
      [1, 5, 10],
      [30, 1, 40],
      [1, 1, 5],
    ])
    const { shots, slowest } = Screen.breakdown({ ...film, spent }, 3)
    expect(shots).toEqual([
      {
        name: "Open",
        startFrame: 2,
        frames: 4,
        waitMs: 160,
        sceneMs: 6,
        rasterMs: 110,
        cpuMs: 320,
        rssMiB: 103,
        parts: [],
      },
      {
        name: "Swap",
        startFrame: 4,
        frames: 4,
        waitMs: 140,
        sceneMs: 6,
        rasterMs: 100,
        cpuMs: 280,
        rssMiB: 105,
        parts: [],
      },
      {
        name: "End",
        startFrame: 8,
        frames: 2,
        waitMs: 45,
        sceneMs: 31,
        rasterMs: 2,
        cpuMs: 90,
        rssMiB: 107,
        parts: [],
      },
    ])
    // By the work, scene and raster, in the film's frames; in a transition, the shot coming in.
    expect(slowest).toEqual([
      { frame: 4, shot: "Swap", sceneMs: 2, rasterMs: 50, parts: [] },
      { frame: 5, shot: "Swap", sceneMs: 2, rasterMs: 40, parts: [] },
      { frame: 8, shot: "End", sceneMs: 30, rasterMs: 1, parts: [] },
    ])
  })

  it("adds up what drawing was made of once a frame, a transition's included, and with no shots", () => {
    const spent = Screen.unspent(3)
    for (let index = 0; index < 3; index++) {
      spent.waitMs[index] = 10
      spent.parts[index] = [{ kind: "raster", ms: 10 }]
    }
    const overlapping = [
      { name: "A", from: 0, to: 2 },
      { name: "B", from: 1, to: 3 },
    ]
    expect(Screen.breakdown({ offset: 0, count: 3, shots: overlapping, spent }).parts).toEqual([
      { kind: "raster", ms: 30 },
    ])
    expect(Screen.breakdown({ offset: 0, count: 3, shots: [], spent }).parts).toEqual([{ kind: "raster", ms: 30 }])
  })

  it("leaves out the frames not drawn", () => {
    const spent = spentOf([
      [1, 1, 1],
      [9, 9, 9],
    ])
    const { shots, slowest } = Screen.breakdown({ ...film, spent })
    expect(shots.map((shot) => shot.frames)).toEqual([2, 0, 0])
    expect(slowest.map((frame) => frame.frame)).toEqual([3, 2])
  })

  it.effect("counts a frame's wait from when frames begin, not what came before, such as mixing the sound", () =>
    Effect.gen(function* () {
      const {
        result: { render },
      } = yield* run(
        Monitor.watch(plan, (monitor) =>
          Effect.gen(function* () {
            // Five seconds of mixing, then the first frame 20 ms after frames begin.
            yield* TestClock.adjust("5 seconds")
            yield* monitor.begin
            yield* TestClock.adjust("20 millis")
            yield* monitor.drawn({ lane: 0, index: 0, sceneMs: 2, rasterMs: 18 })
          }),
        ),
        false,
      )
      expect(render.spent.waitMs[0]).toBe(20)
    }),
  )

  it.effect("is kept for every frame the monitor is told of, and a part's own wait is kept as it measured it", () =>
    Effect.gen(function* () {
      const {
        result: { render },
      } = yield* run(
        Monitor.watch(plan, (monitor) =>
          Effect.gen(function* () {
            yield* drawAll(monitor)
            yield* monitor.drawn({
              lane: 0,
              index: 7,
              sceneMs: 3,
              rasterMs: 400,
              waitMs: 1234,
              cpuMs: 99,
              rssMiB: 4321,
            })
          }),
        ),
        false,
      )
      const { shots, slowest } = Screen.breakdown(render)
      expect(shots).toEqual([
        expect.objectContaining({ name: "Only", startFrame: 0, frames: 95, sceneMs: 95 + 2, rasterMs: 2 * 94 + 400 }),
      ])
      expect(render.spent.waitMs[7]).toBe(1234)
      expect(render.spent.cpuMs[7]).toBe(99)
      expect(shots[0]?.rssMiB).toBe(4321)
      // Measured here for the frames no part measured: the CPU used, and the memory held.
      expect(render.spent.cpuMs[0]).toBeGreaterThanOrEqual(0)
      expect(render.spent.rssMiB[0]).toBeGreaterThan(0)
      expect(slowest[0]).toEqual({ frame: 7, shot: "Only", sceneMs: 3, rasterMs: 400, parts: [] })
    }),
  )
})
