import { Effect, FileSystem, Path } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { read } from "../../packages/core/src/internal/wav.ts"

// The reference the mixer's kernels are held to: the same samples through FFmpeg's own filter, as the
// mix made them before corte mixed in TypeScript.

/** Channels as a 32-bit float WAV, interleaved. */
const float32 = (channels: ReadonlyArray<Float32Array>, sampleRate: number): Uint8Array => {
  const count = channels.length
  const length = channels.reduce((longest, channel) => Math.max(longest, channel.length), 0)
  const bytes = new Uint8Array(44 + length * count * 4)
  const view = new DataView(bytes.buffer)
  const ascii = (at: number, text: string) => {
    for (let index = 0; index < text.length; index++) view.setUint8(at + index, text.charCodeAt(index))
  }
  ascii(0, "RIFF")
  view.setUint32(4, bytes.length - 8, true)
  ascii(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 3, true)
  view.setUint16(22, count, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * count * 4, true)
  view.setUint16(32, count * 4, true)
  view.setUint16(34, 32, true)
  ascii(36, "data")
  view.setUint32(40, length * count * 4, true)
  channels.forEach((samples, channel) => {
    for (let index = 0; index < samples.length; index++) {
      view.setFloat32(44 + (index * count + channel) * 4, samples[index] ?? 0, true)
    }
  })
  return bytes
}

/**
 * `inputs` through an FFmpeg `-filter_complex` graph, each as `[0:a]`, `[1:a]`…, its output labelled
 * `[out]`, as 32-bit float at 48 kHz unless the graph says otherwise.
 */
export const throughFfmpeg = Effect.fnUntraced(function* (
  inputs: ReadonlyArray<{ readonly channels: ReadonlyArray<Float32Array>; readonly sampleRate: number }>,
  graph: string,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-ffmpeg-" })
  const files = yield* Effect.forEach(inputs, (input, index) => {
    const file = path.join(directory, `in-${index}.wav`)
    return Effect.as(fs.writeFile(file, float32(input.channels, input.sampleRate)), file)
  })
  const output = path.join(directory, "out.wav")
  const command = ChildProcess.make(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      ...files.flatMap((file) => ["-i", file]),
      "-filter_complex",
      graph,
      "-map",
      "[out]",
      "-c:a",
      "pcm_f32le",
      "-f",
      "wav",
      output,
    ],
    { stdout: "ignore", stderr: "inherit" },
  )
  const code = yield* spawner.exitCode(command)
  if (code !== 0) return yield* Effect.die(new Error(`FFmpeg failed on ${graph}`))
  const wav = read(yield* fs.readFile(output))
  if (wav === undefined) return yield* Effect.die(new Error("FFmpeg wrote a WAV corte can't read"))
  return wav.channels
}, Effect.scoped)

/**
 * How far below `reference` what's left of `actual` is once it's subtracted, in dB: -60 is a
 * thousandth of its level, a difference no one hears. Compared over the shorter of each pair.
 */
export const residue = (actual: ReadonlyArray<Float32Array>, reference: ReadonlyArray<Float32Array>): number => {
  let difference = 0
  let level = 0
  for (const [channel, expected] of reference.entries()) {
    const samples = actual[channel] ?? new Float32Array(0)
    const length = Math.min(samples.length, expected.length)
    for (let index = 0; index < length; index++) {
      const want = expected[index] ?? 0
      difference += ((samples[index] ?? 0) - want) ** 2
      level += want ** 2
    }
  }
  return level === 0 ? (difference === 0 ? Number.NEGATIVE_INFINITY : 0) : 10 * Math.log10(difference / level)
}

/** A test signal: a few seconds of a chord, a sweep and noise, so filters have something everywhere. */
export const programme = (seconds: number, sampleRate = 48_000, channels = 2): ReadonlyArray<Float32Array> =>
  Array.from({ length: channels }, (_, channel) => {
    const samples = new Float32Array(Math.round(seconds * sampleRate))
    let seed = 1 + channel * 7919
    for (let index = 0; index < samples.length; index++) {
      const t = index / sampleRate
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      const noise = (seed / 2_147_483_648) * 2 - 1
      const sweep = Math.sin(2 * Math.PI * (40 * t + (4000 * t * t) / (2 * seconds)))
      const chord = [220, 277.18, 329.63].reduce((sum, hz) => sum + Math.sin(2 * Math.PI * hz * t), 0) / 3
      // Loud and quiet stretches, so a compressor and a limiter both work.
      const swell = 0.25 + 0.75 * Math.abs(Math.sin(Math.PI * t * 0.7))
      samples[index] = swell * (0.45 * chord + 0.25 * sweep + 0.1 * noise)
    }
    return samples
  })
