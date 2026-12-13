import { BunRuntime } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { Console, Effect, Path, Predicate } from "effect"
import { FetchHttpClient } from "effect/http"
import { Film, Speech } from "corte-video"
import { compress, duck } from "../packages/core/src/internal/dsp/compressor.ts"
import { equalizer } from "../packages/core/src/internal/dsp/filters.ts"
import { limiter } from "../packages/core/src/internal/dsp/limiter.ts"
import { pitch } from "../packages/core/src/internal/dsp/pitch.ts"
import { resample } from "../packages/core/src/internal/dsp/resample.ts"
import { reverb } from "../packages/core/src/internal/dsp/reverb.ts"
import { soundtrack } from "../packages/core/src/internal/film-sound.ts"
import * as NativeAudio from "../packages/core/src/internal/native-audio.ts"
import { samples16 } from "../packages/core/src/internal/wav.ts"
import { mix, sampleRate } from "../packages/core/src/render/soundtrack.ts"
import { programme } from "../tests/fixtures/through-ffmpeg.ts"

// The mix's budget: corte mixes a film's sound no slower than the FFmpeg graph it
// replaced, which took these on an Apple M5 Max with FFmpeg 9.0.2 (the graph alone, clips written).
const films = [
  { source: "examples/turbina/Turbina.ts", ffmpeg: 1306 },
  { source: "examples/cuadro/Cuadro.ts", ffmpeg: 1105 },
]
const rounds = 3

// The median of `rounds` runs, in milliseconds.
const time = (run: () => void) => {
  const timings = Array.from({ length: rounds }, () => {
    const started = performance.now()
    run()
    return performance.now() - started
  }).sort((a, b) => a - b)
  return { median: timings[Math.floor(rounds / 2)] ?? 0, timings }
}

// Each kernel on three minutes of stereo, for which of them a slow mix spends its time in.
const kernels = Effect.gen(function* () {
  const native = yield* NativeAudio.audio
  const input = programme(180)
  const loud = input.map((channel) => channel.map((sample) => sample * 3))
  const [left = new Float32Array(0)] = input
  const timings: ReadonlyArray<readonly [string, () => void]> = [
    [
      "stereo PCM16",
      () => {
        let bytes = 0
        for (const block of samples16(input, native?.stereoPcm16)) bytes += block.byteLength
        return bytes
      },
    ],
    ["equalizer", () => equalizer(input, sampleRate, { frequency: 1000, gain: 4, octaves: 1 })],
    [
      "compress",
      () => compress(input, { sampleRate, threshold: -18, ratio: 4, knee: 9, attack: 5, release: 80, makeup: 6 }),
    ],
    ["duck", () => duck(input, input, { sampleRate, threshold: -22.5, ratio: 3, knee: 9, attack: 8, release: 150 })],
    ["reverb, 2.5 s tail", () => reverb(input, sampleRate, { tail: 2.5, wet: 0.4 }, native?.convolve)],
    ["pitch, +5", () => pitch(input, 5, sampleRate)],
    ["resample, 24 → 48 kHz (mono)", () => resample([left], 24_000, sampleRate)],
    ["limiter", () => limiter(input, sampleRate, { ceiling: 0.84, attack: 4, release: 65 })],
    ["limiter, 10 dB over", () => limiter(loud, sampleRate, { ceiling: 0.84, attack: 4, release: 65 })],
  ]
  for (const [name, run] of timings) yield* Console.log(`  ${name}: ${time(run).median.toFixed(0)} ms`)
})

const main = Effect.gen(function* () {
  const path = yield* Path.Path
  const native = yield* NativeAudio.audio
  yield* Console.log(native === undefined ? "TypeScript mixing and PCM" : "Native block mixing and PCM")
  yield* Console.log(native?.convolve === undefined ? "TypeScript reverb" : "Native reverb")
  let over = false
  for (const { source, ffmpeg } of films) {
    const url = yield* path.toFileUrl(path.resolve(source))
    const module: unknown = yield* Effect.promise(() => import(url.href))
    const film = Predicate.hasProperty(module, "default") ? module.default : undefined
    if (!Film.isEntry(film)) return yield* Effect.die(`${source} exports no film`)
    const prepared = yield* Film.prepare(film, undefined)
    const { clips, strips } = soundtrack(prepared.layout, prepared.video.fps, native?.convolve)
    const { median, timings } = time(() =>
      mix({ clips, strips, video: prepared.video, addSamples: native?.addSamples, convolve: native?.convolve }),
    )
    over ||= median > ffmpeg
    yield* Console.log(
      `${source}: ${clips.length} clips, mixed in ${median.toFixed(0)} ms (FFmpeg's graph: ${ffmpeg} ms)` +
        ` · runs ${timings.map((ms) => ms.toFixed(0)).join(", ")} ms`,
    )
  }
  yield* Console.log("Each kernel, on 180 s of stereo:")
  yield* kernels
  if (over) return yield* Effect.die("the mix is slower than FFmpeg's graph was")
}).pipe(
  Effect.scoped,
  Effect.provide(Speech.layer()),
  Effect.provide([BunServices.layer, BunCrypto.layerDigest, FetchHttpClient.layer]),
)

BunRuntime.runMain(main)
