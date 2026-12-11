import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { renderPixels } from "../../../tests/pixel-film.ts"
import { convert, type ToYuv420, toYuv420, yuv420Bytes } from "../src/internal/yuv.ts"
import { services } from "../../../tests/support.ts"

const converter = toYuv420.pipe(
  Effect.flatMap((found) => Option.match(found, { onNone: () => Effect.die("no converter"), onSome: Effect.succeed })),
)

// BT.709 in the limited range, exactly: what each sample should be before rounding.
const kr = 0.2126
const kb = 0.0722
const luma = (r: number, g: number, b: number) => (kr * r + (1 - kr - kb) * g + kb * b) / 255
const exact = (r: number, g: number, b: number) => {
  const y = luma(r, g, b)
  return {
    y: 16 + 219 * y,
    u: 128 + (224 * (b / 255 - y)) / (2 * (1 - kb)),
    v: 128 + (224 * (r / 255 - y)) / (2 * (1 - kr)),
  }
}

/** A frame whose every pixel differs from its neighbours, rows and columns alike, from a fixed seed. */
const noise = (width: number, height: number, alpha = 255) => {
  const rgba = new Uint8Array(width * height * 4)
  let seed = 7
  for (let i = 0; i < rgba.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31
      rgba[i + c] = seed >> 23
    }
    rgba[i + 3] = alpha
  }
  return rgba
}

/** The largest distance of each plane from the exact formula, chroma the mean of each 2×2 block. */
const worst = (convert: ToYuv420, rgba: Uint8Array, width: number, height: number) =>
  Effect.gen(function* () {
    const planes = yield* convert(rgba, width, height)
    expect(planes.byteLength).toBe(yuv420Bytes(width, height))
    const at = (x: number, y: number) => {
      const i = (Math.min(y, height - 1) * width + Math.min(x, width - 1)) * 4
      return exact(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0)
    }
    const chromaWidth = Math.ceil(width / 2)
    const chromaSize = chromaWidth * Math.ceil(height / 2)
    let y = 0
    let u = 0
    let v = 0
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        y = Math.max(y, Math.abs((planes[row * width + column] ?? 0) - at(column, row).y))
      }
    }
    for (let row = 0; row < height; row += 2) {
      for (let column = 0; column < width; column += 2) {
        const block = [at(column, row), at(column + 1, row), at(column, row + 1), at(column + 1, row + 1)]
        const index = width * height + (row / 2) * chromaWidth + column / 2
        const mean = (pick: (sample: { u: number; v: number }) => number) =>
          block.reduce((sum, sample) => sum + pick(sample), 0) / 4
        u = Math.max(u, Math.abs((planes[index] ?? 0) - mean(({ u }) => u)))
        v = Math.max(v, Math.abs((planes[index + chromaSize] ?? 0) - mean(({ v }) => v)))
      }
    }
    return { y, u, v }
  })

it.effect("converts frames to YUV 4:2:0 with corte's module when it's installed", () =>
  Effect.gen(function* () {
    expect(Option.isSome(yield* toYuv420)).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect("converts every row and column with BT.709's limited range, chroma the mean of each 2×2 block", () =>
  Effect.gen(function* () {
    const convert = yield* converter
    // 34 wide, so each chroma row is 17 samples, odd; and an odd frame, whose last block is cut.
    for (const [width, height] of [
      [34, 18],
      [64, 32],
      [5, 3],
    ] as const) {
      const { y, u, v } = yield* worst(convert, noise(width, height), width, height)
      // Rounded to the nearest, with fixed-point coefficients a hair off the formula's.
      expect(y, `luma at ${width}×${height}`).toBeLessThanOrEqual(0.51)
      expect(u, `U at ${width}×${height}`).toBeLessThanOrEqual(1)
      expect(v, `V at ${width}×${height}`).toBeLessThanOrEqual(1)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("converts the same in TypeScript, for a machine without the module: each sample within one", () =>
  Effect.gen(function* () {
    const native = yield* converter
    for (const [width, height] of [
      [34, 18],
      [5, 3],
    ] as const) {
      const rgba = noise(width, height)
      const { y, u, v } = yield* worst(convert, rgba, width, height)
      expect(Math.max(y, u, v), `the formula at ${width}×${height}`).toBeLessThanOrEqual(0.51)
      const [here, there] = yield* Effect.all([convert(rgba, width, height), native(rgba, width, height)])
      const apart = here.reduce((most, sample, at) => Math.max(most, Math.abs(sample - (there[at] ?? 0))), 0)
      expect(apart, `the module at ${width}×${height}`).toBeLessThanOrEqual(1)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("ignores alpha when it converts, as an MP4 has none", () =>
  Effect.gen(function* () {
    const convert = yield* converter
    const opaque = yield* convert(noise(34, 18), 34, 18)
    const clear = yield* convert(noise(34, 18, 0), 34, 18)
    const half = yield* convert(noise(34, 18, 128), 34, 18)
    expect([...clear]).toEqual([...opaque])
    expect([...half]).toEqual([...opaque])
  }).pipe(Effect.provide(services)),
)

// Frames big enough, and enough of them, that conversions finishing out of order would show.
const video = { width: 1280, height: 720, fps: 30, durationInFrames: 48 }
const grey = (value: number, alpha = 255) => {
  const rgba = new Uint8Array(video.width * video.height * 4)
  for (let i = 0; i < rgba.length; i += 4) rgba.set([value, value, value, alpha], i)
  return rgba
}

/** The first pixel of each frame of `output`, as grey. */
const greysOf = (output: string, decoded: string) =>
  Effect.gen(function* () {
    const processes = yield* ChildProcessSpawner.ChildProcessSpawner
    const code = yield* processes.exitCode(
      ChildProcess.make("ffmpeg", [
        "-v",
        "error",
        "-i",
        output,
        "-vf",
        "scale=in_color_matrix=bt709:in_range=tv",
        "-pix_fmt",
        "gray",
        "-f",
        "rawvideo",
        decoded,
      ]),
    )
    expect(code).toBe(0)
    const bytes = yield* (yield* FileSystem.FileSystem).readFile(decoded)
    const size = video.width * video.height
    return Array.from({ length: bytes.byteLength / size }, (_, frame) => bytes[frame * size] ?? 0)
  })

it.live(
  "keeps an MP4's frames in order while it converts several at once",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const output = path.join(directory, "order.mp4")
      const values = Array.from({ length: video.durationInFrames }, (_, i) => 20 + ((i * 37) % 220))
      yield* renderPixels({ video, output, frames: (index) => Effect.succeed(grey(values[index] ?? 0)) })
      const greys = yield* greysOf(output, path.join(directory, "order.gray"))
      expect(greys).toHaveLength(values.length)
      greys.forEach((got, frame) =>
        expect(Math.abs(got - (values[frame] ?? 0)), `frame ${frame}`).toBeLessThanOrEqual(2),
      )
    }).pipe(Effect.provide(services)),
  // FFmpeg encodes and decodes a real file: well under a second alone, longer beside the rest of the suite.
  30_000,
)

it.live(
  "writes translucent frames to an MP4 as their colour, without the alpha",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const output = path.join(directory, "translucent.mp4")
      const frames = [grey(128, 0), grey(128, 64), grey(128, 255), grey(200, 0), grey(200, 128), grey(200, 255)]
      yield* renderPixels({
        video: { ...video, durationInFrames: frames.length },
        output,
        frames: (index) => Effect.succeed(frames[index] ?? grey(0)),
      })
      const greys = yield* greysOf(output, path.join(directory, "translucent.gray"))
      expect(greys.map((value) => Math.abs(value - (greys[0] ?? 0)) <= 2)).toEqual([
        true,
        true,
        true,
        false,
        false,
        false,
      ])
      greys.slice(3).forEach((value) => expect(Math.abs(value - 200)).toBeLessThanOrEqual(2))
    }).pipe(Effect.provide(services)),
  // FFmpeg encodes and decodes a real file: well under a second alone, longer beside the rest of the suite.
  30_000,
)
