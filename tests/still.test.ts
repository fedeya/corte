import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Scene, type Rasterizer } from "corte-video"
import * as Still from "../packages/core/src/render/still.ts"
import { services } from "./support.ts"

// A frame as a still in each format, from a canvas of this test's: a gradient under a checker a
// pixel fine, which a low quality smears away, in JPEG and in WebP alike.

const width = 64
const height = 64
const channel = (value: number) => Math.max(0, Math.min(255, value))
const pixels = new Uint8Array(width * height * 4)
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const fine = (x + y) % 2 === 0 ? 48 : -48
    pixels.set([channel(x * 4 + fine), channel(y * 4 - fine), channel(255 - x * 2 + fine), 255], (y * width + x) * 4)
  }
}
const frame = Scene.Frame({ width, height, root: Scene.Group({ children: [] }) })
const canvas: Rasterizer.Canvas = {
  rgba: () => Effect.succeed(pixels.slice()),
  png: () => Effect.die("this canvas draws pixels only"),
  svg: () => Effect.die("this canvas draws pixels only"),
}

/** A picture file decoded by FFmpeg, as RGB. */
const rgbOf = Effect.fnUntraced(function* (bytes: Uint8Array, extension: string) {
  const fs = yield* FileSystem.FileSystem
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const file = yield* fs.makeTempFileScoped({ suffix: `.${extension}` })
  yield* fs.writeFile(file, bytes)
  const child = yield* spawner.spawn(
    ChildProcess.make("ffmpeg", ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]),
  )
  const chunks = yield* Stream.runCollect(child.stdout)
  return new Uint8Array([...chunks].flatMap((chunk) => [...chunk]))
}, Effect.scoped)

/** How far apart two pictures are, on average, a channel. */
const distance = (a: Uint8Array, b: Uint8Array) => {
  let sum = 0
  for (let index = 0; index < a.length; index++) sum += Math.abs((a[index] ?? 0) - (b[index] ?? 0))
  return sum / a.length
}

const source = new Uint8Array([...pixels].filter((_, index) => index % 4 !== 3))

describe("a still's preview", () => {
  for (const [format, extension] of [
    ["jpeg", "jpg"],
    ["webp", "webp"],
  ] as const) {
    it.effect(`is the ${format} as written, so a low quality shows`, () =>
      Effect.gen(function* () {
        const drawn = yield* Still.draw(canvas, frame, format, 1)
        const written = yield* rgbOf(drawn.bytes, extension)
        const shown = yield* rgbOf(yield* drawn.preview, "png")
        // At quality 1 the file is far from the frame, and so is the preview, which shows the file:
        // it's apart from it only as much as two decoders are (corte's and FFmpeg's, which rounds
        // its colors a little differently from one build to another), a tenth of how far the
        // file is from the frame.
        expect(distance(written, source)).toBeGreaterThan(20)
        expect(distance(shown, source)).toBeGreaterThan(20)
        expect(distance(shown, written)).toBeLessThan(distance(written, source) / 10)
      }).pipe(Effect.provide(services)),
    )
  }
})
