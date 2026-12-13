import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Film, Movie, Skia, Sound, Video } from "corte-video"
import { services } from "../../../tests/support.ts"
import * as Media from "@corte/assets/internal/media"
import * as Meter from "../src/audio/loudness.ts"
import * as NativeAudio from "../src/audio/native.ts"
import * as Parts from "../src/render/encoding/parts.ts"
import { pcm16, samples16 } from "@corte/runtime/Wav"

it("pipes exactly the WAV samples across blocks, including clipping and short channels", () => {
  const channels = [
    Float32Array.from({ length: 48_001 }, (_, i) => 1.2 * Math.sin(i * 0.07)),
    Float32Array.from({ length: 17_000 }, (_, i) => 0.5 * Math.cos(i * 0.05)),
  ]
  const blocks = Array.from(samples16(channels))
  expect(blocks.length).toBeGreaterThan(1)
  const reference = pcm16(channels, 48_000).subarray(44)
  let offset = 0
  for (const block of blocks) {
    expect(block.every((byte, index) => byte === reference[offset + index])).toBe(true)
    offset += block.byteLength
  }
  expect(offset).toBe(reference.byteLength)
})

it.effect("writes the same stereo PCM with the addon for WAV and the encoder", () =>
  Effect.gen(function* () {
    const native = yield* NativeAudio.audio
    if (native === undefined) return yield* Effect.die("Missing native audio conversion")
    const left = Float32Array.from({ length: 32_771 }, (_, i) => 1.2 * Math.sin(i * 0.07))
    left.set([0, -0, 0.5, -0.5, 1, -1, Number.NaN, Infinity, -Infinity], 16_380)
    const right = left.slice().reverse()
    const stereo = [left, right]
    const reference = pcm16(stereo, 48_000)
    const actual = pcm16(stereo, 48_000, native.stereoPcm16)
    expect(actual.every((byte, index) => byte === reference[index])).toBe(true)
    expect(actual.length).toBe(reference.length)
    expect(Array.from(samples16(stereo, native.stereoPcm16), (block) => block.length)).toEqual([65_536, 65_536, 12])
    const short = [left, right.subarray(0, 127)]
    const padded = pcm16(short, 48_000)
    expect(pcm16(short, 48_000, native.stereoPcm16).every((byte, index) => byte === padded[index])).toBe(true)
  }).pipe(Effect.provide(services)),
)

const Blank = Video.view({ name: "Blank", view: (h) => h.group() })
const video = { width: 64, height: 32, fps: 30 }
const tone = Sound.synth("tone", { length: "6 seconds", render: (age) => 0.2 * Math.sin(2 * Math.PI * 440 * age) })
const film = Film.make({ video, timeline: () => Film.shot(Blank, Sound.play(tone), { length: "6 seconds" }) })

// Compare the packets to the public WAV + Movie.join path. A cut off a packet
// boundary exercises both AAC edit lists and Opus discard padding.
for (const [format, durationInFrames] of [
  ["mp4", 151],
  ["mov", 151],
  ["webm", 151],
  ["mp4", 73],
  ["mov", 73],
  ["webm", 73],
] as const) {
  it.live(
    `encodes the selected mix once alongside ${durationInFrames} frames in ${format}`,
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const dir = yield* fs.makeTempDirectoryScoped()
        const output = path.join(dir, `parallel.${format}`)
        const reference = path.join(dir, `reference.${format}`)
        const soundtrack = path.join(dir, "mix.wav")
        const prepared = yield* Film.prepare(film, undefined)
        const selection = { span: { startFrame: 13, durationInFrames }, loudness: -16 }
        const events = yield* Movie.streamRender(prepared, { output, ...selection }).pipe(
          Stream.runCollect,
          Effect.provide(Skia.layer),
        )
        expect(events.filter((e) => e._tag === "SoundMixed")).toHaveLength(1)
        const last = events.at(-1)
        if (last?._tag !== "Written") return expect.unreachable()
        const decoded = yield* Media.samples(output, { channels: 2, sampleRate: 48_000, video: true })
        const { loudness, truePeak } = Meter.measure(decoded)
        expect(last.audio).toEqual({ loudness, truePeak, attenuationDb: 0 })
        expect(yield* fs.readDirectory(dir)).toEqual([`parallel.${format}`])
        yield* Movie.soundtrack(prepared, { ...selection, output: soundtrack })
        yield* Movie.join([output], { output: reference, soundtrack })
        const packets = (file: string) =>
          spawner.string(
            ChildProcess.make("ffprobe", [
              "-v",
              "error",
              "-select_streams",
              "a:0",
              "-show_entries",
              "packet=pts,duration,data_hash:packet_side_data",
              "-show_data_hash",
              "sha256",
              "-of",
              "compact",
              file,
            ]),
          )
        const actual = yield* packets(output)
        expect(actual).toContain("SHA256:")
        expect(actual).toEqual(yield* packets(reference))
      }).pipe(Effect.provide(services)),
    30_000,
  )
}

for (const [frequency, duration] of [
  [1200, 0.002],
  [8700, 0.004],
] as const) {
  it.live(
    `corrects AAC only when the encoded ${frequency} Hz clicks exceed the limit, drawing each frame once`,
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const dir = yield* fs.makeTempDirectoryScoped()
        const output = `${dir}/clicks.mp4`
        // A quiet tone under short, bright clicks. The mix is limited to -1.5 dBTP,
        // but a single AAC encode can bring the inter-sample peak past full scale.
        const clicks = Sound.synth("clicks", {
          length: "6 seconds",
          render: (age) => {
            const hz = frequency + 200 * Math.floor(age * 4)
            const hit = age % 0.25 < duration ? 0.85 * Math.sign(Math.sin(2 * Math.PI * hz * age)) : 0
            return 0.05 * Math.sin(2 * Math.PI * 440 * age) + hit
          },
        })
        const prepared = yield* Film.prepare(
          Film.make({ video, timeline: () => Film.shot(Blank, Sound.play(clicks), { length: "6 seconds" }) }),
          undefined,
        )
        const events = yield* Movie.streamRender(prepared, { output, loudness: -14 }).pipe(
          Stream.runCollect,
          Effect.provide(Skia.layer),
        )
        expect(events.filter((event) => event._tag === "Drawn")).toHaveLength(180)
        const last = events.at(-1)
        if (last?._tag !== "Written" || last.audio === undefined) return expect.unreachable()
        const decoded = yield* Media.samples(output, { channels: 2, sampleRate: 48_000, video: true })
        const { loudness, truePeak } = Meter.measure(decoded)
        expect(last.audio).toMatchObject({
          loudness,
          truePeak,
          target: { loudness: -14, warning: expect.stringContaining("below") },
        })
        expect(last.audio.target?.warning).toContain('"clicks"')
        expect(truePeak).toBeLessThanOrEqual(-1)
        expect(Schema.is(Movie.Progress)(last)).toBe(true)
        expect(Schema.is(Movie.Progress)({ ...last, audio: { ...last.audio, truePeak: 0 } })).toBe(false)
        expect(yield* fs.readDirectory(dir)).toEqual(["clicks.mp4"])

        // Different AAC encoders can put the same clicks on either side of the limit.
        // Join the uncorrected WAV once to measure what this encoder actually produces.
        const soundtrack = `${dir}/mix.wav`
        const reference = `${dir}/uncorrected.mp4`
        yield* Movie.soundtrack(prepared, { output: soundtrack, loudness: -14 })
        yield* Movie.join([output], { output: reference, soundtrack })
        const raw = yield* Media.samples(reference, { channels: 2, sampleRate: 48_000, video: true })
        const first = Meter.measure(raw)
        if (first.truePeak > Meter.peakLimit) {
          expect(last.audio.attenuationDb).toBeGreaterThanOrEqual(first.truePeak - Meter.peakLimit)
          expect(last.audio.target?.warning).toContain(`The first encode peaked at ${first.peakSeconds.toFixed(3)} s.`)
        } else {
          expect(last.audio.attenuationDb).toBe(0)
          expect(last.audio.target?.warning).not.toContain("The first encode peaked at")
          expect({ loudness, truePeak }).toEqual({ loudness: first.loudness, truePeak: first.truePeak })
        }
      }).pipe(Effect.provide(services)),
    30_000,
  )
}

it("distinguishes an on-target track, an inaudible track and a selection", () => {
  const silent = Meter.measure([new Float32Array(4800)])
  expect(Parts.report(silent, { loudness: -14 })).toEqual({
    loudness: null,
    truePeak: null,
    attenuationDb: 0,
    target: { loudness: -14, warning: expect.stringContaining("gate") },
  })
  const levels = { loudness: -14.5, truePeak: -2 }
  expect(Parts.report(levels, { loudness: -14 }).target).toEqual({ loudness: -14 })
  expect(
    Parts.report(levels, { loudness: -23, segment: { startFrame: 0, durationInFrames: 12 } }).target,
  ).toBeUndefined()
})

it.live(
  "preserves the previous movie if the audio encoder cannot create its track",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* fs.makeTempDirectoryScoped()
      const output = path.join(dir, "existing.mp4")
      yield* fs.writeFileString(output, "previous")
      const prepared = yield* Film.prepare(film, undefined)
      const soundtrack = yield* Parts.start(prepared, { output, directory: path.join(dir, "missing") })
      const failure = yield* Effect.flip(Parts.join([output], { output, soundtrack }))
      expect(failure).toMatchObject({ _tag: "EncoderError", reason: { _tag: "FfmpegFailedError" } })
      expect(failure.message).toContain("soundtrack.m4a")
      expect(yield* fs.readFileString(output)).toBe("previous")
    }).pipe(Effect.provide(services)),
  15_000,
)

it.live(
  "cleans up the track if the consumer stops before the picture is drawn",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* fs.makeTempDirectoryScoped()
      const output = path.join(dir, "stopped.mp4")
      const prepared = yield* Film.prepare(film, undefined)
      const first = yield* Movie.streamRender(prepared, { output, span: { startFrame: 0, durationInFrames: 73 } }).pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.provide(Skia.layer),
      )
      expect(first[0]?._tag).toBe("SoundMixed")
      expect(yield* fs.readDirectory(dir)).toEqual([])
    }).pipe(Effect.provide(services)),
  15_000,
)
