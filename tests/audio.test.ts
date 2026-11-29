import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { assets } from "../examples/hello-video/settings.ts"
import { stereoPcm16 } from "../examples/launch/wav.ts"
import { Composition, Movie, Resvg, Scene } from "corte"

const video = { width: 64, height: 32, fps: 29, durationInFrames: 55 }
const sampleRate = 48_000
const probe = Schema.fromJsonString(Schema.Struct({
  streams: Schema.Tuple([
    Schema.Struct({ codec_name: Schema.Literal("h264"), nb_read_frames: Schema.String }),
    Schema.Struct({
      codec_name: Schema.Literal("aac"),
      channels: Schema.Literal(2),
      time_base: Schema.Literal("1/48000"),
      duration_ts: Schema.Int,
    }),
  ]),
}))

it.live("renders frame-aligned clips with gain, trimming, ducking, and a silent tail", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const processes = yield* ChildProcessSpawner.ChildProcessSpawner
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "video.mp4")
    const voicePath = path.join(directory, "line [take 1].wav")
    const voiceUrl = yield* path.toFileUrl(voicePath)

    const voiceRate = 24_000
    const voice = stereoPcm16(voiceRate, 2 * voiceRate)
    const leadIn = Math.round(7 * voiceRate / video.fps)
    for (let i = leadIn; i < 2 * voiceRate; i++) {
      voice.write(i, 0, 20_480 * Math.sin(2 * Math.PI * 660 * i / voiceRate))
    }
    yield* fs.writeFile(voicePath, voice.bytes)

    let generated = 0
    const composition = Composition.make({
      video,
      assets,
      prepare: () => Effect.succeed(() => Effect.succeed(Scene.frame(video, Scene.group([])))),
      audio: Effect.sync(() => {
        generated++
        const music = stereoPcm16(sampleRate, 2 * sampleRate)
        for (let i = 0; i < 2 * sampleRate; i++) {
          music.write(i, 8192 * Math.sin(2 * Math.PI * 440 * i / sampleRate), 0)
        }
        return {
          duckMusic: true,
          clips: [
            { source: { kind: "wav", bytes: music.bytes }, role: "music", durationInFrames: 41, gain: 0.5 },
            {
              source: { kind: "file", path: voiceUrl }, role: "voice", startFrame: 9,
              trimStartInFrames: 7, durationInFrames: 17, gain: 0.75,
            },
          ],
        }
      }),
    })

    const prepared = yield* Composition.prepare(composition, undefined)
    expect(generated).toBe(0)
    yield* Movie.render({ prepared, output, onProgress: () => Effect.void }).pipe(
      Effect.provide([Resvg.layer, Movie.Encoder.layer]),
    )
    expect(generated).toBe(1)
    expect((yield* fs.readDirectory(directory)).sort()).toEqual([path.basename(voicePath), "video.mp4"])

    const metadata = yield* processes.string(ChildProcess.make("ffprobe", [
      "-v", "error", "-count_frames", "-show_entries", "stream=codec_name,channels,time_base,duration_ts,nb_read_frames",
      "-of", "json", output,
    ]))
    const { streams: [picture, sound] } = yield* Schema.decodeUnknownEffect(probe)(metadata)
    expect(picture.nb_read_frames).toBe(String(video.durationInFrames))
    expect(sound.duration_ts).toBe(Math.round(video.durationInFrames * sampleRate / video.fps))

    const pcmPath = path.join(directory, "decoded.pcm")
    const status = yield* processes.exitCode(ChildProcess.make("ffmpeg", [
      "-v", "error", "-xerror", "-nostdin", "-i", output, "-map", "0:a:0", "-f", "s16le", pcmPath,
    ]))
    expect(status).toBe(0)
    const samples = yield* fs.readFile(pcmPath)
    const pcm = new DataView(samples.buffer, samples.byteOffset, samples.byteLength)
    const rms = (channel: 0 | 1, from: number, until: number) => {
      const start = Math.round(from * sampleRate)
      const end = Math.round(until * sampleRate)
      let sum = 0
      for (let i = start; i < end; i++) sum += (pcm.getInt16(i * 4 + channel * 2, true) / 32_768) ** 2
      return Math.sqrt(sum / (end - start))
    }
    const unducked = rms(0, 0.11, 0.28)
    expect(unducked).toBeCloseTo(0.125 / Math.SQRT2, 2)
    expect(rms(1, 0.11, 0.28)).toBeLessThan(0.005)
    expect(rms(1, 0.36, 0.46)).toBeCloseTo(0.625 * 0.75 / Math.SQRT2, 2)
    expect(rms(0, 0.48, 0.78)).toBeLessThan(unducked * 0.8)
    expect(rms(1, 0.94, 1.1)).toBeLessThan(0.005)
    expect(rms(0, 1.14, 1.31)).toBeCloseTo(unducked, 2)
    expect(rms(0, 1.55, 1.85)).toBeLessThan(0.005)
    expect(rms(1, 1.55, 1.85)).toBeLessThan(0.005)
  }).pipe(Effect.provide(BunServices.layer)))

it.live("preserves the output and cleans generated clips when an audio input cannot decode", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "video.mp4")
    yield* fs.writeFileString(output, "previous output")
    const rgba = new Uint8Array(video.width * video.height * 4).fill(255)
    const error = yield* Effect.flip(Movie.write({
      video: { ...video, durationInFrames: 1 },
      frames: Stream.make(rgba),
      output,
      audio: { clips: [{ source: { kind: "wav", bytes: new Uint8Array(32) } }] },
    }))
    expect(error.message).toContain("FFmpeg")
    expect(yield* fs.readFileString(output)).toBe("previous output")
    expect(yield* fs.readDirectory(directory)).toEqual(["video.mp4"])
  }).pipe(Effect.provide(BunServices.layer)))
