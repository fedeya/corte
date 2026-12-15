import * as Ffmpeg from "@corte/runtime/Ffmpeg"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Movie from "@corte/core/Movie"
import { namedShot, range, RasterDevice, sourceArgs } from "../flags.ts"
import { distribution } from "../reading/performance.ts"
import { RangeText } from "../reading/position.ts"
import { answering, say } from "../terminal/report.ts"

const Render = Schema.Struct({
  ok: Schema.Literal(true),
  seconds: Schema.Finite,
  prepareSeconds: Schema.Finite,
  firstFrameMs: Schema.optionalKey(Schema.Finite),
  sustainedFps: Schema.optionalKey(Schema.Finite),
  drawnOn: Schema.Json,
  concurrency: Schema.Int,
  cpuSeconds: Schema.optionalKey(Schema.Finite),
  peakRssMiB: Schema.optionalKey(Schema.Finite),
})
const readRender = Schema.decodeEffect(Schema.fromJsonString(Render))

const Profile = Schema.Struct({
  nodes: Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      callFrame: Schema.Struct({ functionName: Schema.String, url: Schema.String, lineNumber: Schema.Int }),
    }),
  ),
  samples: Schema.Array(Schema.Int),
  timeDeltas: Schema.Array(Schema.Finite),
})
const readProfile = Schema.decodeEffect(Schema.fromJsonString(Profile))

// Self time of the sampled JavaScript stack, not the CPU time of all render
// workers. The same function can appear under many different callers.
export const hotSpots = (profile: typeof Profile.Type) => {
  const frames = new Map(profile.nodes.map(({ id, callFrame }) => [id, callFrame]))
  const functions = new Map<string, { file: string; line: number; name: string; selfMs: number; samples: number }>()
  const files = new Map<string, number>()
  for (const [index, id] of profile.samples.entries()) {
    const frame = frames.get(id)
    if (!frame || !frame.url) continue
    const { url: file, functionName: name, lineNumber } = frame
    const line = lineNumber + 1
    const key = JSON.stringify([file, line, name])
    const entry = functions.get(key) ?? { file, line, name, selfMs: 0, samples: 0 }
    const ms = (profile.timeDeltas[index] ?? 0) / 1000
    entry.selfMs += ms
    entry.samples++
    functions.set(key, entry)
    files.set(file, (files.get(file) ?? 0) + ms)
  }
  return {
    functions: [...functions.values()].sort((a, b) => b.selfMs - a.selfMs).slice(0, 20),
    files: [...files]
      .map(([file, selfMs]) => ({ file, selfMs }))
      .sort((a, b) => b.selfMs - a.selfMs)
      .slice(0, 20),
  }
}

class BenchmarkError extends Schema.TaggedError<BenchmarkError>()("BenchmarkError", { message: Schema.String }) {}

const textOf = Effect.fnUntraced(function* (command: ChildProcess.Command) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(command)
  const [stdout, log, status] = yield* Effect.all(
    [child.stdout.pipe(Stream.decodeText(), Stream.mkString), Ffmpeg.diagnostics(child), child.exitCode],
    { concurrency: 3 },
  )
  if (status !== 0) {
    return yield* new BenchmarkError({
      message: `Benchmark subprocess exited with ${status}. ${stdout.slice(-1024)} ${log}`,
    })
  }
  return stdout
}, Effect.scoped)

// Compare decoded frames. Container timestamps and encoder metadata don't
// change a picture, and equal file sizes don't imply equal pixels.
const hashes = (file: string) =>
  textOf(
    Ffmpeg.command(["-v", "error", "-i", file, "-map", "0:v:0", "-fps_mode", "passthrough", "-f", "framehash", "-"]),
  ).pipe(
    Effect.map((output) =>
      output
        .split("\n")
        .filter((line) => line.trim() && !line.startsWith("#"))
        .map((line) => line.split(",").at(-1)?.trim()),
    ),
  )

const optional = (flag: string, value: Option.Option<string>) => (Option.isSome(value) ? [flag, value.value] : [])
const run = Effect.fnUntraced(function* (
  cli: string,
  film: string,
  output: string,
  args: ReadonlyArray<string>,
  profile?: string,
) {
  const options =
    profile === undefined ? [] : ["--cpu-prof", `--cpu-prof-dir=${profile}`, "--cpu-prof-name=main.cpuprofile"]
  const text = yield* textOf(
    ChildProcess.make(process.execPath, [...options, cli, "render", film, "--json", "--output", output, ...args], {
      stdin: "ignore",
    }),
  )
  const report = yield* readRender(text)
  return { ...report, renderSeconds: report.seconds - report.prepareSeconds }
})

type Run = typeof Render.Type & { readonly renderSeconds: number }

const summary = (runs: ReadonlyArray<Run>) => ({
  runs,
  renderSeconds: distribution(runs.map((r) => r.renderSeconds)),
  prepareSeconds: distribution(runs.map((r) => r.prepareSeconds)),
  totalSeconds: distribution(runs.map((r) => r.seconds)),
})

export const benchmark = Command.make(
  "benchmark",
  {
    ...sourceArgs,
    shot: namedShot,
    range,
    silent: Flag.Boolean("silent").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Leave out audio in both renders"),
    ),
    concurrency: Flag.Int("concurrency").pipe(Flag.withSchema(Movie.Concurrency), Flag.withDefault(3)),
    runs: Flag.Int("runs").pipe(Flag.withSchema(Schema.Int.check(Schema.isGreaterThan(0))), Flag.withDefault(3)),
    against: Flag.File("against", { mustExist: true }).pipe(
      Flag.withDescription("Other corte CLI entry file, run with Bun in alternating order"),
      Flag.optional,
    ),
    baselineFilm: Flag.File("baseline-film", { mustExist: true }).pipe(
      Flag.withDescription("Film in the other installation, so its imports resolve to that version"),
      Flag.optional,
    ),
    profile: Flag.Boolean("profile").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Profile one extra render outside the timings for main-thread CPU samples by file and function",
      ),
    ),
  },
  Effect.fn("CLI.benchmark")(
    function* ({ film, shot, range, input, nest, silent, runs, concurrency, against, baselineFilm, profile }) {
      if (Option.isSome(baselineFilm) && Option.isNone(against)) {
        return yield* new BenchmarkError({ message: "Give --against the other corte CLI when using --baseline-film" })
      }
      const path = yield* Path.Path
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-benchmark-" })
      const cli = process.argv[1]
      if (!cli) return yield* new BenchmarkError({ message: "Run benchmark through the corte CLI" })
      const output = path.join(directory, "render.mp4")
      const args = [
        ...(Option.isSome(range) ? ["--range", yield* Schema.encodeEffect(RangeText)(range.value)] : []),
        ...optional("--raster-device", yield* RasterDevice),
        ...optional("--shot", shot),
        ...optional("--nest", nest),
        "--concurrency",
        String(concurrency),
        ...(silent ? ["--silent"] : []),
      ]
      if (Option.isSome(input)) {
        const props = path.join(directory, "input.json")
        yield* fs.writeFileString(props, JSON.stringify(input.value))
        args.push("--input", props)
      }
      const current = { cli, film, runs: new Array<Run>() }
      const baseline = Option.isSome(against)
        ? { cli: against.value, film: Option.getOrElse(baselineFilm, () => film), runs: new Array<Run>() }
        : undefined
      let reference: ReadonlyArray<string | undefined> | undefined
      const changed = new Set<number>()
      for (let i = 0; i < runs; i++) {
        const order = baseline === undefined ? [current] : i % 2 === 0 ? [baseline, current] : [current, baseline]
        for (const version of order) {
          version.runs.push(yield* run(version.cli, version.film, output, args))
          const picture = yield* hashes(output)
          if (picture.length === 0) {
            return yield* new BenchmarkError({ message: "FFmpeg returned no frames to compare" })
          }
          reference ??= picture
          for (let j = 0; j < Math.max(picture.length, reference.length); j++) {
            if (picture[j] !== reference[j]) changed.add(j)
          }
          yield* fs.remove(output)
        }
      }
      const cpu = profile
        ? yield* Effect.gen(function* () {
            yield* run(cli, film, output, args, directory)
            return hotSpots(yield* readProfile(yield* fs.readFileString(path.join(directory, "main.cpuprofile"))))
          })
        : undefined
      const result = summary(current.runs)
      const before = baseline && summary(baseline.runs)
      const pictures = { frames: reference?.length, differentOffsets: [...changed].sort((a, b) => a - b) }
      const line = (s: typeof result) =>
        `${s.renderSeconds.median.toFixed(3)}s render · ${s.prepareSeconds.median.toFixed(3)}s preparation · ${s.totalSeconds.median.toFixed(3)}s total`
      yield* say({ current: result, baseline: before, pictures, cpu }, [
        `Median of ${runs} · ${line(result)}`,
        ...(before ? [`Baseline · ${line(before)}`] : []),
        `${pictures.frames} decoded frames · ${changed.size} different offsets across runs`,
        ...(cpu?.functions
          .slice(0, 8)
          .map((f) => `${f.selfMs.toFixed(1)}ms sampled · ${f.name} · ${f.file}:${f.line}`) ?? []),
      ])
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription("Repeat a render, optionally compare another corte installation and check decoded pictures"),
)
