import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Duration, Effect, Equal, FileSystem, Path, Schema, Stdio, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { renderAsync } from "@resvg/resvg-js"
import { Composition, Resvg } from "corte-video"
import { Viewport } from "corte-video/Scene"

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Manifest = Schema.Struct({
  ...Viewport.fields,
  frames: Schema.Int.check(Schema.isGreaterThan(0)),
  warmup: NonNegativeInt,
  fontPath: Schema.NonEmptyString,
  fontFamily: Schema.NonEmptyString,
  imagePaths: Schema.Array(Schema.NonEmptyString),
  samples: Schema.Array(NonNegativeInt),
})
const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest))
type Manifest = typeof Manifest.Type

const Milliseconds = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const Timing = Schema.Struct({
  frames: NonNegativeInt,
  totalMs: Milliseconds,
  stages: Schema.NullOr(Schema.Struct({ parseMs: Milliseconds, drawReadbackMs: Milliseconds })),
})
const decodeTiming = Schema.decodeUnknownEffect(Schema.fromJsonString(Timing))
const decodeRss = Schema.decodeUnknownEffect(Schema.FiniteFromString.check(Schema.isGreaterThan(0)))

class BenchmarkError extends Schema.TaggedError<BenchmarkError>()("BenchmarkError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

type Backend = "resvg" | "skia-cpu"
const backends: ReadonlyArray<Backend> = ["resvg", "skia-cpu"]
const frameName = (index: number) => `frame-${String(index).padStart(3, "0")}`

const runProcess = Effect.fn("RasterBenchmark.runProcess")(function* (program: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(ChildProcess.make(program, args, { forceKillAfter: "2 seconds" }))
  const [code, stdout, stderr] = yield* Effect.all(
    [
      child.exitCode,
      child.stdout.pipe(Stream.decodeText(), Stream.mkString),
      child.stderr.pipe(Stream.decodeText(), Stream.mkString),
    ],
    { concurrency: 3 },
  )
  if (code !== 0) {
    return yield* new BenchmarkError({
      message: `${program} ${args[0] ?? ""} exited with code ${code}\n${stderr.trim()}`,
    })
  }
  return { stdout, stderr }
}, Effect.scoped)

const resvgWorker = Effect.fn("RasterBenchmark.resvg")(function* (directory: string, samples: string | undefined) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const manifest = yield* fs.readFileString(path.join(directory, "manifest.json")).pipe(Effect.flatMap(decodeManifest))
  // The fixtures are SVG files, so this drives resvg-js directly, as the Rust harness drives Skia.
  const font = { fontFiles: [manifest.fontPath], loadSystemFonts: false, defaultFontFamily: manifest.fontFamily }
  const rgba = (svg: string) =>
    Effect.tryPromise({
      try: (signal) => renderAsync(svg, { font, background: "#000000" }, signal),
      catch: (cause) => new BenchmarkError({ message: "resvg could not rasterize a fixture", cause }),
    }).pipe(Effect.map((image): Uint8Array => image.pixels))
  const readSvg = (index: number) => fs.readFileString(path.join(directory, `${frameName(index)}.svg`))
  for (let index = 0; index < manifest.warmup; index++) {
    yield* rgba(yield* readSvg(index))
  }

  let totalMs = 0
  for (let index = 0; index < manifest.frames; index++) {
    const svg = yield* readSvg(index)
    const [elapsed, pixels] = yield* Effect.timed(rgba(svg))
    totalMs += Duration.toMillis(elapsed)
    if (samples !== undefined && manifest.samples.includes(index)) {
      yield* fs.writeFile(path.join(samples, `${frameName(index)}.rgba`), pixels)
    }
  }
  if (samples !== undefined) {
    for (const index of [...manifest.samples].reverse()) {
      const reference = yield* fs.readFile(path.join(samples, `${frameName(index)}.rgba`))
      const pixels = yield* rgba(yield* readSvg(index))
      if (!Equal.equals(reference, pixels)) {
        return yield* new BenchmarkError({ message: `resvg seek changed pixels at frame ${index}` })
      }
    }
  }
  yield* Console.log(JSON.stringify({ frames: manifest.frames, totalMs, stages: null }))
})

const prepareFixture = Effect.fn("RasterBenchmark.prepareFixture")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { default: showcase, files } = yield* Effect.tryPromise({
    try: () => import("../examples/showcase/Showcase.ts"),
    catch: (cause) => new BenchmarkError({ message: "Could not load the showcase", cause }),
  })
  const { video, sceneAt, assets } = yield* Composition.prepare(showcase)
  const toSvg = Resvg.svg(assets)
  const { fonts, images } = files
  const [first] = fonts ?? []
  const fontFamily = first?.name ?? "Inter"
  const font = first?.origin._tag === "File" ? first.origin.file : ""
  const absolutePath = (file: string | URL) =>
    typeof file === "string" ? Effect.succeed(path.resolve(file)) : path.fromFileUrl(file)
  const fontPath = yield* absolutePath(font)
  const imagePaths = yield* Effect.forEach(images, (image) => absolutePath(image.file))
  const manifest: Manifest = {
    width: video.width,
    height: video.height,
    frames: video.durationInFrames,
    warmup: 20,
    fontPath,
    fontFamily,
    imagePaths,
    samples: [0, 149, 150, 299],
  }

  for (let index = 0; index < manifest.frames; index++) {
    const scene = yield* sceneAt(Composition.FrameIndex.make(index))
    const svg = yield* toSvg(scene)
    yield* fs.writeFileString(path.join(directory, `${frameName(index)}.svg`), svg)
  }
  yield* fs.writeFileString(path.join(directory, "manifest.json"), JSON.stringify(manifest))
  return manifest
})

const measure = Effect.fn("RasterBenchmark.measure")(function* (command: ReadonlyArray<string>, frames: number) {
  const [wall, { stdout, stderr }] = yield* Effect.timed(runProcess("/usr/bin/time", ["-l", ...command]))
  const timing = yield* decodeTiming(stdout.trim())
  if (timing.frames !== frames) {
    return yield* new BenchmarkError({ message: `Expected ${frames} frames; renderer reported ${timing.frames}` })
  }
  const peak = /^\s*(\d+)\s+maximum resident set size$/m.exec(stderr)
  const bytes = yield* decodeRss(peak?.[1])
  return { ...timing, wallMs: Duration.toMillis(wall), peakRssMiB: bytes / (1024 * 1024) }
})

const compareRgba = (reference: Uint8Array, candidate: Uint8Array) => {
  const left = new DataView(reference.buffer, reference.byteOffset, reference.byteLength)
  const right = new DataView(candidate.buffer, candidate.byteOffset, candidate.byteLength)
  let total = 0
  let over40 = 0
  let alphaChanged = 0
  for (let offset = 0; offset < reference.length; offset += 4) {
    const red = Math.abs(left.getUint8(offset) - right.getUint8(offset))
    const green = Math.abs(left.getUint8(offset + 1) - right.getUint8(offset + 1))
    const blue = Math.abs(left.getUint8(offset + 2) - right.getUint8(offset + 2))
    total += red + green + blue
    if (Math.max(red, green, blue) > 40) over40++
    if (left.getUint8(offset + 3) !== right.getUint8(offset + 3)) alphaChanged++
  }
  const pixels = reference.length / 4
  return { meanRgbError: total / (pixels * 3), pixelsOver40Pct: (over40 / pixels) * 100, alphaChanged }
}

const showsProgressLayer = (rgba: Uint8Array, width: number) => {
  const pixels = new DataView(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const row = 913 * width * 4
  return pixels.getUint32(row + 200 * 4) === 0x89_ea_c6_ff && pixels.getUint32(row + 1500 * 4) === 0x26_37_43_ff
}

const inspectSamples = Effect.fn("RasterBenchmark.inspectSamples")(function* (
  directory: string,
  output: string,
  manifest: Manifest,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const filename = (backend: Backend, index: number) => path.join(directory, backend, `${frameName(index)}.rgba`)
  const expectedBytes = manifest.width * manifest.height * 4
  const discrepancies = []
  for (const index of manifest.samples) {
    const baseline = yield* fs.readFile(filename("resvg", index))
    for (const backend of backends) {
      const sample = backend === "resvg" ? baseline : yield* fs.readFile(filename(backend, index))
      if (sample.length !== expectedBytes) {
        return yield* new BenchmarkError({ message: `Invalid RGBA sample dimensions: ${backend}, frame ${index}` })
      }
      if (index === 150 && !showsProgressLayer(sample, manifest.width)) {
        return yield* new BenchmarkError({
          message: `${backend} drew the progress bar in the wrong order at frame ${index}`,
        })
      }
      if (backend !== "resvg") discrepancies.push({ backend, frame: index, ...compareRgba(baseline, sample) })
    }
  }

  for (const backend of backends) {
    for (const index of [149, 150]) {
      yield* runProcess("ffmpeg", [
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pixel_format",
        "rgba",
        "-video_size",
        `${manifest.width}x${manifest.height}`,
        "-i",
        filename(backend, index),
        "-frames:v",
        "1",
        "-update",
        "1",
        path.join(output, `${backend}-${index}.png`),
      ])
    }
  }
  return discrepancies
})

const summarize = (first: number, second: number, third: number) => {
  const min = Math.min(first, second, third)
  const max = Math.max(first, second, third)
  return `${(first + second + third - min - max).toFixed(2)} (${min.toFixed(2)}–${max.toFixed(2)})`
}

const benchmark = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const binary = yield* path.fromFileUrl(
    new URL("../packages/skia/native/target/release/video-skia-benchmark", import.meta.url),
  )
  if (!(yield* fs.exists(binary))) {
    return yield* new BenchmarkError({
      message:
        "Build the benchmark first: cargo build --release --locked --manifest-path packages/skia/native/Cargo.toml",
    })
  }
  const script = yield* path.fromFileUrl(new URL(import.meta.url))
  const output = path.resolve("out/raster-benchmark")
  yield* fs.makeDirectory(output, { recursive: true })
  const directory = yield* fs.makeTempDirectoryScoped({ directory: output, prefix: ".raster-" })
  const manifest = yield* prepareFixture(directory)
  const commandFor = (backend: Backend): [string, ...Array<string>] =>
    backend === "resvg" ? ["bun", script, "--resvg-worker", directory] : [binary, backend, directory]

  const report = yield* Effect.forEach(
    backends,
    Effect.fnUntraced(function* (backend) {
      const command = commandFor(backend)
      yield* Console.log(`Measuring ${backend}: ${manifest.frames} frames × 3 fresh processes`)
      const [first, second, third] = yield* Effect.all([
        measure(command, manifest.frames),
        measure(command, manifest.frames),
        measure(command, manifest.frames),
      ])
      yield* Console.log(
        `${backend}: ${summarize(first.totalMs, second.totalMs, third.totalMs)} ms render · ` +
          `${summarize(first.wallMs, second.wallMs, third.wallMs)} ms wall · ` +
          `${summarize(first.peakRssMiB, second.peakRssMiB, third.peakRssMiB)} MiB peak RSS`,
      )
      return { backend, runs: [first, second, third] }
    }),
  )
  for (const backend of backends) {
    const samples = path.join(directory, backend)
    yield* fs.makeDirectory(samples)
    const [program, ...args] = commandFor(backend)
    yield* runProcess(program, [...args, samples])
  }
  const fidelity = yield* inspectSamples(directory, output, manifest)
  const { width, height, frames, warmup, samples, fontFamily } = manifest
  yield* fs.writeFileString(
    path.join(output, "report.json"),
    JSON.stringify(
      { fixture: { width, height, frames, warmup, samples, fontFamily }, renderers: report, fidelity },
      null,
      2,
    ) + "\n",
  )
  yield* Console.log(`Fidelity and raw measurements: ${path.join(output, "report.json")}`)
})

const main = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  const args = yield* stdio.args
  const [mode, directory, samples] = args
  if (mode === "--resvg-worker" && directory !== undefined) return yield* resvgWorker(directory, samples)
  if (args.length !== 0) return yield* new BenchmarkError({ message: "Usage: bun run benchmark:raster" })
  return yield* benchmark
}).pipe(Effect.scoped, Effect.provide([BunServices.layer, FetchHttpClient.layer]))

BunRuntime.runMain(main)
