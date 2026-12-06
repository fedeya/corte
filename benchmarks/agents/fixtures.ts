import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Brief, demo, fixtures, palette, specOf, Version, video, wav } from "./spec.ts"

// The sounds a brief supplies, and a reference film that does exactly what the brief asks, made
// with ffmpeg alone: the checker must pass it, and fail it once a cut moves.
//
//   bun benchmarks/agents/fixtures.ts dialogue initial run/assets
//   bun benchmarks/agents/fixtures.ts dialogue initial out/reference.mp4 --reference

export class ReferenceError extends Schema.TaggedError<ReferenceError>()("ReferenceError", {
  message: Schema.String,
}) {}

/** Runs ffmpeg, failing with what it was asked when it fails or hangs: its process is killed then. */
const ffmpegRun = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner
    .exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], { forceKillAfter: "2 seconds" }))
    .pipe(
      Effect.timeoutOrElse({
        duration: "1 minute",
        orElse: () => new ReferenceError({ message: `ffmpeg ${args.join(" ")} didn't end in a minute` }),
      }),
    )
  if (code !== 0) return yield* new ReferenceError({ message: `ffmpeg ${args.join(" ")} exited with ${code}` })
})

/**
 * Writes demo.mp4, as `demo` describes it: each frame drawn 16×9, a pixel a cell, and scaled up
 * without smoothing, its sound from the same tones as the briefs' WAVs. Encoded bit-exact, so a
 * revision that writes it again changes nothing.
 */
const writeDemo = Effect.fn("AgentPilot.writeDemo")(function* (output: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "agent-pilot-demo-" })
  const frames = demo.seconds * demo.fps
  const cells = 16 * 9
  const raw = new Uint8Array(frames * cells * 3)
  for (let frame = 0; frame < frames; frame++) {
    for (let cell = 0; cell < cells; cell++) {
      const [column, row] = [cell % 16, Math.floor(cell / 16)]
      const bit = demo.code.columns.indexOf(column)
      const colour =
        row === demo.code.row && bit >= 0
          ? (frame >> (demo.code.columns.length - 1 - bit)) & 1
            ? palette.white
            : palette.black
          : palette.magenta
      raw.set(colour, (frame * cells + cell) * 3)
    }
  }
  const pixels = path.join(directory, "frames.raw")
  const sound = path.join(directory, demo.sound.file)
  yield* fs.writeFile(pixels, raw)
  yield* fs.writeFile(sound, wav(demo.sound))
  const pictureIn = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "16x9", "-r", `${demo.fps}`, "-i", pixels]
  const scaled = ["-vf", `scale=${video.width}:${video.height}:flags=neighbor,format=yuv420p`]
  const encoded = ["-c:v", "libx264", "-crf", "18", "-c:a", "aac", "-ac", "2", "-b:a", "192k"]
  const exactly = ["-fflags", "+bitexact", "-flags:v", "+bitexact", "-flags:a", "+bitexact", "-map_metadata", "-1"]
  yield* ffmpegRun([...pictureIn, "-i", sound, ...scaled, ...encoded, ...exactly, output])
}, Effect.scoped)

/** Writes the brief's sounds at a version into `directory`, and demo.mp4 for the footage brief. */
export const writeFixtures = Effect.fn("AgentPilot.writeFixtures")(function* (
  brief: Brief,
  version: Version,
  directory: string,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(directory, { recursive: true })
  for (const fixture of fixtures(brief, version)) yield* fs.writeFile(path.join(directory, fixture.file), wav(fixture))
  if (brief === "footage") yield* writeDemo(path.join(directory, demo.file))
})

const hex = {
  red: "FF0000",
  blue: "0000FF",
  green: "00FF00",
  yellow: "FFFF00",
  white: "FFFFFF",
  black: "000000",
  magenta: "FF00FF",
}

/** What a reference film gets wrong on purpose, for the checker to catch. */
export interface Faults {
  /** Every time after the first shot moved by this many seconds. */
  readonly shift?: number
  /** The square drawn this size instead of 120 by 120. */
  readonly square?: { readonly width: number; readonly height: number }
  /** A sine of this many hertz heard from start to end, under the brief's sounds. */
  readonly extra?: number
  /** A supplied sound played on for this many seconds past its end, as a burst that doesn't stop. */
  readonly ringing?: { readonly file: string; readonly seconds: number }
  /** A supplied sound cut off after this many seconds. */
  readonly cut?: { readonly file: string; readonly seconds: number }
  /** Each shot's colour only round the frame's edge, 40 px wide, and black inside. */
  readonly hollow?: boolean
  /** Each shot's colour dimmed to 140 where the brief's has 255: dark red for red. */
  readonly dim?: boolean
  /** The sound padded with silence to this many seconds, past the picture's end. */
  readonly padded?: number
  /** demo.mp4's sound played this many seconds after its picture, as a film out of sync. */
  readonly soundLate?: number
  /** demo.mp4's picture taken from this many seconds later than its sound. */
  readonly pictureAhead?: number
  /** demo.mp4's sound taken from this many seconds away from its picture, both placed where they should be. */
  readonly soundFrom?: number
  /** Not a fault: demo.mp4's sound played faster or slower as a tape plays it, its pitch following. */
  readonly tape?: boolean
}

/** A film that does what the brief asks, from its spec, but for `faults`, which the checker must fail. */
export const writeReference = Effect.fn("AgentPilot.writeReference")(function* (
  brief: Brief,
  version: Version,
  output: string,
  faults: Faults = {},
) {
  const shift = faults.shift ?? 0
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "agent-pilot-reference-" })
  yield* writeFixtures(brief, version, directory)
  const spec = specOf(brief, version)
  const moved = (seconds: number) => (seconds === 0 ? 0 : seconds + shift)
  const { width, height, fps } = video
  // demo.mp4, when the brief places it, is the input after the sounds.
  const demoInput = spec.sounds.length
  const footage = spec.footage[0]
  const shots = spec.shots.map(({ colour, from }, index) => {
    const to = spec.shots[index + 1]?.from ?? spec.duration
    const length = (moved(to) - moved(from)).toFixed(6)
    if (colour === "magenta" && footage !== undefined) {
      const start = footage.from + (faults.pictureAhead ?? 0)
      const end = start + Number(length) * footage.rate
      return `[${demoInput}:v]trim=start=${start.toFixed(6)}:end=${end.toFixed(6)},setpts=(PTS-STARTPTS)/${footage.rate},fps=${fps},format=yuv420p,setsar=1[s${index}]`
    }
    const shown = faults.dim === true ? hex[colour].replaceAll("FF", "8C") : hex[colour]
    return `color=c=0x${shown}:s=${width}x${height}:r=${fps}:d=${length},format=yuv420p,setsar=1[s${index}]`
  })
  const square = faults.square ?? { width: 120, height: 120 }
  const hollow = faults.hollow === true ? [`drawbox=x=40:y=40:w=${width - 80}:h=${height - 80}:color=black:t=fill`] : []
  const boxes = spec.squares.map(
    ({ from, to }) =>
      `drawbox=x=${(width - square.width) / 2}:y=${(height - square.height) / 2}:w=${square.width}:h=${square.height}:color=white:t=fill:` +
      `enable='gte(t,${moved(from).toFixed(6)})*lt(t,${(moved(to) - 0.001).toFixed(6)})'`,
  )
  const sounds = spec.sounds.map(({ file, at }, index) => {
    const delay = Math.round(moved(at) * 1000)
    const cut = faults.cut?.file === file ? `atrim=0:${faults.cut.seconds.toFixed(6)},` : ""
    return `[${index}:a]${cut}adelay=${delay}|${delay}[a${index}]`
  })
  // A sine as loud as the fixtures', from `at` for `seconds`: ffmpeg's is at an eighth of full scale.
  const sine = (hz: number, at: number, seconds: number, label: string) => {
    const delay = Math.round(at * 1000)
    return `sine=frequency=${hz}:sample_rate=48000:duration=${seconds.toFixed(6)},volume=2.4,adelay=${delay}|${delay}[${label}]`
  }
  const ringing = faults.ringing
  const placed = ringing === undefined ? undefined : spec.sounds.find(({ file }) => file === ringing.file)
  const fixture = ringing === undefined ? undefined : fixtures(brief, version).find(({ file }) => file === ringing.file)
  const extra = [
    ...(faults.extra === undefined ? [] : [sine(faults.extra, 0, moved(spec.duration), "x")]),
    ...(ringing === undefined || placed === undefined || fixture === undefined
      ? []
      : [sine(fixture.tones[0]?.hz ?? 0, moved(placed.at) + fixture.seconds, ringing.seconds, "r")]),
  ]
  const footageSound =
    footage === undefined
      ? []
      : (() => {
          // Silence before it rather than a delay: atrim leaves the AAC's timestamps, which adelay
          // and amix then drop the silence by.
          const delay = (moved(footage.at) + (faults.soundLate ?? 0)).toFixed(6)
          return [
            `anullsrc=r=48000:cl=stereo:d=${delay}[fz]`,
            `[${demoInput}:a]atrim=${(footage.from + (faults.soundFrom ?? 0)).toFixed(6)}:${(footage.to + (faults.soundFrom ?? 0)).toFixed(6)},asetpts=N/SR/TB,${faults.tape === true ? `asetrate=${48_000 * footage.rate},aresample=48000` : `atempo=${footage.rate}`},aformat=sample_rates=48000:channel_layouts=stereo[fc]`,
            "[fz][fc]concat=n=2:v=0:a=1[f]",
          ]
        })()
  const mixed = [
    ...spec.sounds.map((_, index) => `[a${index}]`),
    ...(footage === undefined ? [] : ["[f]"]),
    ...(faults.extra === undefined ? [] : ["[x]"]),
    ...(extra.length > (faults.extra === undefined ? 0 : 1) ? ["[r]"] : []),
  ]
  const graph = [
    ...shots,
    `${spec.shots.map((_, index) => `[s${index}]`).join("")}concat=n=${spec.shots.length}:v=1:a=0${[...hollow, ...boxes].map((box) => `,${box}`).join("")},format=yuv420p[v]`,
    ...sounds,
    ...footageSound,
    ...extra,
    `${mixed.join("")}amix=inputs=${mixed.length}:normalize=0,apad=whole_dur=${moved(spec.duration).toFixed(6)},atrim=0:${moved(spec.duration).toFixed(6)}[a]`,
  ].join(";")
  // A padded film is the good one with its sound padded in a second pass: one graph whose picture
  // ends long before its sound stalls older FFmpegs.
  const made = faults.padded === undefined ? output : path.join(directory, "unpadded.mp4")
  // A run that hangs fails naming itself, and its ffmpeg is killed, rather than holding the test
  // until it times out with nothing said.
  const ffmpeg = (args: ReadonlyArray<string>) =>
    spawner
      .exitCode(ChildProcess.make("ffmpeg", args, { forceKillAfter: "2 seconds" }))
      .pipe(
        Effect.timeoutOrElse({
          duration: "1 minute",
          orElse: () => new ReferenceError({ message: `ffmpeg ${args.join(" ")} didn't end in a minute` }),
        }),
      )
  const code = yield* ffmpeg([
    "-v",
    "error",
    "-nostdin",
    "-y",
    ...spec.sounds.flatMap(({ file }) => ["-i", path.join(directory, file)]),
    ...(footage === undefined ? [] : ["-i", path.join(directory, demo.file)]),
    "-filter_complex",
    graph,
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-c:v",
    "libx264",
    // A reference is only checked, never watched: the fastest preset keeps the checker's tests short.
    "-preset",
    "ultrafast",
    "-c:a",
    "aac",
    "-r",
    `${fps}`,
    made,
  ])
  if (code !== 0) return yield* new ReferenceError({ message: `ffmpeg exited with ${code} making ${output}` })
  if (faults.padded === undefined) return
  const padded = yield* ffmpeg([
    "-v",
    "error",
    "-nostdin",
    "-y",
    "-i",
    made,
    "-c:v",
    "copy",
    "-af",
    `apad=whole_dur=${faults.padded}`,
    "-c:a",
    "aac",
    output,
  ])
  if (padded !== 0) return yield* new ReferenceError({ message: `ffmpeg exited with ${padded} padding ${output}` })
}, Effect.scoped)

if (import.meta.main) {
  const [brief, version, target, flag] = process.argv.slice(2)
  Effect.gen(function* () {
    const decoded = {
      brief: yield* Schema.decodeUnknownEffect(Brief)(brief),
      version: yield* Schema.decodeUnknownEffect(Version)(version),
    }
    const into = target ?? "."
    if (flag === "--reference") yield* writeReference(decoded.brief, decoded.version, into)
    else yield* writeFixtures(decoded.brief, decoded.version, into)
    yield* Console.log(`Wrote ${into}`)
  }).pipe(Effect.provide(BunServices.layer), BunRuntime.runMain)
}
