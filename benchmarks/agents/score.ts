import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { checkVideo, type Report } from "./check.ts"
import { Brief } from "./spec.ts"

// Scores planned runs named <arm>-<brief>-<session>: each film against its brief, the renders each
// session ran, what the sessions cost, and what the revision changed. Usage comes from the harness
// that ran the sessions, as JSON keyed by run and phase.
//
//   bun benchmarks/agents/score.ts runs/ usage.json planned.json > results.json

const Usage = Schema.Record(
  Schema.String,
  Schema.Struct({ tokens: Schema.Finite, toolUses: Schema.Finite, ms: Schema.Finite }),
)
const UsageFile = Schema.fromJsonString(Usage)

const runName = /^[a-z]+-(dialogue|beat|footage)-\d+$/
const PlannedRuns = Schema.fromJsonString(
  Schema.Array(Schema.String.check(Schema.isPattern(runName))).check(Schema.isMinLength(1), Schema.isUnique()),
)

/** What a revision changed in the sources: lines, and lines with a number in them, added or removed. */
interface Diff {
  readonly files: number
  readonly added: number
  readonly removed: number
  /** Changed lines that hold a number: where a time was retyped rather than derived. */
  readonly numeric: number
}

const diffOf = (patch: string): Diff => {
  const lines = patch.split("\n")
  const changed = lines.filter((line) => /^[+-](?![+-])/.test(line))
  return {
    files: lines.filter((line) => line.startsWith("diff --git")).length,
    added: changed.filter((line) => line.startsWith("+")).length,
    removed: changed.filter((line) => line.startsWith("-")).length,
    numeric: changed.filter((line) => /\d/.test(line.slice(1))).length,
  }
}

const summary = (report: Report) => ({
  passed: report.passed,
  failures: report.failures,
  failed: report.assertions.filter(({ pass }) => !pass),
})

const scoreRun = Effect.fn("AgentPilot.scoreRun")(function* (runs: string, name: string, usage: typeof Usage.Type) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const run = path.join(runs, name)
  const [arm = "", briefName = "", session = ""] = name.split("-")
  const brief = yield* Schema.decodeUnknownEffect(Brief)(briefName)
  const identity = { run: name, arm, brief, session: Number(session) }
  if (!(yield* fs.exists(run))) {
    return {
      ...identity,
      missing: true,
      initial: {
        passed: false,
        failures: 1,
        failed: [],
        passing: [],
        renders: 0,
        error: `No run directory at ${run}`,
        ...usage[`${name}:initial`],
      },
    }
  }
  const git = (...args: ReadonlyArray<string>) =>
    spawner.string(ChildProcess.make("git", [...args], { cwd: run })).pipe(Effect.orElseSucceed(() => ""))
  // When the revision was asked for: renders before it belong to the first session.
  const [request = "", time = ""] = (yield* git("log", "--format=%H %ct", "--grep=revision request", "-1"))
    .trim()
    .split(" ")
  const asked = Number(time) || Number.POSITIVE_INFINITY
  const log = (yield* fs.readFileString(path.join(run, ".bench/renders.log")).pipe(Effect.orElseSucceed(() => "")))
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => Number(line.split(" ")[0]))
  const revised = Number.isFinite(asked)
  const film = (file: string) =>
    checkVideo(brief, file === "initial.mp4" || !revised ? "initial" : "revision", path.join(run, "out", file)).pipe(
      Effect.map((report) => ({
        ...summary(report),
        passing: report.assertions.filter(({ pass }) => pass).map(({ name }) => name),
      })),
      Effect.catchTag("CheckError", (error) =>
        Effect.succeed({ passed: false, failures: 1, failed: [], passing: [], error: error.message }),
      ),
    )
  const initial = yield* film(revised ? "initial.mp4" : "film.mp4")
  const revision = revised ? yield* film("film.mp4") : undefined
  // Sources a revision added without staging them count as much as the ones it did: marked as
  // intended for the index, they show in the diff, ignored files aside.
  if (revised) yield* git("add", "--intent-to-add", "--all", "--", ".")
  return {
    ...identity,
    initial: { ...initial, renders: log.filter((time) => time < asked).length, ...usage[`${name}:initial`] },
    ...(revision !== undefined
      ? {
          revision: {
            ...revision,
            renders: log.filter((time) => time >= asked).length,
            ...usage[`${name}:revision`],
            // Changes to the sources since the revision was asked for, committed or not.
            diff: diffOf(
              yield* git(
                "diff",
                request,
                "--",
                ".",
                ":(exclude)assets",
                ":(exclude)*.lock",
                ":(exclude)package-lock.json",
              ),
            ),
            // What the first film did right that the revised one gets wrong: all of it, when the
            // revised one can't be checked at all.
            regressions:
              "error" in revision
                ? initial.passing
                : initial.passing.filter((name) => revision.failed.some((failed) => failed.name === name)),
          },
        }
      : {}),
  }
})

if (import.meta.main) {
  const [runs = "", usageFile, plannedFile] = process.argv.slice(2)
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const usage =
      usageFile === undefined ? {} : yield* Schema.decodeEffect(UsageFile)(yield* fs.readFileString(usageFile))
    // Historical runs may have no manifest. A planned run that never made it through setup still
    // belongs in the denominator; do not reconstruct a new plan from directories that exist.
    const names =
      plannedFile === undefined
        ? (yield* fs.readDirectory(runs)).filter((name) => runName.test(name)).sort()
        : yield* Schema.decodeEffect(PlannedRuns)(yield* fs.readFileString(plannedFile))
    const results = []
    for (const name of names) results.push(yield* scoreRun(runs, name, usage))
    yield* Console.log(JSON.stringify(results, null, 2))
  }).pipe(Effect.provide(BunServices.layer), BunRuntime.runMain)
}
