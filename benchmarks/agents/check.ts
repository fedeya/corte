import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Brief, type Colour, palette, type Spec, specOf, type Tone, Version, video } from "./spec.ts"

// Holds a rendered film to its brief without watching it: the frame shrunk to 16×9 cells tells its
// shot from the border's colour and the square from the center's, and the sound, resampled to
// 16 kHz, tells each tone by a Goertzel filter on 20 ms windows every 5 ms. Picture times are
// checked to a frame, sound times to 20 ms.
//
//   bun benchmarks/agents/check.ts dialogue initial film.mp4

export class CheckError extends Schema.TaggedError<CheckError>()("CheckError", { message: Schema.String }) {}

const pictureTolerance = 1
const soundTolerance = 0.02

const Probe = Schema.fromJsonString(
  Schema.Struct({
    streams: Schema.Array(
      Schema.Struct({
        codec_type: Schema.String,
        codec_name: Schema.String,
        width: Schema.optionalKey(Schema.Finite),
        height: Schema.optionalKey(Schema.Finite),
        r_frame_rate: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
)

/** One thing the brief asks for, and whether the film does it. */
export interface Assertion {
  readonly name: string
  readonly expected: string
  readonly measured: string
  readonly pass: boolean
}

export interface Report {
  readonly brief: Brief
  readonly version: Version
  readonly video: string
  readonly passed: boolean
  readonly failures: number
  readonly assertions: ReadonlyArray<Assertion>
}

const cells = { columns: 16, rows: 9 } as const

const colours: ReadonlyArray<Colour> = ["red", "blue", "green", "yellow", "white", "black"]

const nearest = (rgb: readonly [number, number, number]): Colour => {
  let best: Colour = "black"
  let distance = Number.POSITIVE_INFINITY
  for (const name of colours) {
    const [r, g, b] = palette[name]
    const d = (rgb[0] - r) ** 2 + (rgb[1] - g) ** 2 + (rgb[2] - b) ** 2
    if (d < distance) {
      distance = d
      best = name
    }
  }
  return best
}

/** Each frame's border colour, and whether its center is white. */
const framesOf = (raw: Uint8Array) => {
  const size = cells.columns * cells.rows * 3
  const frames: Array<{ readonly border: Colour; readonly square: boolean }> = []
  for (let offset = 0; offset + size <= raw.length; offset += size) {
    const at = (column: number, row: number) => {
      const index = offset + (row * cells.columns + column) * 3
      return [raw[index] ?? 0, raw[index + 1] ?? 0, raw[index + 2] ?? 0] as const
    }
    const mean = (points: ReadonlyArray<readonly [number, number]>) => {
      let [red, green, blue] = [0, 0, 0]
      for (const [column, row] of points) {
        const [r, g, b] = at(column, row)
        red += r
        green += g
        blue += b
      }
      return [red / points.length, green / points.length, blue / points.length] as const
    }
    const border: Array<readonly [number, number]> = []
    for (let column = 0; column < cells.columns; column++) border.push([column, 0], [column, cells.rows - 1])
    for (let row = 1; row < cells.rows - 1; row++) border.push([0, row], [cells.columns - 1, row])
    frames.push({
      border: nearest(mean(border)),
      square:
        nearest(
          mean([
            [7, 4],
            [8, 4],
          ]),
        ) === "white",
    })
  }
  return frames
}

/** Where a value runs on, as [start, end) indices. */
const runs = <A>(values: ReadonlyArray<A>) => {
  const found: Array<{ readonly value: A; readonly from: number; readonly to: number }> = []
  values.forEach((value, index) => {
    const last = found.at(-1)
    if (last !== undefined && last.value === value) found[found.length - 1] = { ...last, to: index + 1 }
    else found.push({ value, from: index, to: index + 1 })
  })
  return found
}

/** Where a sine of `hz` sounds in `samples`, in seconds: within 10 dB of its loudest, if it's heard at all. */
export const toneRuns = (samples: Float32Array, rate: number, hz: number) => {
  const size = Math.round(rate * 0.02)
  const hop = Math.round(rate * 0.005)
  const window = Float64Array.from({ length: size }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / size))
  const weight = window.reduce((sum, value) => sum + value, 0)
  const coefficient = 2 * Math.cos((2 * Math.PI * hz) / rate)
  const levels: Array<number> = []
  for (let start = 0; start + size <= samples.length; start += hop) {
    let previous = 0
    let before = 0
    for (let index = 0; index < size; index++) {
      const current = (samples[start + index] ?? 0) * (window[index] ?? 0) + coefficient * previous - before
      before = previous
      previous = current
    }
    const power = previous * previous + before * before - coefficient * previous * before
    levels.push(20 * Math.log10((2 * Math.sqrt(Math.max(power, 0))) / weight + 1e-12))
  }
  const loudest = Math.max(-Infinity, ...levels)
  if (loudest < -40) return []
  const center = (index: number) => (index * hop + size / 2) / rate
  const on = runs(levels.map((level) => level >= loudest - 10)).filter(({ value }) => value)
  const merged: Array<{ from: number; to: number }> = []
  for (const run of on) {
    const from = center(run.from)
    const to = center(run.to - 1)
    const last = merged.at(-1)
    if (last !== undefined && from - last.to < 0.03) last.to = to
    else merged.push({ from, to })
  }
  return merged.filter(({ from, to }) => to - from >= 0.01)
}

const frameOf = (seconds: number) => Math.round(seconds * video.fps)
const seconds = (value: number) => `${value.toFixed(3)} s`
const frames = (value: number) => `frame ${value}`

/** What a film's picture and sound are held to, against what was measured. */
export const assess = (
  spec: Spec,
  measured: {
    readonly format: { readonly width: number; readonly height: number; readonly fps: string; readonly codecs: string }
    readonly frames: ReadonlyArray<{ readonly border: Colour; readonly square: boolean }>
    readonly tones: ReadonlyMap<number, ReadonlyArray<{ readonly from: number; readonly to: number }>>
  },
): ReadonlyArray<Assertion> => {
  const assertions: Array<Assertion> = []
  const check = (name: string, expected: string, found: string, pass: boolean) =>
    assertions.push({ name, expected, measured: found, pass })
  const { format } = measured
  check(
    "format",
    `${video.width}×${video.height} at ${video.fps} fps, h264 and aac`,
    `${format.width}×${format.height} at ${format.fps} fps, ${format.codecs}`,
    format.width === video.width &&
      format.height === video.height &&
      format.fps === `${video.fps}/1` &&
      format.codecs === "h264 and aac",
  )
  const length = frameOf(spec.duration)
  check(
    "duration",
    frames(length),
    frames(measured.frames.length),
    Math.abs(measured.frames.length - length) <= pictureTolerance,
  )
  const shots = runs(measured.frames.map(({ border }) => border))
  check(
    "shot order",
    spec.shots.map(({ colour }) => colour).join(", "),
    shots.map(({ value }) => value).join(", "),
    shots.length === spec.shots.length && shots.every(({ value }, index) => value === spec.shots[index]?.colour),
  )
  spec.shots.forEach(({ colour, from }, index) => {
    if (index === 0) return
    const shot = shots.find(({ value }, found) => found > 0 && value === colour)
    check(
      `cut to ${colour}`,
      frames(frameOf(from)),
      shot === undefined ? "none" : frames(shot.from),
      shot !== undefined && Math.abs(shot.from - frameOf(from)) <= pictureTolerance,
    )
  })
  const squares = runs(measured.frames.map(({ square }) => square)).filter(({ value }) => value)
  check("squares", `${spec.squares.length}`, `${squares.length}`, squares.length === spec.squares.length)
  spec.squares.forEach(({ from, to }, index) => {
    const square = squares[index]
    check(
      `square ${index + 1}`,
      `${frames(frameOf(from))} to ${frameOf(to)}`,
      square === undefined ? "none" : `${frames(square.from)} to ${square.to}`,
      square !== undefined &&
        Math.abs(square.from - frameOf(from)) <= pictureTolerance &&
        Math.abs(square.to - frameOf(to)) <= pictureTolerance,
    )
  })
  const byHz = new Map<number, Array<Tone>>()
  for (const tone of spec.tones) byHz.set(tone.hz, [...(byHz.get(tone.hz) ?? []), tone])
  for (const [hz, expected] of byHz) {
    const heard = measured.tones.get(hz) ?? []
    check(`${hz} Hz count`, `${expected.length}`, `${heard.length}`, heard.length === expected.length)
    expected.forEach(({ from, to }, index) => {
      const run = heard[index]
      // A short burst is checked by its start: its end is within a window of it.
      const long = to - from >= 0.2
      check(
        `${hz} Hz ${index + 1}`,
        long ? `${seconds(from)} to ${seconds(to)}` : `from ${seconds(from)}`,
        run === undefined ? "none" : long ? `${seconds(run.from)} to ${seconds(run.to)}` : `from ${seconds(run.from)}`,
        run !== undefined &&
          Math.abs(run.from - from) <= soundTolerance &&
          (!long || Math.abs(run.to - to) <= soundTolerance),
      )
    })
  }
  return assertions
}

/** Measures a rendered film and holds it to its brief. */
export const checkVideo = Effect.fn("AgentPilot.check")(function* (brief: Brief, version: Version, file: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  if (!(yield* fs.exists(file))) return yield* new CheckError({ message: `There's no film at ${file}` })
  const probe = yield* Schema.decodeEffect(Probe)(
    yield* spawner.string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,codec_name,width,height,r_frame_rate",
        "-of",
        "json",
        file,
      ]),
    ),
  )
  const picture = probe.streams.find(({ codec_type }) => codec_type === "video")
  const sound = probe.streams.find(({ codec_type }) => codec_type === "audio")
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "agent-pilot-" })
  const raw = path.join(directory, "frames.raw")
  const pcm = path.join(directory, "sound.f32")
  const run = (args: ReadonlyArray<string>) =>
    spawner
      .exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-y", ...args]))
      .pipe(
        Effect.flatMap((code) =>
          code === 0 ? Effect.void : new CheckError({ message: `ffmpeg ${args.join(" ")} exited with ${code}` }),
        ),
      )
  yield* run([
    "-i",
    file,
    "-map",
    "0:v:0",
    "-vf",
    `scale=${cells.columns}:${cells.rows}:flags=area`,
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    raw,
  ])
  const rate = 16_000
  let samples: Float32Array = new Float32Array(0)
  if (sound !== undefined) {
    yield* run(["-i", file, "-map", "0:a:0", "-ac", "1", "-ar", `${rate}`, "-f", "f32le", pcm])
    const bytes = yield* fs.readFile(pcm)
    samples = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4))
  }
  const spec = specOf(brief, version)
  const hertz = [...new Set(spec.tones.map(({ hz }) => hz))]
  const assertions = assess(spec, {
    format: {
      width: picture?.width ?? 0,
      height: picture?.height ?? 0,
      fps: picture?.r_frame_rate ?? "none",
      codecs: `${picture?.codec_name ?? "no video"} and ${sound?.codec_name ?? "no audio"}`,
    },
    frames: framesOf(yield* fs.readFile(raw)),
    tones: new Map(hertz.map((hz) => [hz, toneRuns(samples, rate, hz)])),
  })
  const failures = assertions.filter(({ pass }) => !pass).length
  return { brief, version, video: file, passed: failures === 0, failures, assertions } satisfies Report
}, Effect.scoped)

if (import.meta.main) {
  const [brief, version, file] = process.argv.slice(2)
  Effect.gen(function* () {
    const report = yield* checkVideo(
      yield* Schema.decodeUnknownEffect(Brief)(brief),
      yield* Schema.decodeUnknownEffect(Version)(version),
      file ?? "",
    )
    yield* Console.log(JSON.stringify(report, null, 2))
    if (!report.passed) process.exitCode = 1
  }).pipe(Effect.provide(BunServices.layer), BunRuntime.runMain)
}
