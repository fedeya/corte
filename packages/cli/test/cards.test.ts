import { OpenTuiTest } from "@effect/ui-opentui/testing"
import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, Console, Effect, Option, Schema, Sink, Stdio } from "effect"
import * as Png from "@corte/core/internal/png"
import * as Answer from "../src/terminal/answer.ts"
import * as Cards from "../src/terminal/cards/index.ts"
import { Json } from "../src/terminal/report.ts"
import * as Terminal from "../src/terminal/terminal.ts"
import * as Tui from "../src/terminal/tui.ts"

const redPixels = new Uint8Array(64 * 36 * 4)
for (let i = 0; i < redPixels.length; i += 4) {
  redPixels[i] = 255
  redPixels[i + 3] = 255
}
const png = Png.encode({ width: 64, height: 36, rgba: redPixels })

const written = { shown: "out/frame.png", url: "file:///tmp/out/frame.png", size: 8000 }

const timeline: Cards.Timeline = {
  _tag: "Timeline",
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
  dialogueGaps: [{ startFrame: 120, endFrame: 150, label: "1.00s" }],
  nests: ["phone"],
  warnings: [{ frame: 12, message: "Two sounds start on the same frame" }],
}

const listened: Cards.Listen = {
  _tag: "Listen",
  file: "Film.ts",
  loudness: -18,
  truePeak: -0.4,
  platform: -14,
  clear: 6,
  fps: 30,
  warnings: [{ frame: 0, message: "The mix is quiet" }],
  lines: [
    { startFrame: 0, margin: 8.3, who: "", text: "A ball, on the beat.", understood: 1 },
    { startFrame: 192, margin: 3.1, who: "BALL: ", text: "Made it!", understood: 0.5, heard: "Make it" },
    { startFrame: 195, margin: 246, who: "", text: "Faint noise." },
    { startFrame: 200, margin: "Infinity", who: "", text: "Alone at last." },
    { startFrame: 220, margin: "-Infinity", who: "", text: "Too quiet to hear." },
    { startFrame: 240, margin: "shared", stage: "master", who: "", text: "Together." },
  ],
  listened: [
    { id: "music", quiet: -31.5, loud: -14, onsets: [0, 15, 30] },
    { id: "phone: Track #0 30–150 Hz", nest: "phone", quiet: "-Infinity", loud: -20, onsets: [] },
  ],
}

const checked: Cards.Check = {
  _tag: "Check",
  file: "Film.ts",
  frames: 236,
  fps: 30,
  sections: [
    { title: "Not declared", findings: [{ frame: 3, severity: "error", text: "font Inter isn't declared" }] },
    { title: "The picture", findings: [{ frame: 90, severity: "warning", text: "text cut by the frame's edge" }] },
    { title: "Footage", findings: [{ frame: 120, severity: "warning", text: "footage_unseen: heard, never drawn" }] },
  ],
}

// A frame written as a JPEG, which showed its transparency black, and measured alone.
const framedAsJpeg: Cards.Frame = {
  _tag: "Frame",
  animations: ["r.things[0] · Arm · Wave at 0.5s · weight 1 · 2 matching tracks"],
  studio: ["r · camera Main · perspective · [0, 1, 2]"],
  fog: ["r · spot · [-14, 1.2, 1] · scatter 1 · shadowed in the fog"],
  passes: ["r · Floor · mirror · color, depth"],
  optics: ["r.0 · transmission 1 · ior 1.5"],
  layers: ["r.0 · sheen #FFFFFF at 1 · sheen roughness 0.5"],
  shaders: ["r.things[0] · Rim · gain 1"],
  morphs: ["r.things[0] · Face · Smile 0.75 · Blink 0"],
  anchors: ["r.things[1] · anchor at [0, 0.4, 0.9] · slid 0.9 of 1.2 asked · on its max stop"],
  details: ["r.things[2] · camera · level 1 (under 40) · picture 23.5 tall"],
  file: "Film.ts",
  picture: { png, width: 64, height: 36 },
  frame: 48,
  fps: 24,
  width: 1920,
  height: 1080,
  shot: "Title",
  written,
  warnings: ["50.0% of the picture is transparent, which a JPEG can't be: it shows black there, as an MP4 does"],
  measure: {
    sceneMs: 0.6,
    rasterMs: 685.3,
    parts: [
      { kind: "source", name: "Fractal", ms: 626.3 },
      { kind: "raster", ms: 52.2 },
    ],
    runs: 3,
  },
}

const box = (x: number) => ({ left: x - 10, top: 130, right: x + 10, bottom: 150 })
const moved: Cards.Motion = {
  _tag: "Motion",
  file: "Film.ts",
  fps: 10,
  frames: { startFrame: 0, endFrame: 30, every: 4, sampled: 8 },
  cuts: [{ frame: 20, from: "Field", to: "Again" }],
  views: [
    {
      view: "Ball",
      drawn: 8,
      instances: 1,
      paths: [
        {
          shot: "Field",
          startFrame: 0,
          endFrame: 16,
          travelled: 240,
          topSpeed: 300,
          drawings: [
            { startFrame: 0, frames: 16, box: box(20), center: { x: 20, y: 140 } },
            { startFrame: 16, frames: 1, box: box(260), center: { x: 260, y: 140 }, moved: 240 },
          ],
          samples: [
            { frame: 0, seconds: 0, box: box(20), center: { x: 20, y: 140 }, onFrame: true },
            { frame: 16, seconds: 1.6, box: box(260), center: { x: 260, y: 140 }, onFrame: true, speed: 300 },
          ],
        },
      ],
      events: [
        {
          kind: "jump",
          frame: 12,
          path: 0,
          from: { x: 100, y: 140 },
          to: { x: 220, y: 140 },
          pixels: 120,
          around: 10,
          within: [9, 12],
        },
        { kind: "exits", frame: 16, path: 0, to: "offFrame", within: [13, 16] },
      ],
    },
  ],
  picture: { png, width: 64, height: 36 },
  written: { ...written, shown: "out/paths.png" },
  warnings: ["Looked at every 4 frames: a jump between two samples shows only when it outweighs the steps around it"],
}

// Every card a command can leave.
const cards: ReadonlyArray<Cards.Shown> = [
  timeline,
  listened,
  checked,
  framedAsJpeg,
  moved,
  {
    _tag: "Snapshot",
    file: "Film.ts",
    command: "snapshot check",
    rows: [
      { mark: "done", text: "Roll@2: unchanged, at frame 7 of the film" },
      {
        mark: "wrong",
        text: "Red@2: changed, 2.50% of its pixels in [60, 4]–[70, 12], 2.9 of 255 off on average, at frame 17: diffs/Red@2.diff.png",
      },
      { mark: "warn", text: "Red@8: missing, Red is 5 frames now, and this was its frame 8" },
    ],
    summary: "2 of 3 approved frames not as approved: 1 changed, 1 missing, 0 not comparable",
    picture: { png, width: 64, height: 36 },
  },
  {
    _tag: "Find",
    file: "screen.mp4",
    facts: "video, 2560×1440, 41.200 s, 1030 frames at 25 fps, unevenly",
    rows: [
      {
        mark: "done",
        text: '"Allow once" from 15.240 s to 18.000 s (frames 381–449) at [551, 1360, 779, 1400], 98% sure',
      },
      {
        mark: "warn",
        text: "Its frames didn't come evenly, as a screen recording's under load: a frame's time is its own, not its number over a rate",
      },
    ],
  },
  { _tag: "Strip", file: "Film.ts", picture: { png, width: 64, height: 36 }, written, warnings: [] },
  {
    _tag: "Inspect",
    file: "Film.ts",
    frame: 0,
    fps: 30,
    width: 1280,
    height: 720,
    version: 4,
    root: {
      _tag: "Group",
      children: [
        {
          _tag: "Text",
          at: { x: 640, y: 390 },
          anchor: { x: "center", y: "baseline" },
          fontSize: 96.3,
          fill: "#F4F1EA",
          text: "Una pelota",
          textAlign: "center",
        },
      ],
    },
    unfit: [],
  },
  {
    _tag: "Captions",
    file: "Film.ts",
    fps: 30,
    cues: [{ startFrame: 0, endFrame: 45, text: "A ball, on the beat." }],
    written: { ...written, shown: "out/film.srt" },
  },
  {
    _tag: "Doctor",
    platform: "darwin-arm64",
    summary: "corte generate --with auto uses chatgpt.",
    checks: [
      { id: "ffmpeg", ok: true, detail: "9.0.2", for: "rendering movies" },
      { id: "skia", ok: false, detail: "no Skia build", for: "drawing every frame", next: "bun add corte-video" },
    ],
  },
  { _tag: "Problem", message: "Frame 99999 is outside [0, 236)", next: "corte timeline Film.ts" },
  {
    _tag: "Rendered",
    audio: ["Audio · -14.1 LUFS · true peak -1.2 dBTP"],
    count: 240,
    fps: 30,
    width: 1920,
    height: 1080,
    shots: [
      { name: "Title", from: 0, to: 100 },
      { name: "Falling", from: 100, to: 240 },
    ],
    colors: Array.from({ length: 240 }, (_, index) => (index < 100 ? 0x33_66_99 : 0x99_33_66)),
    written: { ...written, shown: "out/film.mp4", size: 11_500_000 },
    milliseconds: 26_900,
    prepareMs: 2740,
    sceneMs: 2320,
    rasterMs: 21_000,
    ffmpeg: { cpuSeconds: 11.4, wallSeconds: 24 },
    processes: 1,
    memory: 3037,
    cpu: { ms: 107_600, cores: 16 },
    spent: [
      {
        name: "Title",
        startFrame: 0,
        frames: 100,
        waitMs: 4000,
        sceneMs: 500,
        rasterMs: 1500,
        cpuMs: 4400,
        rssMiB: 900,
        parts: [],
        kbps: 850,
      },
      {
        name: "Falling with a name too long for a narrow card",
        startFrame: 100,
        frames: 140,
        waitMs: 20_000,
        sceneMs: 1820,
        rasterMs: 19_500,
        cpuMs: 20_000,
        rssMiB: 3037,
        parts: [{ kind: "source", name: "Rain", ms: 14_000 }],
        kbps: 4100,
      },
    ],
    slowest: [
      { frame: 233, shot: "Falling with a name too long for a narrow card", sceneMs: 14.2, rasterMs: 312, parts: [] },
      { frame: 101, shot: "Falling with a name too long for a narrow card", sceneMs: 9, rasterMs: 290, parts: [] },
    ],
    parts: [
      { kind: "source", name: "Rain", ms: 14_000 },
      { kind: "raster", ms: 6000 },
      { kind: "filters", ms: 480 },
    ],
    prepareParts: [
      { kind: "voices", name: "kokoro", ms: 1900 },
      { kind: "timeline", ms: 600 },
    ],
    findings: [
      {
        code: "one_thread",
        message:
          "Falling took 83% of the drawing and kept 1.0 of 16 cores busy: its frames wait on one thread, or on the GPU",
        next: "corte render Film.ts --output out/film.mp4 --processes 8",
      },
    ],
  },
]

// A card as a terminal `width` wide shows it, drawn in one `columns` wide: its text, row by row.
const drawn = (shown: Cards.Shown, columns = 120, width = columns) =>
  Effect.scoped(
    Effect.gen(function* () {
      const app = yield* OpenTuiTest.mount(
        Cards.Card,
        { shown, columns, rows: 40 },
        { width, height: 60, renderables: Tui.renderables },
      )
      yield* app.settle
      return app.captureFrame().split("\n")
    }),
  )

describe("a command's card", () => {
  it.effect("is never wider than the terminal", () =>
    Effect.gen(function* () {
      for (const columns of [40, 80, 160]) {
        for (const card of cards) {
          // Drawn in a wider terminal, nothing it shows passes the width it was given.
          for (const line of yield* drawn(card, columns, columns + 40)) {
            expect(line.slice(columns).trim(), `${card._tag} at ${columns}`).toBe("")
          }
        }
      }
    }),
  )

  it.effect("lays a timeline out as tracks, a clip's name where it plays", () =>
    Effect.gen(function* () {
      const lines = yield* drawn(timeline, 200)
      const text = lines.join("\n")
      for (const word of [
        "Title",
        "Falling",
        "pad",
        "kick",
        "thud",
        "music",
        "effects",
        "phone",
        "dialogue gaps",
        "1.00s",
      ]) {
        expect(text).toContain(word)
      }
      // Clips that overlap go on rows of their own.
      expect(lines.filter((line) => line.includes("kick") || line.includes("snare"))).toHaveLength(2)
      expect(text).toContain("Two sounds start on the same frame")
    }),
  )

  it.effect("marks a voice the mix buries, and what the model heard instead", () =>
    Effect.gen(function* () {
      const text = (yield* drawn(listened)).join("\n")
      expect(text).toContain("-18.0 LUFS")
      expect(text).toMatch(/\+3\.1 dB ✗ BALL: Made it! {2}heard “Make it”/)
      expect(text).toContain("The mix is quiet")
      expect(text).toContain("shared · (master) Together.")
      expect(text).toContain(">99 dB ✓ Faint noise.")
      // A voice with nothing under it is clear; one too quiet to measure isn't.
      expect(text).toMatch(/over silence ✓ Alone at last\./)
      expect(text).toMatch(/silent voice ▲ Too quiet to hear\./)
    }),
  )

  it.effect("holds the loudness to the one it's delivered at, when one was asked for", () =>
    Effect.gen(function* () {
      // -18 is near enough what platforms play at; delivered at -14, -15.2 isn't.
      const asIs = (yield* drawn(listened)).find((line) => line.includes("LUFS")) ?? ""
      expect(asIs).toMatch(/✓ platforms play at -14\s*$/)
      const delivered = (yield* drawn({ ...listened, loudness: -14, delivery: -14 })).find((line) =>
        line.includes("LUFS"),
      )
      expect(delivered).toMatch(/-14\.0 LUFS {2}✓ target -14\s*$/)
      const short = (yield* drawn({ ...listened, loudness: -15.2, delivery: -14 })).find((line) =>
        line.includes("LUFS"),
      )
      expect(short).toMatch(/-15\.2 LUFS {2}▲ target -14\s*$/)
    }),
  )

  it.effect("lists what a model heard in a rendered file, phrase by phrase, at its timecode", () =>
    Effect.gen(function* () {
      const file: Cards.Listen = {
        ...listened,
        file: "out/film.mp4",
        lines: [],
        listened: [],
        phrases: [{ startFrame: 45, endFrame: 120, timecode: "00:00:01:15", text: "The box lights up on every beat." }],
      }
      const text = (yield* drawn(file)).join("\n")
      expect(text).toContain("heard, phrase by phrase")
      expect(text).toMatch(/00:00:01:15 “The box lights up on every beat\.”/)
      expect(text).not.toContain("voices, in dB")
      expect((yield* drawn({ ...file, phrases: [] })).join("\n")).toContain("no words heard")
    }),
  )

  it.effect("says how loud what the film listens to runs, and its onsets", () =>
    Effect.gen(function* () {
      const text = (yield* drawn(listened)).join("\n")
      // The frames of each onset, to draw with `corte frame --at`.
      expect(text).toContain("-31.5 to -14.0")
      expect(text).toContain("onsets at frames 0 15 30")
      expect(text).toContain("phone: Track #0 30–150 Hz")
      expect(text).toContain("no onsets")
    }),
  )

  it.effect("says how many things there are to fix, each at its frame", () =>
    Effect.gen(function* () {
      const text = (yield* drawn(checked)).join("\n")
      expect(text).toContain("✗ 1 thing to fix")
      expect(text).toContain("▲ 2 to look at")
      expect(text).toContain("footage_unseen: heard, never drawn")
      expect(text).toContain("00:00:00:03  font Inter isn't declared")
    }),
  )

  it.effect("follows a view: its cut, its path, and its jump marked, within the frames it's known to", () =>
    Effect.gen(function* () {
      const text = (yield* drawn(moved)).join("\n")
      expect(text).toContain("frames 0–29 · every 4 · 8 looked at")
      expect(text).toContain("cut Field → Again")
      expect(text).toContain("path 0 in Field: frames 0–16, from (20, 140) to (260, 140), 240 px")
      // Wrapped where a row ends: read as one line.
      expect(text.replaceAll(/\s+/g, " ")).toMatch(
        /▲ frame 12: path 0 jumps 120 px, \(100, 140\) to \(220, 140\).*somewhere in frames 9–12/,
      )
      expect(text).toContain("path 0 leaves the frame, somewhere in frames 13–16")
      expect(text).toContain("out/paths.png")
    }),
  )

  it.effect("says where a render's time went: each shot's rate and cost, and the slowest frames", () =>
    Effect.gen(function* () {
      const rendered = cards.find((card) => card._tag === "Rendered")
      if (rendered === undefined) return expect.unreachable()
      const text = (yield* drawn(rendered, 120)).join("\n")
      expect(text).toContain("Audio · -14.1 LUFS · true peak -1.2 dBTP")
      // 100 frames in 4 s, each 20 ms of work; 140 in 20 s, each about 152 ms.
      // And what each weighs in the file: the rain takes many more bits than the title.
      expect(text).toMatch(/shots +Title +█+ +25 fps +20ms a frame +1\.1 cores +850 kb\/s/)
      expect(text).toMatch(/Falling.* +7\.0 fps +152ms a frame +1\.0 cores +4\.1 Mb\/s/)
      // The CPU all of it took: 107.6 s in 26.9 s keeps four cores busy.
      expect(text).toMatch(/cpu +1m 47s · 4\.0 of 16 cores busy/)
      // What a frame was made of, over 240 frames, and what preparing was.
      expect(text).toMatch(/parts +source Rain 58ms · raster 25ms · filters 2\.0ms a frame/)
      expect(text).toMatch(/prepare +voices kokoro 1\.90s · timeline 600ms/)
      // What the measures show, read whole, and the command that tries the fix.
      expect(text.replaceAll(/\s+/g, " ")).toContain("▲ Falling took 83% of the drawing and kept 1.0 of 16 cores busy")
      expect(text).toContain("→ corte render Film.ts --output out/film.mp4 --processes 8")
      expect(text).toMatch(/slowest +233 +Falling.*14ms scene \+ 312ms raster/)
      expect(text).toMatch(/ +101 +Falling.*9\.0ms scene \+ 290ms raster/)
    }),
  )

  it.effect("says what a frame measured alone took, and what drawing it was made of", () =>
    Effect.gen(function* () {
      const text = (yield* drawn(framedAsJpeg, 120)).join("\n")
      expect(text).toContain("Arm · Wave at 0.5s · weight 1 · 2 matching tracks")
      expect(text).toContain("r · Floor · mirror · color, depth")
      expect(text).toContain("r.things[0] · Rim · gain 1")
      expect(text).toContain("r.things[0] · Face · Smile 0.75 · Blink 0")
      expect(text).toMatch(
        /anchor +r\.things\[1\] · anchor at \[0, 0\.4, 0\.9\] · slid 0\.9 of 1\.2 asked · on its max stop/,
      )
      expect(text).toMatch(/detail +r\.things\[2\] · camera · level 1 \(under 40\) · picture 23\.5 tall/)
      expect(text).toMatch(/took +scene 0\.6ms · raster 685ms · warm, the middle of 3/)
      expect(text).toMatch(/parts +source Fractal 626ms · raster 52ms/)
    }),
  )

  it.effect("draws a scene as a tree of its nodes", () =>
    Effect.gen(function* () {
      const inspect = cards.find((card) => card._tag === "Inspect")
      if (inspect === undefined) return expect.unreachable()
      expect((yield* drawn(inspect)).join("\n")).toContain(
        '└─ Text  at 640, 390  anchor center, baseline  fontSize 96.3  fill ■#F4F1EA  "Una pelota"  textAlign center',
      )
    }),
  )

  it.effect("wraps an error and what to do next, so a narrow terminal shows them whole", () =>
    Effect.gen(function* () {
      const message = "Film.ts exports no film: end it with export default Film.entry(film)"
      const next = "corte frame Film.ts --shot title --at 0 --output out/title.png --json"
      const lines = yield* drawn({ _tag: "Problem", message, next }, 40)
      // Every word is shown, and none is broken across rows.
      const shown = lines.join(" ").split(/\s+/)
      for (const word of [...message.split(" "), ...next.split(" ")]) expect(shown).toContain(word)
      expect(lines.some((line) => line.includes("→"))).toBe(true)
    }),
  )

  it.effect("draws a source's inputs in the tree, each with the nodes it draws", () =>
    Effect.gen(function* () {
      const text = (yield* drawn({
        _tag: "Inspect",
        file: "Film.ts",
        frame: 0,
        fps: 30,
        width: 40,
        height: 40,
        version: 4,
        root: {
          _tag: "Group",
          children: [
            {
              _tag: "Pixels",
              at: { x: 0, y: 0 },
              source: "Flip",
              width: 40,
              height: 40,
              inputs: [
                {
                  name: "picture",
                  width: 40,
                  height: 40,
                  children: [{ _tag: "Rect", at: { x: 0, y: 0 }, width: 40, height: 20, fill: "#FF0000" }],
                },
              ],
            },
          ],
        },
        unfit: [],
      })).join("\n")
      expect(text).toContain("└─ Pixels  at 0, 0  source Flip")
      expect(text).toContain("└─ input picture  40×40")
      expect(text).toMatch(/└─ Rect {2}at 0, 0 {2}width 40 {2}height 20/)
    }),
  )

  it.effect("shows what's to be read or run whole, wrapped between words, at 40 columns", () =>
    Effect.gen(function* () {
      const install = "curl -LsSf https://astral.sh/uv/install.sh | sh"
      const texts: ReadonlyArray<readonly [Cards.Shown, ReadonlyArray<string>]> = [
        [
          {
            _tag: "Doctor",
            platform: "linux-x64",
            summary: "No image generator is ready: the pictures you bring still work.",
            checks: [
              { id: "uv", ok: false, detail: "not found on PATH", for: "running models in Python", next: install },
            ],
          },
          [install, "running models in Python", "the pictures you bring still work."],
        ],
        [checked, ["font Inter isn't declared", "footage_unseen: heard, never drawn"]],
        [listened, ["The mix is quiet", "Too quiet to hear."]],
        [timeline, ["Two sounds start on the same frame"]],
        [framedAsJpeg, ["which a JPEG can't be: it shows black there, as an MP4 does"]],
        [
          cards.find((card) => card._tag === "Find") ?? moved,
          ["at [551, 1360, 779, 1400], 98% sure", "not its number over a rate"],
        ],
        [
          cards.find((card) => card._tag === "Snapshot") ?? moved,
          ["Red is 5 frames now, and this was its frame 8", "diffs/Red@2.diff.png"],
        ],
        [
          moved,
          ["where the steps around it go 10 px a frame, somewhere in frames 9–12", "outweighs the steps around it"],
        ],
        [
          {
            _tag: "Captions",
            file: "Film.ts",
            fps: 30,
            cues: [{ startFrame: 0, endFrame: 45, text: "A ball, on the beat, falls all the way down the stairs" }],
            written,
          },
          ["falls all the way down the stairs"],
        ],
      ]
      // A path with no spaces in it is broken where a row ends, not cut.
      const path = "out/a/folder/deep/enough/to/pass/forty/columns/film.srt"
      const rows = yield* drawn(
        { _tag: "Captions", file: "Film.ts", fps: 30, cues: [], written: { ...written, shown: path } },
        40,
      )
      expect(rows.join("").replaceAll(/\s/g, "")).toContain(path)
      for (const [card, wanted] of texts) {
        const shown = (yield* drawn(card, 40)).join(" ").split(/\s+/)
        for (const text of wanted) {
          for (const word of text.split(" ")) expect(shown, `${card._tag}: ${word}`).toContain(word)
        }
      }
    }),
  )

  it("crosses to the terminal's thread as it is", () => {
    const encode = Schema.encodeSync(Terminal.Request)
    const decode = Schema.decodeUnknownSync(Terminal.Request)
    for (const shown of cards) {
      // A worker gets a structured clone of what it's sent.
      expect(decode(structuredClone(encode({ _tag: "Leave", shown })))).toEqual({ _tag: "Leave", shown })
    }
  })
})

describe("a picture in a card", () => {
  it("is the PNG a command wrote, with its size from its header", () => {
    expect(Answer.pngSize(png)).toEqual(Option.some({ width: 64, height: 36 }))
    expect(Answer.picture(png)).toEqual(Option.some({ png, width: 64, height: 36 }))
    expect(Option.isNone(Answer.pngSize(new Uint8Array([1, 2, 3])))).toBe(true)
  })
})

// How a command answers, as a program sees it and as a person at a terminal does.
const answered = (terminal: boolean) =>
  Effect.gen(function* () {
    const said: Array<string> = []
    const left: Array<Cards.Shown> = []
    const say = (...args: ReadonlyArray<unknown>) => {
      said.push(args.map(String).join(" "))
    }
    const console: Console.Console = { ...globalThis.console, error: say, log: say }
    const problem: Cards.Shown = { _tag: "Problem", message: "the card" }
    yield* Answer.answer({ output: "out.srt" }, ["Wrote out.srt · 2 captions"], Effect.succeed(problem)).pipe(
      Effect.provide(
        Stdio.layerTest({
          stderrIsTerminal: Effect.succeed(terminal),
          stdoutIsTerminal: Effect.succeed(terminal),
          stderr: () => Sink.drain,
        }),
      ),
      Effect.provideService(
        Terminal.Terminal,
        Terminal.Terminal.of({
          show: () => Effect.void,
          leave: (shown) => Effect.sync(() => left.push(shown)).pipe(Effect.as(true)),
        }),
      ),
      Effect.provideService(Console.Console, console),
      Effect.provideService(Json, false),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: { TERM: "xterm-256color" } })),
    )
    return { said, left: left.map((shown) => shown._tag) }
  })

describe("a command's answer", () => {
  it.effect("is its lines for a program, and its card for a person at a terminal", () =>
    Effect.gen(function* () {
      expect(yield* answered(false)).toEqual({ said: ["Wrote out.srt · 2 captions"], left: [] })
      expect(yield* answered(true)).toEqual({ said: [], left: ["Problem"] })
    }),
  )
})
