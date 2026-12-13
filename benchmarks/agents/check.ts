import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Brief, type Colour, demo, palette, type Spec, specOf, type Tone, Version, video } from "./spec.ts"

// Holds a rendered film to its brief without watching it: the frame shrunk to 16×9 cells of 40 px
// tells its shot from the border's colour, every cell away from the square holding it too, and the
// square from the cells it covers whole and the
// ones around it; the sound, resampled to 16 kHz, tells each tone by a Goertzel filter on 20 ms
// windows every 5 ms, and anything else by its level where the brief's sounds are silent. Picture
// times are checked to a frame, sound times to 20 ms.
//
//   bun benchmarks/agents/check.ts dialogue initial film.mp4

export class CheckError extends Schema.TaggedError<CheckError>()("CheckError", { message: Schema.String }) {}

const pictureTolerance = 1
const soundTolerance = 0.02
// How much longer than its picture a film may last: AAC ends on a whole packet of 1,024 samples.
const lengthTolerance = 0.05
// Where the brief's sounds are silent, nothing louder than this, in dBFS, a window.
const silenceFloor = -45
// How far around each expected tone its sound may spread once encoded.
const toneMargin = 0.05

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
    format: Schema.Struct({ duration: Schema.optionalKey(Schema.FiniteFromString) }),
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

const colours: ReadonlyArray<Colour> = ["red", "blue", "green", "yellow", "white", "black", "magenta"]

// How far a channel may stray from the palette's colour and still be it: the pilot's films, at the
// square's edges, are up to 61 off; a primary dimmed to 140 is 115 off.
const colourTolerance = 80

/** A frame cell's colour: the palette's nearest, or `"other"` past `colourTolerance` from all of them. */
type Seen = Colour | "other"

export const nearest = (rgb: readonly [number, number, number]): Seen => {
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
  const [r, g, b] = palette[best]
  const off = Math.max(Math.abs(rgb[0] - r), Math.abs(rgb[1] - g), Math.abs(rgb[2] - b))
  return off > colourTolerance ? "other" : best
}

/**
 * Where the 120 px square shows: the 640×360 frame's 40 px cells it covers whole (columns 7 and 8,
 * rows 3 to 5), and the ones beside them it mustn't reach (columns 5 and 10, rows 2 and 6).
 */
const squareCells = {
  inside: [7, 8].flatMap((column) => [3, 4, 5].map((row) => [column, row] as const)),
  around: [
    ...[3, 4, 5].flatMap((row) => [[5, row] as const, [10, row] as const]),
    ...[7, 8].flatMap((column) => [[column, 2] as const, [column, 6] as const]),
  ],
}

/** Whether a frame shows the square, none, or something white of another size. */
type Square = "square" | "none" | "misshapen"

/** What the checker sees of a frame. */
interface Frame {
  readonly border: Seen
  /** Every cell away from the square, and from demo.mp4's code on its frames, has the border's colour. */
  readonly filled: boolean
  readonly square: Square
  /** On a frame of demo.mp4, the index of its frame it shows, from its code: none if the code can't be read. */
  readonly code?: number
}

const isCode = (column: number, row: number) => row === demo.code.row && demo.code.columns.includes(column)

/** Each frame's border colour, whether every cell away from the square has it, and whether it shows the square. */
const framesOf = (raw: Uint8Array) => {
  const size = cells.columns * cells.rows * 3
  const frames: Array<Frame> = []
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
    const white = ([column, row]: readonly [number, number]) => nearest(at(column, row)) === "white"
    const center = nearest(
      mean([
        [7, 4],
        [8, 4],
      ]),
    )
    // The square covers part of columns 6 to 9 and rows 3 to 5; every other cell is the shot's.
    const shot = nearest(mean(border))
    let filled = true
    for (let column = 0; column < cells.columns; column++) {
      for (let row = 0; row < cells.rows; row++) {
        const square = column >= 6 && column <= 9 && row >= 3 && row <= 5
        if (!square && !(shot === "magenta" && isCode(column, row)) && nearest(at(column, row)) !== shot) filled = false
      }
    }
    const bits = demo.code.columns.map((column) => nearest(at(column, demo.code.row)))
    const code =
      shot === "magenta" && bits.every((bit) => bit === "white" || bit === "black")
        ? bits.reduce((index, bit) => index * 2 + (bit === "white" ? 1 : 0), 0)
        : undefined
    frames.push({
      border: shot,
      filled,
      ...(code === undefined ? {} : { code }),
      square:
        center !== "white"
          ? "none"
          : squareCells.inside.every(white) && !squareCells.around.some(white)
            ? "square"
            : "misshapen",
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

/**
 * Where `samples` are louder than `floor` dBFS outside `expected`, in seconds: 20 ms windows every
 * 5 ms, each wholly outside the expected sounds grown by `margin`.
 */
export const noiseRuns = (
  samples: Float32Array,
  rate: number,
  expected: ReadonlyArray<{ readonly from: number; readonly to: number }>,
  floor: number,
  margin: number,
) => {
  const size = Math.round(rate * 0.02)
  const hop = Math.round(rate * 0.005)
  const loud: Array<{ from: number; to: number; level: number }> = []
  for (let start = 0; start + size <= samples.length; start += hop) {
    const from = start / rate
    const to = (start + size) / rate
    if (expected.some((tone) => from < tone.to + margin && to > tone.from - margin)) continue
    let power = 0
    for (let index = start; index < start + size; index++) power += (samples[index] ?? 0) ** 2
    const level = 10 * Math.log10(power / size + 1e-24)
    if (level <= floor) continue
    const last = loud.at(-1)
    if (last !== undefined && from <= last.to) {
      last.to = to
      last.level = Math.max(last.level, level)
    } else loud.push({ from, to, level })
  }
  return loud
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
    readonly frames: ReadonlyArray<Frame>
    /** How long the file plays, its sound included, in seconds. */
    readonly length: number
    readonly tones: ReadonlyMap<number, ReadonlyArray<{ readonly from: number; readonly to: number }>>
    /** Sound where the brief's sounds are silent. */
    readonly noise: ReadonlyArray<{ readonly from: number; readonly to: number; readonly level: number }>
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
  // A picture of the right length can come with sound that plays on, silent, past it.
  check(
    "length",
    seconds(spec.duration),
    seconds(measured.length),
    Math.abs(measured.length - spec.duration) <= pictureTolerance / video.fps + lengthTolerance,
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
  const unfilled = measured.frames.flatMap(({ filled }, index) => (filled ? [] : [index]))
  check(
    "shots fill the frame",
    "each frame one flat colour, but for the square",
    unfilled.length === 0
      ? "as asked"
      : `another colour inside on ${unfilled.length} frames, from ${frames(unfilled[0] ?? 0)}`,
    unfilled.length === 0,
  )
  const misshapen = measured.frames.flatMap(({ square }, index) => (square === "misshapen" ? [index] : []))
  check(
    "square's size",
    "120×120 px at the center, or nothing white",
    misshapen.length === 0
      ? "as asked"
      : `another white shape on ${misshapen.length} frames, from ${frames(misshapen[0] ?? 0)}`,
    misshapen.length === 0,
  )
  const squares = runs(measured.frames.map(({ square }) => square === "square")).filter(({ value }) => value)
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
  // Each frame of demo.mp4 shows the frame its stretch places there, to a frame: the first and last
  // of a stretch aside, which the cuts' own tolerance covers.
  spec.footage.forEach(({ at, from, to, rate }, index) => {
    const first = frameOf(at)
    const last = frameOf(at + (to - from) / rate)
    const off: Array<{ readonly frame: number; readonly shows: number | undefined; readonly expected: number }> = []
    for (let frame = first + 1; frame < last - 1; frame++) {
      const expected = Math.floor((from + (frame / video.fps - at) * rate) * demo.fps + 1e-6)
      const shows = measured.frames[frame]?.code
      if (shows === undefined || Math.abs(shows - expected) > pictureTolerance) off.push({ frame, shows, expected })
    }
    const [wrong] = off
    check(
      `footage ${index + 1} picture`,
      `demo.mp4's frames ${Math.floor(from * demo.fps)} to ${Math.ceil(to * demo.fps) - 1}, each where its time falls`,
      wrong === undefined
        ? "as placed"
        : `${off.length} frames off, the first ${frames(wrong.frame)} showing ${wrong.shows === undefined ? "no frame of it" : `its frame ${wrong.shows}`} for ${wrong.expected}`,
      wrong === undefined,
    )
  })
  const byHz = new Map<number, Array<Tone>>()
  for (const tone of spec.tones) byHz.set(tone.hz, [...(byHz.get(tone.hz) ?? []), tone])
  for (const [hz, expected] of byHz) {
    // Footage played faster or slower may keep its pitch or move with its speed: whichever is heard.
    const pitched = expected[0]?.pitched
    const own = measured.tones.get(hz) ?? []
    const heard = own.length === 0 && pitched !== undefined ? (measured.tones.get(pitched) ?? []) : own
    check(`${hz} Hz count`, `${expected.length}`, `${heard.length}`, heard.length === expected.length)
    expected.forEach(({ from, to }, index) => {
      const run = heard[index]
      // A burst as short as a click's 30 ms is timed at both ends too: the windows find it 15 to 20
      // ms long, starting 5 ms late.
      check(
        `${hz} Hz ${index + 1}`,
        `${seconds(from)} to ${seconds(to)}`,
        run === undefined ? "none" : `${seconds(run.from)} to ${seconds(run.to)}`,
        run !== undefined && Math.abs(run.from - from) <= soundTolerance && Math.abs(run.to - to) <= soundTolerance,
      )
    })
  }
  const [first] = measured.noise
  check(
    "nothing else heard",
    `silence, below ${silenceFloor} dBFS, outside the brief's sounds`,
    first === undefined
      ? "silence"
      : `${measured.noise.length} sounds, the first from ${seconds(first.from)} to ${seconds(first.to)} at ${first.level.toFixed(1)} dBFS`,
    first === undefined,
  )
  return assertions
}

/** One RGB value per cell per frame, plus mono samples for both agent benchmarks. */
export const measureVideo = Effect.fn("AgentPilot.measure")(function* (
  file: string,
  grid: { readonly columns: number; readonly rows: number } = cells,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  if (!(yield* fs.exists(file))) return yield* new CheckError({ message: `There's no film at ${file}` })
  // A file ffprobe can't read is a film that fails, not a checker that does.
  const probe = yield* Schema.decodeEffect(Probe)(
    yield* spawner.string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,codec_name,width,height,r_frame_rate:format=duration",
        "-of",
        "json",
        file,
      ]),
    ),
  ).pipe(Effect.mapError(() => new CheckError({ message: `ffprobe can't read ${file} as a film` })))
  const picture = probe.streams.find(({ codec_type }) => codec_type === "video")
  const sound = probe.streams.find(({ codec_type }) => codec_type === "audio")
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "agent-pilot-" })
  const raw = path.join(directory, "frames.raw")
  const pcm = path.join(directory, "sound.f32")
  const run = (args: ReadonlyArray<string>) =>
    spawner
      .exitCode(
        ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], { forceKillAfter: "2 seconds" }),
      )
      .pipe(
        Effect.timeoutOrElse({
          duration: "1 minute",
          orElse: () => new CheckError({ message: `ffmpeg ${args.join(" ")} didn't end in a minute` }),
        }),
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
    `scale=${grid.columns}:${grid.rows}:flags=area`,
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
  return { picture, sound, duration: probe.format.duration, rgb: yield* fs.readFile(raw), samples, rate }
}, Effect.scoped)

/** Measures a rendered film and holds it to its brief. */
export const checkVideo = Effect.fn("AgentPilot.check")(function* (brief: Brief, version: Version, file: string) {
  const { picture, sound, duration, rgb, samples, rate } = yield* measureVideo(file)
  const pictures = framesOf(rgb)
  const spec = specOf(brief, version)
  const hertz = [...new Set(spec.tones.flatMap(({ hz, pitched }) => (pitched === undefined ? [hz] : [hz, pitched])))]
  const assertions = assess(spec, {
    format: {
      width: picture?.width ?? 0,
      height: picture?.height ?? 0,
      fps: picture?.r_frame_rate ?? "none",
      codecs: `${picture?.codec_name ?? "no video"} and ${sound?.codec_name ?? "no audio"}`,
    },
    frames: pictures,
    // The longest of the file, its picture and its sound: a player plays until the last ends.
    length: Math.max(duration ?? 0, pictures.length / video.fps, samples.length / rate),
    tones: new Map(hertz.map((hz) => [hz, toneRuns(samples, rate, hz)])),
    noise: noiseRuns(samples, rate, spec.tones, silenceFloor, toneMargin),
  })
  const failures = assertions.filter(({ pass }) => !pass).length
  return { brief, version, video: file, passed: failures === 0, failures, assertions } satisfies Report
})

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
