import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema, Stream } from "effect"
import { Film, Moment, Movie } from "corte-video"
import * as Encoding from "../src/render/encoding/encode.ts"
import { services } from "../../../tests/support.ts"

const video = { width: 160, height: 90, fps: 10, durationInFrames: 10 }
const videoSpec = { width: 160, height: 90, fps: Moment.FrameRate.make(10) }

// Deterministic per-frame noise so CRF and bitrate caps visibly trade size against detail.
const noisyFrame = (seed: number) => {
  const rgba = new Uint8Array(video.width * video.height * 4)
  let state = (seed + 1) * 2_654_435_761
  for (let i = 0; i < rgba.length; i += 4) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    rgba[i] = state & 0xff
    rgba[i + 1] = (state >>> 8) & 0xff
    rgba[i + 2] = (state >>> 16) & 0xff
    rgba[i + 3] = 255
  }
  return rgba
}

const frames = () => Stream.fromArray(Array.from({ length: video.durationInFrames }, (_, i) => noisyFrame(i)))

describe("render quality and bitrate (#349)", () => {
  it("parses bitrate strings with explicit units and rejects bare or out-of-range values", () => {
    const decode = Schema.decodeUnknownSync(Movie.Bitrate)
    expect(decode("12M")).toBe("12M")
    expect(decode("12 Mbps")).toBe("12M")
    expect(decode("1.5M")).toBe("1.5M")
    expect(decode("8000k")).toBe("8000k")
    expect(decode("8000 kbps")).toBe("8000k")
    expect(Encoding.bitrateBps("12M")).toBe(12_000_000)
    expect(Encoding.bitrateBps("8000k")).toBe(8_000_000)
    expect(Encoding.bitrateBps("1.5 Mbps")).toBe(1_500_000)

    expect(() => decode("12")).toThrow()
    expect(() => decode(12)).toThrow()
    expect(() => decode("10k")).toThrow()
    expect(() => decode("900M")).toThrow()
  })

  it.effect("validates crf and maxBitrate against format and encoder", () =>
    Effect.gen(function* () {
      const movCrf = yield* Effect.flip(Encoding.decodeOutput("out.mov", { crf: 20 }))
      expect(movCrf).toMatchObject({
        _tag: "EncoderError",
        reason: { _tag: "UnsupportedEncodingOptionError", option: "crf" },
      })

      const gifBitrate = yield* Effect.flip(Encoding.decodeOutput("out.gif", { maxBitrate: "8M" }))
      expect(gifBitrate).toMatchObject({
        _tag: "EncoderError",
        reason: { _tag: "UnsupportedEncodingOptionError", option: "maxBitrate" },
      })

      const vtCrf = yield* Effect.flip(Encoding.decodeOutput("out.mp4", { encoder: "h264_videotoolbox", crf: 20 }))
      expect(vtCrf).toMatchObject({
        _tag: "EncoderError",
        reason: { _tag: "UnsupportedEncodingOptionError", option: "crf" },
      })

      const mp4HighCrf = yield* Effect.flip(Encoding.decodeOutput("out.mp4", { crf: 60 }))
      expect(mp4HighCrf).toMatchObject({
        _tag: "EncoderError",
        reason: { _tag: "CrfOutOfRangeError", format: "mp4", crf: 60, minimum: 0, maximum: 51 },
      })

      const mp4TooHighCrf = yield* Effect.flip(Encoding.decodeOutput("out.mp4", { crf: 64 }))
      expect(mp4TooHighCrf).toMatchObject({
        _tag: "EncoderError",
        reason: { _tag: "CrfOutOfRangeError", format: "mp4", crf: 64, minimum: 0, maximum: 51 },
      })

      const webmNegativeCrf = yield* Effect.flip(Encoding.decodeOutput("out.webm", { crf: -1 }))
      expect(webmNegativeCrf).toMatchObject({
        _tag: "EncoderError",
        reason: { _tag: "CrfOutOfRangeError", format: "webm", crf: -1, minimum: 0, maximum: 63 },
      })

      const losslessCapped = yield* Effect.flip(Encoding.decodeOutput("out.mp4", { crf: 0, maxBitrate: "12M" }))
      expect(losslessCapped).toMatchObject({
        _tag: "EncoderError",
        reason: { _tag: "UnsupportedEncodingOptionError", option: "maxBitrate", format: "mp4", encoder: "libx264" },
      })

      const webmHighCrf = yield* Encoding.decodeOutput("out.webm", { crf: 60, maxBitrate: "4M" })
      expect(webmHighCrf).toMatchObject({ format: "webm", crf: 60, maxBitrate: "4M", maxBitrateBps: 4_000_000 })

      // Compile-time check: h264_videotoolbox refuses crf on RenderOptions / WriteOptions.
      // @ts-expect-error h264_videotoolbox uses bitrate control rather than crf
      const _vtInvalid: Movie.RenderOptions = { output: "out.mp4", encoder: "h264_videotoolbox", crf: 20 }
      expect(_vtInvalid.encoder).toBe("h264_videotoolbox")
    }),
  )

  it("builds FFmpeg args and native piece metadata for crf and maxBitrate", () => {
    const crfOnly = Encoding.commandOf({
      video: videoSpec,
      frames: 10,
      format: "mp4",
      encoder: "libx264",
      crf: 24,
      threads: 2,
      file: "/tmp/piece.mp4",
      sound: undefined,
      title: undefined,
      whole: false,
    })
    expect(crfOnly).toContain("-crf")
    expect(crfOnly[crfOnly.indexOf("-crf") + 1]).toBe("24")
    expect(crfOnly).not.toContain("-maxrate")
    // Custom CRF alone still uses the native libx264 writer.
    expect(Encoding.videoOf({ startFrame: Film.FrameIndex.make(0), durationInFrames: 10, command: crfOnly })?.crf).toBe(
      "24",
    )

    const capped = Encoding.commandOf({
      video: videoSpec,
      frames: 10,
      format: "mp4",
      encoder: "libx264",
      crf: 20,
      maxBitrate: "12M",
      threads: 2,
      file: "/tmp/piece.mp4",
      sound: undefined,
      title: undefined,
      whole: false,
    })
    expect(capped[capped.indexOf("-crf") + 1]).toBe("20")
    expect(capped[capped.indexOf("-maxrate") + 1]).toBe("12000000")
    expect(capped[capped.indexOf("-bufsize") + 1]).toBe("24000000")
    // VBV cap uses FFmpeg CLI directly so maxrate/bufsize are enforced everywhere.
    expect(
      Encoding.videoOf({ startFrame: Film.FrameIndex.make(0), durationInFrames: 10, command: capped }),
    ).toBeUndefined()

    const webmCapped = Encoding.commandOf({
      video: videoSpec,
      frames: 10,
      format: "webm",
      encoder: "libx264",
      crf: 32,
      maxBitrate: "2M",
      threads: 2,
      file: "/tmp/out.webm",
      sound: undefined,
      title: undefined,
      whole: true,
    })
    expect(webmCapped[webmCapped.indexOf("-crf") + 1]).toBe("32")
    expect(webmCapped[webmCapped.indexOf("-b:v") + 1]).toBe("2000000")
    expect(webmCapped[webmCapped.indexOf("-maxrate") + 1]).toBe("2000000")
    expect(webmCapped[webmCapped.indexOf("-bufsize") + 1]).toBe("4000000")
  })

  it.live("produces a smaller MP4 with higher crf or maxBitrate and writes a capped WebM", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const defaultFile = path.join(directory, "default.mp4")
      const highCrfFile = path.join(directory, "crf34.mp4")
      const cappedFile = path.join(directory, "capped.mp4")
      const webmFile = path.join(directory, "capped.webm")

      yield* Movie.write({ video, output: defaultFile, frames: frames() })
      yield* Movie.write({ video, output: highCrfFile, frames: frames(), crf: 34 })
      yield* Movie.write({ video, output: cappedFile, frames: frames(), crf: 20, maxBitrate: "400k" })
      yield* Movie.write({ video, output: webmFile, frames: frames(), crf: 36, maxBitrate: "400k" })

      const defaultSize = Number((yield* fs.stat(defaultFile)).size)
      const highCrfSize = Number((yield* fs.stat(highCrfFile)).size)
      const cappedSize = Number((yield* fs.stat(cappedFile)).size)
      const webmSize = Number((yield* fs.stat(webmFile)).size)

      expect(highCrfSize).toBeLessThan(defaultSize)
      expect(cappedSize).toBeLessThan(defaultSize)
      expect(webmSize).toBeGreaterThan(0)
    }).pipe(Effect.provide(services)),
  )
})
