import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { CheckError, measureVideo } from "../agents/check.ts"
import { compile } from "./compiler.ts"
import { assess, scenarios, tasks, type Task } from "./tasks.ts"

const render = Effect.fn("Authoring.render")(
  function* (cwd: string, cli: string, flags: ReadonlyArray<string>) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const child = yield* spawner.spawn(
      ChildProcess.make(
        "bun",
        [
          cli,
          "render",
          "Film.ts",
          "--output",
          "out.mp4",
          "--raster-device",
          "cpu",
          "--concurrency",
          "1",
          "--json",
          ...flags,
        ],
        { cwd, forceKillAfter: "2 seconds" },
      ),
    )
    const [code, output] = yield* Effect.all([child.exitCode, Stream.mkString(Stream.decodeText(child.all))], {
      concurrency: 2,
    })
    return code === 0 ? undefined : output.slice(-2000) || `Renderer exited with code ${code}`
  },
  Effect.scoped,
  Effect.timeoutOrElse({ duration: "1 minute", orElse: () => Effect.succeed("Render timed out") }),
)

export const evaluate = Effect.fn("Authoring.evaluate")(function* (project: string, task: Task, source: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = yield* fs.makeTempDirectoryScoped({ directory: project, prefix: "grade-" })
  const film = path.join(directory, "Film.ts")
  yield* fs.copyFile(source, film)
  const { diagnostics, escapes, missing } = compile(task, film)
  const submitted = (yield* fs.readFileString(film)).trim() !== ""
  const compiled = submitted && diagnostics.length === 0
  const apiValid = compiled && escapes.length === 0 && missing.length === 0
  const failures: Array<string> = []
  const errors: Array<string> = []
  if (!submitted) errors.push("No submission")
  for (const scene of submitted ? scenarios(task) : []) {
    // A separate directory for each invocation avoids reusing a stale output or image.
    const cwd = path.join(directory, scene.name)
    yield* fs.makeDirectory(cwd)
    yield* fs.copyFile(film, path.join(cwd, "Film.ts"))
    if (task === "assets") {
      const badge = yield* fs.readFileString(path.join(project, "..", "badge.svg"))
      yield* fs.writeFileString(
        path.join(cwd, "badge.svg"),
        scene.replacement ? badge.replace("#ff0000", "#0000ff") : badge,
      )
    }
    const error = yield* render(cwd, path.join(project, "node_modules/corte-video/cli.js"), scene.flags)
    if (error !== undefined) {
      errors.push(`${scene.name}: ${error}`)
      continue
    }
    const { picture, samples, rgb, rate } = yield* measureVideo(path.join(cwd, "out.mp4"), {
      columns: scene.width,
      rows: 90,
    })
    const differences = assess(task, scene, {
      width: picture?.width ?? 0,
      height: picture?.height ?? 0,
      fps: picture?.r_frame_rate ?? "",
      rgb,
      samples,
      rate,
    })
    failures.push(...differences.map((m) => `${scene.name}: ${m}`))
  }
  const ran = errors.length === 0
  const correct = ran && failures.length === 0
  return {
    compiled,
    apiValid,
    ran,
    correct,
    passed: apiValid && correct,
    diagnostics,
    escapes,
    missing,
    errors,
    failures,
  }
}, Effect.scoped)

type Attempt = Effect.Success<ReturnType<typeof evaluate>>

export const summarize = (attempts: ReadonlyArray<Attempt>) => ({
  submissions: attempts.length,
  compiled: attempts.filter((a) => a.compiled).length,
  apiValid: attempts.filter((a) => a.apiValid).length,
  ran: attempts.filter((a) => a.ran).length,
  correct: attempts.filter((a) => a.correct).length,
  passed: attempts.filter((a) => a.passed).length,
  withEscapes: attempts.filter((a) => a.escapes.length > 0).length,
})

const Calls = Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))

const score = Effect.fn("Authoring.score")(function* (root: string, arm: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const project = path.join(root, arm)
  const archive = path.join(root, "submissions", arm)
  const rounds = (yield* fs.readDirectory(archive)).filter((name) => /^[123]$/.test(name)).sort()
  const toolCalls = yield* Effect.forEach(rounds, (round) =>
    fs
      .readFileString(path.join(archive, round, "calls"))
      .pipe(Effect.flatMap((s) => Schema.decodeEffect(Calls)(s.trim()))),
  )
  const first: Array<Attempt> = []
  const final: Array<Attempt> = []
  const results = yield* Effect.forEach(tasks, (task) =>
    Effect.gen(function* () {
      const attempts: Array<Attempt> = []
      for (const round of rounds) {
        const source = path.join(archive, round, `${task}.ts`)
        if (round !== "1" && !(yield* fs.exists(source))) continue
        const result = yield* evaluate(project, task, source)
        if (round === "1") first.push(result)
        attempts.push(result)
      }
      const last = attempts.at(-1)
      if (!last || !rounds.includes("1")) {
        return yield* new CheckError({ message: `Missing first submission for ${task}` })
      }
      final.push(last)
      return { task, repairs: attempts.length - 1, attempts }
    }),
  )
  return {
    arm,
    toolCalls,
    withinBudget: toolCalls.every((calls) => calls <= 12),
    repairs: results.reduce((sum, r) => sum + r.repairs, 0),
    first: summarize(first),
    final: summarize(final),
    results,
  }
})

if (import.meta.main) {
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = path.resolve(process.argv[2] ?? "")
    const version = (yield* fs.readFileString(path.join(root, "version.txt"))).trim().split("\n")
    const arms = yield* Effect.forEach(["baseline", "guided"], (arm) => score(root, arm))
    yield* Console.log(JSON.stringify({ version, arms }, null, 2))
  }).pipe(Effect.provide(BunServices.layer), BunRuntime.runMain)
}
