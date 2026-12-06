import { Resvg } from "@resvg/resvg-js"
import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, Console, Effect, Option, Sink, Stdio } from "effect"
import * as Answer from "../packages/cli/src/answer.ts"
import * as Cards from "../packages/cli/src/cards.ts"
import { Json } from "../packages/cli/src/report.ts"
import * as Screen from "../packages/cli/src/screen.ts"
import * as Terminal from "../packages/cli/src/terminal.ts"
import * as Thumbnail from "../packages/cli/src/thumbnail.ts"

const ink: Screen.Ink = { color: true, depth: "truecolor" }
const plain: Screen.Ink = { color: false }
const widths = [40, 80, 160]

const timeline: Cards.Timeline = {
  file: "examples/pelota/Pelota.ts",
  frames: 236,
  fps: 30,
  shots: [
    { startFrame: 0, endFrame: 150, label: "Title" },
    { startFrame: 150, endFrame: 236, label: "Falling" },
  ],
  overlays: [{ startFrame: 10, endFrame: 40, label: "lower-third" }],
  tracks: [
    { role: "music", clips: [{ startFrame: 0, endFrame: 236, label: "pad" }] },
    {
      role: "effects",
      clips: [
        { startFrame: 0, endFrame: 9, label: "kick" },
        { startFrame: 5, endFrame: 15, label: "snare" },
        { startFrame: 180, endFrame: 200, label: "thud" },
      ],
    },
  ],
  nests: ["phone"],
  warnings: [{ frame: 12, message: "Two sounds start on the same frame" }],
}

const listened: Cards.Listened = {
  file: "Film.ts",
  loudness: -18,
  truePeak: -0.4,
  platform: -14,
  clear: 6,
  fps: 30,
  hint: undefined,
  warnings: [{ frame: 0, message: "The mix is quiet" }],
  lines: [
    { startFrame: 0, margin: 8.3, who: "", text: "A ball, on the beat.", understood: 1, heard: undefined },
    { startFrame: 192, margin: 3.1, who: "BALL: ", text: "Made it!", understood: 0.5, heard: "Make it" },
  ],
}

const checked: Cards.Checked = {
  file: "Film.ts",
  frames: 236,
  fps: 30,
  sections: [
    { title: "Not declared", findings: [{ frame: 3, severity: "error", text: "font Inter isn't declared" }] },
    { title: "The picture", findings: [{ frame: 90, severity: "warning", text: "text cut by the frame's edge" }] },
  ],
}

const picture: Screen.Picture = { width: 16, height: 9, rgba: new Uint8Array(16 * 9 * 4).fill(200), transparent: false }

// Every card a command can leave, at a width.
const cards = (shown: Screen.Ink, columns: number) => [
  Cards.timeline(shown, columns, timeline),
  Cards.listen(shown, columns, listened),
  Cards.check(shown, columns, checked),
  Cards.frame(shown, columns, {
    file: "Film.ts",
    shown: { _tag: "Blocks", picture, ...Cards.fitting(16, 9, columns - 8, 12) },
    frame: 48,
    fps: 24,
    width: 1920,
    height: 1080,
    shot: "Title",
    written: { shown: "out/frame.png", url: "file:///tmp/out/frame.png", size: 8000 },
  }),
  Cards.inspect(shown, columns, {
    file: "Film.ts",
    frame: 0,
    fps: 30,
    width: 1280,
    height: 720,
    version: 2,
    root: {
      _tag: "Group",
      children: [
        { _tag: "Text", x: 640, y: 390, fontSize: 96.3, fill: "#F4F1EA", anchor: "middle", text: "Una pelota" },
      ],
    },
    unfit: [],
  }),
  Cards.doctor(shown, columns, {
    platform: "darwin-arm64",
    summary: "corte generate --with auto uses chatgpt.",
    checks: [
      { id: "ffmpeg", ok: true, detail: "9.0.2", for: "rendering movies" },
      { id: "skia", ok: false, detail: "no Skia build", for: "--backend skia-cpu", next: "bun add corte" },
    ],
  }),
  Cards.problem(shown, columns, { message: "Frame 99999 is outside [0, 236)", next: "corte timeline Film.ts" }),
]

describe("a command's card", () => {
  it("is never wider than the terminal", () => {
    for (const columns of widths) {
      for (const shown of [ink, plain]) {
        for (const card of cards(shown, columns)) {
          for (const line of card) expect(Screen.width(line)).toBeLessThan(columns)
        }
      }
    }
  })

  it("lays a timeline out as tracks, a clip's name where it plays", () => {
    const text = Cards.timeline(plain, 200, timeline).join("\n")
    for (const word of ["Title", "Falling", "pad", "kick", "thud", "music", "effects", "phone"]) {
      expect(text).toContain(word)
    }
    // Clips that overlap go on rows of their own.
    const effects = Cards.timeline(plain, 200, timeline).filter(
      (line) => line.includes("kick") || line.includes("snare"),
    )
    expect(effects).toHaveLength(2)
    expect(text).toContain("frame 12 Two sounds start on the same frame")
  })

  it("marks a voice the mix buries, and what the model heard instead", () => {
    const text = Cards.listen(plain, 120, listened).join("\n")
    expect(text).toContain("-18.0 LUFS")
    expect(text).toMatch(/\+3\.1 ✗ BALL: Made it! {2}heard “Make it”/)
    expect(text).toContain("The mix is quiet")
  })

  it("says how many things there are to fix, each at its frame", () => {
    const text = Cards.check(plain, 120, checked).join("\n")
    expect(text).toContain("✗ 1 thing to fix")
    expect(text).toContain("▲ 1 to look at")
    expect(text).toContain("00:00:00:03  font Inter isn't declared")
  })

  it("draws a scene as a tree of its nodes", () => {
    const [, , , , inspect = []] = cards(plain, 120)
    expect(inspect.join("\n")).toContain(
      '└─ Text x 640  y 390  fontSize 96.3  fill #F4F1EA  anchor middle  "Una pelota"',
    )
  })
})

describe("an error", () => {
  it("is read back into the problem, what to do next and what to ask first", () => {
    expect(Answer.parseProblem("Frame 9 is out\nNext: corte timeline Film.ts\nAsk first: which shot?")).toEqual({
      message: "Frame 9 is out",
      next: "corte timeline Film.ts",
      ask: "which shot?",
    })
    // A terminal would act on a control character in it.
    expect(Answer.parseProblem("bad \u001b[2Jname").message).toBe("bad [2Jname")
  })
})

describe("a picture in the terminal", () => {
  it.effect("is the PNG a command wrote, scaled down and decoded by resvg", () =>
    Effect.gen(function* () {
      const png = new Resvg(
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="36"><rect width="64" height="36" fill="#ff0000"/></svg>',
      )
        .render()
        .asPng()
      expect(Thumbnail.sizeOf(png)).toEqual(Option.some({ width: 64, height: 36 }))
      const shown = yield* Thumbnail.fromPng(png, 16)
      expect(Option.isSome(shown)).toBe(true)
      if (Option.isSome(shown)) {
        expect([shown.value.width, shown.value.height]).toEqual([16, 9])
        expect(Array.from(shown.value.rgba.subarray(0, 3))).toEqual([255, 0, 0])
      }
      expect(Option.isNone(yield* Thumbnail.fromPng(new Uint8Array([1, 2, 3]), 16))).toBe(true)
    }),
  )
})

// How a command answers, as a program sees it and as a person at a terminal does.
const answered = (terminal: boolean) =>
  Effect.gen(function* () {
    const said: Array<string> = []
    const say = (...args: ReadonlyArray<unknown>) => {
      said.push(args.map(String).join(" "))
    }
    const console: Console.Console = { ...globalThis.console, error: say, log: say }
    yield* Answer.answer({ output: "out.srt" }, ["Wrote out.srt · 2 captions"], () =>
      Effect.succeed(["the card"]),
    ).pipe(
      Effect.provide(
        Stdio.layerTest({
          stderrIsTerminal: Effect.succeed(terminal),
          stdoutIsTerminal: Effect.succeed(terminal),
          stderr: () => Sink.drain,
        }),
      ),
      Effect.provideService(Console.Console, console),
      Effect.provideService(Json, false),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: { TERM: "xterm-256color" } })),
    )
    return said
  })

describe("a command's answer", () => {
  it.effect("is its lines for a program, and its card for a person at a terminal", () =>
    Effect.gen(function* () {
      expect(yield* answered(false)).toEqual(["Wrote out.srt · 2 captions"])
      expect(yield* answered(true)).toEqual(["the card"])
    }),
  )
})

describe("the terminal", () => {
  it("shows 24-bit colour where it says so or is known to, and xterm's 256 elsewhere", () => {
    expect(Terminal.depthOf({ COLORTERM: "truecolor", TERM: "xterm-256color" })).toBe("truecolor")
    expect(Terminal.depthOf({ TERM_PROGRAM: "iTerm.app" })).toBe("truecolor")
    expect(Terminal.depthOf({ TERM: "xterm-kitty" })).toBe("truecolor")
    expect(Terminal.depthOf({ TERM: "xterm-256color", TERM_PROGRAM: "Apple_Terminal" })).toBe("256")
    expect(Terminal.depthOf({})).toBe("256")
  })

  it("draws a picture itself in kitty, Ghostty, iTerm2 and WezTerm, but not through tmux", () => {
    expect(Terminal.picturesOf({ TERM: "xterm-kitty" })).toBe("kitty")
    expect(Terminal.picturesOf({ TERM: "xterm-ghostty", TERM_PROGRAM: "ghostty" })).toBe("kitty")
    expect(Terminal.picturesOf({ TERM_PROGRAM: "iTerm.app" })).toBe("iterm")
    expect(Terminal.picturesOf({ TERM_PROGRAM: "WezTerm" })).toBe("iterm")
    expect(Terminal.picturesOf({ TERM_PROGRAM: "ghostty", TMUX: "/tmp/tmux-501/default,1,0" })).toBe("blocks")
    expect(Terminal.picturesOf({ TERM: "xterm-256color", TERM_PROGRAM: "Apple_Terminal" })).toBe("blocks")
  })

  it("sends kitty a PNG in chunks of 4096, the first saying where and how big", () => {
    const png = new Uint8Array(10_000).fill(7)
    const sent = Terminal.kitty(png, 40, 12)
    const chunks = sent.split("\u001b\\").filter((chunk) => chunk !== "")
    expect(chunks).toHaveLength(4)
    expect(chunks[0]?.startsWith("\u001b_Ga=T,f=100,t=d,c=40,r=12,C=1,q=2,m=1;")).toBe(true)
    expect(chunks.at(-1)?.startsWith("\u001b_Gm=0;")).toBe(true)
    // A line holding it is as wide as the text around it.
    expect(Screen.width(`   ${sent}`)).toBe(3)
  })

  it("sends iTerm2 a PNG inline, in the cells it fills", () => {
    const sent = Terminal.iterm(new Uint8Array([1, 2, 3]), 40, 12)
    expect(sent).toBe("\u001b]1337;File=inline=1;size=3;width=40;height=12;preserveAspectRatio=0:AQID\u001b\\")
    expect(Screen.width(sent)).toBe(0)
  })

  it("finds the nearest of xterm's 256 colours, in its cube or among its greys", () => {
    expect(Screen.xterm256(0x00_00_00)).toBe(16)
    expect(Screen.xterm256(0xff_ff_ff)).toBe(231)
    expect(Screen.xterm256(0xff_00_00)).toBe(196)
    expect(Screen.xterm256(0x80_80_80)).toBe(244)
    const ink: Screen.Ink = { color: true, depth: "256" }
    expect(Screen.fg(ink, 0xff_00_00, "x")).toBe("\u001b[38;5;196mx\u001b[39m")
  })
})
