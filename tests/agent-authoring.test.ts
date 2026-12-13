import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import ts from "typescript"
import { measureVideo } from "../benchmarks/agents/check.ts"
import { category, inspectSource } from "../benchmarks/authoring/compiler.ts"
import { assess, scenarios, type Task } from "../benchmarks/authoring/tasks.ts"
import { services } from "./support.ts"

const inspect = (code: string, task: Task = "layout") => {
  const file = ts.createSourceFile("Film.ts", code, ts.ScriptTarget.Latest, true)
  const options = { noLib: true, noResolve: true }
  const host = ts.createCompilerHost(options)
  host.getSourceFile = () => file
  const program = ts.createProgram([file.fileName], options, host)
  return inspectSource(task, file, program.getTypeChecker())
}

it("counts named corte exports when used directly, aliased or as shorthand values", () => {
  const source = `import { entry as movie } from "corte-video/Film"
    import { Time } from "corte-video/Video"
    movie({ reads: { time: Time }, view: h => h.props.red })`
  expect(inspect(source, "views").missing).toEqual([])
  expect(
    inspect(source.replace("{ Time }", "{ Time as Clock }").replace("time: Time", "Clock"), "views").missing,
  ).toEqual([])
})

it("ignores unused, shadowed, type-only and unrelated imports", () => {
  const source = `import { Time as Clock } from "corte-video/Video"
    Film.entry({ view: h => h.props.red })`
  for (const code of [
    source,
    source + "\nfunction read(Clock: number) { return Clock }",
    source + "\ntype T = typeof Clock",
    source.replace("corte-video/Video", "other") + "\nvoid Clock",
  ]) {
    expect(inspect(code, "views").missing).toEqual(["Time"])
  }
})

it("distinguishes type escapes from words in strings, comments and import aliases", () => {
  expect(
    inspect(`import { Film as F } from "corte-video"
    // any sound
    F.entry(h.group.row().children("@ts-ignore"))`),
  ).toEqual({ escapes: [], missing: [] })
  const report = inspect(`// @ts-nocheck
  const a = x as any
  // @ts-expect-error
  const b = y!
  /* @ts-ignore */
  const c = <string>z`)
  expect(report.escapes.map((e) => e.kind)).toEqual([
    "@ts-nocheck",
    "cast",
    "any",
    "@ts-expect-error",
    "non-null",
    "@ts-ignore",
    "cast",
  ])
  expect(report.missing).toEqual(["entry", "row"])
})

it("separates unknown options and members from missing reads, units and generic errors", () => {
  expect(category(2353, "Unknown option")).toBe("unknown option")
  expect(category(2551, "Unknown method")).toBe("unknown member")
  expect(category(2339, "Property 'reads' does not exist on type 'ViewHelper'")).toBe("dependency")
  expect(category(2769, "expected a Duration")).toBe("unit")
  expect(category(2314, "type requires an argument")).toBe("generic")
})

const scenario = (task: Task, index = 0) => {
  const scene = scenarios(task)[index]
  if (!scene) throw new Error(`Missing scenario ${task} ${index}`)
  return scene
}

it.effect("grades a rendered row at its native size and catches a gap four pixels too small", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const dir = yield* fs.makeTempDirectoryScoped()
    for (const gap of [20, 16]) {
      const file = path.join(dir, `${gap}.mp4`)
      const picture = [
        "color=black:s=160x90:r=10:d=0.6",
        `drawbox=x=${40 - gap / 2}:y=30:w=40:h=30:c=red:t=fill`,
        `drawbox=x=${80 + gap / 2}:y=30:w=40:h=30:c=blue:t=fill`,
      ].join(",")
      const code = yield* spawner.exitCode(
        ChildProcess.make("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", picture, "-c:v", "libx264", file]),
      )
      expect(code).toBe(0)
      const media = yield* measureVideo(file, { columns: 160, rows: 90 })
      const failures = assess("layout", scenario("layout"), { ...media, width: 160, height: 90, fps: "10/1" })
      if (gap === 20) expect(failures).toEqual([])
      else expect(failures[0]).toContain("Frame 0, pixel (30, 30)")
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it("checks nested dimensions, both prop values and a changed image", () => {
  expect(scenario("composition", 1).width).toBe(80)
  expect(scenario("composition").pixel(3, 80, 0)).toBe("green")
  expect(scenario("views").pixel(0, 0, 0)).toBe("red")
  expect(scenario("views", 1).pixel(0, 0, 0)).toBe("blue")
  expect(scenario("views", 1).pixel(3, 0, 0)).toBe("black")
  expect(scenario("assets").pixel(0, 40, 20)).toBe("red")
  expect(scenario("assets", 1).pixel(0, 40, 20)).toBe("blue")
})

it("rejects a tone that stops at the cut, rings out, or never plays, even with the right picture", () => {
  const rate = 16_000
  const rgb = new Uint8Array(160 * 90 * 3 * 10)
  for (let i = 0; i < 160 * 90 * 10; i++) rgb[3 * i + (i < 160 * 90 * 4 ? 0 : 2)] = 255
  const failures = (end: number) => {
    const samples = Float32Array.from({ length: rate }, (_, i) =>
      i < rate * end ? 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate) : 0,
    )
    return assess("sound", scenario("sound"), { width: 160, height: 90, fps: "10/1", rgb, samples, rate })
  }
  expect(failures(0.6)).toEqual([])
  for (const end of [0, 0.4, 1]) expect(failures(end)[0]).toContain("Expected 440 Hz")
})
