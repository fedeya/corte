import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { assets } from "../examples/hello-video/settings.ts"
import { Composition, Film, Moment, Movie, Resvg, Sound, Video } from "corte"
import * as Position from "../packages/cli/src/reading/position.ts"
import { read } from "../packages/core/src/internal/wav.ts"
import { ffmpegArgs } from "../packages/core/src/render/soundtrack.ts"
import { clipsOf } from "./fixtures/mix.ts"
import { services } from "./support.ts"

// NTSC's rates, kept exactly: 24000 / 1001 and 30000 / 1001 frames a second, counted in integers
// from the picture to the mix to FFmpeg.

const flicksPerSecond = 705_600_000n
const sampleRate = 48_000
const film = Moment.FrameRate.make(24_000 / 1001)
const ntsc = Moment.FrameRate.make(30_000 / 1001)
const rates = [
  { fps: film, ratio: "24000/1001", frames: 24_000n },
  { fps: ntsc, ratio: "30000/1001", frames: 30_000n },
] as const

// The exact counts, worked out here apart from corte: the frame a flick falls in, and the nearest
// sample to a frame's start.
const frameOf = (flicks: bigint, frames: bigint) => (flicks * frames) / (flicksPerSecond * 1001n)
const sampleOf = (frame: bigint, frames: bigint) => (2n * frame * BigInt(sampleRate) * 1001n + frames) / (2n * frames)

const Red = Video.view({
  name: "Red",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 32, height: 18 }).style({ fill: "#FF0000" }),
})
const Blue = Video.view({
  name: "Blue",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 32, height: 18 }).style({ fill: "#0000FF" }),
})

// A tenth of a second of a 1 kHz tone, loud from its first sample.
const beep = Sound.fromSamples("beep", {
  sampleRate,
  channels: [Float32Array.from({ length: 4800 }, (_, i) => 0.5 * Math.cos((2 * Math.PI * 1000 * i) / sampleRate))],
})

// Two and a half seconds: a red shot with a beep at 0.7 s, cut to blue at 1.2 s.
const fixture = (fps: number) =>
  Film.composition({
    video: { width: 32, height: 18, fps },
    assets,
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(
          Red,
          Effect.gen(function* () {
            yield* Effect.sleep("0.7 seconds")
            yield* Sound.play(beep)
            yield* Effect.sleep("0.5 seconds")
          }),
        )
        yield* Film.shot(Blue, Effect.sleep("1.3 seconds"))
      }),
  })

const decodeProbe = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      streams: Schema.Array(
        Schema.Struct({
          codec_type: Schema.String,
          r_frame_rate: Schema.String,
          nb_read_frames: Schema.optionalKey(Schema.String),
          duration: Schema.String,
          duration_ts: Schema.Int,
        }),
      ),
    }),
  ),
)

// What FFmpeg decodes from a file: raw bytes, in the format the args ask for.
const decoded = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const handle = yield* spawner.spawn(ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", ...args, "-"]))
  const chunks = yield* Stream.runCollect(handle.stdout)
  return Uint8Array.from(chunks.flatMap((chunk) => [...chunk]))
})

describe("frame rates", () => {
  it("starts every frame of an hour on a flick that reads back as that frame, at 24000/1001 and 30000/1001", () => {
    for (const { fps, frames } of rates) {
      const last = Number((3600n * frames) / 1001n) + 1
      let wrong = 0
      for (let frame = 0; frame <= last; frame++) {
        const start = Moment.fromFrameUnsafe(frame, fps)
        const before = frame === 0 ? -1 : Moment.toFrame(Moment.fromFlicksUnsafe(start.flicks - 1), fps)
        if (Moment.toFrame(start, fps) !== frame || before !== frame - 1) wrong++
      }
      expect(wrong).toBe(0)
      // A frame at either rate is a whole number of flicks.
      expect(Moment.fromFrameUnsafe(last, fps).flicks).toBe(Number((BigInt(last) * flicksPerSecond * 1001n) / frames))
    }
  })

  it("decodes a rate worked out any way to the same double, and says what to write for one it can't keep", () => {
    const decode = Schema.decodeUnknownSync(Moment.FrameRate)
    expect(decode(30 / 1.001)).toBe(30_000 / 1001)
    expect(decode(30_000 / 1001)).toBe(30_000 / 1001)
    expect(decode((24_000 / 1001) * 1.25)).toBe(30_000 / 1001)
    expect(decode(60 / 1.001)).toBe(60_000 / 1001)
    expect(decode(24)).toBe(24)
    expect(() => decode(29.97)).toThrow(
      "29.97 isn't a frame rate corte keeps exactly: write 30000 / 1001, or 30 / 1.001",
    )
    expect(() => decode(23.976)).toThrow("write 24000 / 1001, or 24 / 1.001")
    expect(() => decode(12.5)).toThrow("a rate is a whole number of frames a second, such as 30")
    expect(() => decode(1 / 1001)).toThrow("isn't a frame rate corte keeps exactly")
    // A moment made at a rate takes it the same way.
    expect(Video.makeNow({ frame: 0, durationInFrames: 10, fps: 30 / 1.001 }).fps).toBe(ntsc)
    expect(() => Video.makeNow({ frame: 0, durationInFrames: 10, fps: 29.97 })).toThrow("write 30000 / 1001")
  })

  it("takes a plain number where a film writes its rate, and only a frame rate where one is counted with", () => {
    const at = Moment.makeUnsafe("1 second")
    // @ts-expect-error A sample rate isn't a frame rate.
    const samples = () => Moment.toFrame(at, 48_000)
    expect(typeof samples).toBe("function")
    const written = Film.composition({
      video: { width: 32, height: 18, fps: 30_000 / 1001 },
      assets,
      timeline: () => Film.shot(Red, Effect.sleep("1 second")),
    })
    expect(written.video.fps).toBe(30_000 / 1001)
  })

  it("prints a timecode at the nominal rate, non-drop-frame, and the command reads it back as the same frame", () => {
    const decode = Schema.decodeUnknownSync(Position.PositionText)
    for (const [frame, timecode] of [
      [300, "00:00:10:00"],
      [107_892, "00:59:56:12"],
    ] as const) {
      expect(Moment.formatTimecode(Moment.fromFrameUnsafe(frame, ntsc), ntsc)).toBe(timecode)
      expect(Effect.runSync(Position.toFrame(decode(timecode), ntsc))).toBe(frame)
    }
    // Thirty frames a timecode second at 29.97: 00 to 29.
    const past = Effect.runSync(Effect.flip(Position.toFrame(decode("00:00:00:30"), ntsc)))
    expect(past.message).toBe(
      "00:00:00:30 names a frame past the 30 a timecode second counts at 29.97 fps (30000/1001)",
    )
  })

  it.live(
    "lays out an hour at 30000/1001 with its last cut and its last sample exact",
    () =>
      Effect.gen(function* () {
        const end = 3600n * flicksPerSecond
        const cutAt = 35_995n * (flicksPerSecond / 10n)
        const beepAt = 35_998n * (flicksPerSecond / 10n)
        const prepared = yield* Composition.prepare(
          Film.composition({
            video: { width: 32, height: 18, fps: 30_000 / 1001 },
            assets,
            timeline: () =>
              Effect.gen(function* () {
                yield* Film.shot(Red, Effect.sleep("3599.5 seconds"))
                yield* Film.shot(
                  Blue,
                  Effect.gen(function* () {
                    yield* Effect.sleep("0.3 seconds")
                    yield* Sound.play(beep)
                    yield* Effect.sleep("0.2 seconds")
                  }),
                )
              }),
          }),
        )
        const frames = 30_000n
        // The film is every frame that starts before the hour is up.
        expect(prepared.video.durationInFrames).toBe(Number(frameOf(end - 1n, frames) + 1n))
        // The last cut is on the frame its moment falls in, and that frame starts on a whole flick.
        const cut = prepared.scenes.at(-1)?.startFrame ?? expect.fail("the film has two shots")
        expect(cut).toBe(Number(frameOf(cutAt, frames)))
        expect(Moment.fromFrameUnsafe(cut, prepared.video.fps).flicks).toBe(cut * 23_543_520)

        // The mix: the beep starts on its own sample, an hour in, and the soundtrack ends on the
        // sample nearest the film's last frame's end.
        const [clip] = clipsOf(prepared)
        if (clip === undefined) return expect.fail("the beep is mixed")
        const channel = read(clip.wav)?.channels[0] ?? expect.fail("a clip is a WAV")
        const lead = channel.findIndex((value) => value !== 0)
        const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
        const { filters } = yield* ffmpegArgs({ clips: [clip], video: prepared.video, directory })
        const graph = filters.join(" ")
        const delay = Number(/adelay=(\d+)S/.exec(graph)?.[1])
        expect(delay).toBe(Number(sampleOf(BigInt(clip.startFrame), frames)))
        expect(delay + lead).toBe(Number((beepAt * BigInt(sampleRate)) / flicksPerSecond))
        const last = Number(/atrim=end_sample=(\d+)/.exec(graph)?.[1])
        expect(last).toBe(Number(sampleOf(BigInt(prepared.video.durationInFrames), frames)))
        expect(last).toBe(172_801_429)
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  for (const { fps, ratio, frames } of rates) {
    it.live(
      `renders a film at ${ratio}: its rate, its frames, its length, its cut and its sound where the film put them`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const path = yield* Path.Path
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
          const directory = yield* fs.makeTempDirectoryScoped()
          const output = path.join(directory, "film.mp4")
          const prepared = yield* Composition.prepare(fixture(fps))
          yield* Movie.render(prepared, { output }).pipe(Effect.provide([Resvg.layer, Movie.Encoder.layer]))

          // 2.5 seconds is the frames that start before it: 60 at 23.976, 75 at 29.97, 2.5025 s.
          const count = Number(frameOf(25n * (flicksPerSecond / 10n) - 1n, frames) + 1n)
          expect(prepared.video.durationInFrames).toBe(count)
          const probed = yield* spawner
            .string(
              ChildProcess.make("ffprobe", [
                "-v",
                "error",
                "-count_frames",
                "-show_entries",
                "stream=codec_type,r_frame_rate,nb_read_frames,duration,duration_ts",
                "-of",
                "json",
                output,
              ]),
            )
            .pipe(Effect.flatMap(decodeProbe))
          const picture = probed.streams.find(({ codec_type }) => codec_type === "video")
          const sound = probed.streams.find(({ codec_type }) => codec_type === "audio")
          expect(picture?.r_frame_rate).toBe(ratio)
          expect(picture?.nb_read_frames).toBe(String(count))
          expect(Number(picture?.duration)).toBeCloseTo((count * 1001) / Number(frames), 3)
          // Its sound lasts as long as its picture, to the sample.
          expect(sound?.duration_ts).toBe(Number(sampleOf(BigInt(count), frames)))

          // The cut at 1.2 s is on the frame it falls in: red until it, blue from it.
          const cut = Number(frameOf(12n * (flicksPerSecond / 10n), frames))
          expect(prepared.scenes[1]?.startFrame).toBe(cut)
          const pixels = yield* decoded(["-i", output, "-f", "rawvideo", "-pix_fmt", "rgb24"])
          const size = 32 * 18 * 3
          const colors = Array.from({ length: pixels.length / size }, (_, frame) => {
            const red = pixels[frame * size + (9 * 32 + 16) * 3] ?? 0
            return red > 128 ? "red" : "blue"
          })
          expect(colors).toEqual(Array.from({ length: count }, (_, frame) => (frame < cut ? "red" : "blue")))

          // The beep at 0.7 s starts in the decoded samples where the film put it, within a frame.
          const pcm = yield* decoded(["-i", output, "-map", "0:a:0", "-f", "f32le", "-ac", "1", "-ar", "48000"])
          const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4)
          const onset = samples.findIndex((value) => Math.abs(value) > 0.1)
          const placed = Moment.toSample(Moment.makeUnsafe("0.7 seconds"), sampleRate)
          expect(Math.abs(onset - placed)).toBeLessThanOrEqual((sampleRate * 1001) / Number(frames))
        }).pipe(Effect.scoped, Effect.provide(services)),
      120_000,
    )
  }
})
