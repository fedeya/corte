import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Scene, type Rasterizer } from "corte-video"
import * as Still from "../packages/core/src/render/still.ts"
import { services } from "./support.ts"

// A frame as a still in each format, from a canvas of this test's: a smooth gradient, which a low
// quality visibly breaks into blocks.

const width = 64
const height = 64
const gradient = new Uint8Array(width * height * 4)
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) gradient.set([x * 4, y * 4, 255 - x * 2, 255], (y * width + x) * 4)
}
const frame = Scene.Frame({ width, height, root: Scene.Group({ children: [] }) })
const canvas: Rasterizer.Canvas = {
  rgba: () => Effect.succeed(gradient.slice()),
  png: () => Effect.die("this canvas draws pixels only"),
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

const source = new Uint8Array([...gradient].filter((_, index) => index % 4 !== 3))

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
        // At quality 1 the file is far from the frame, and the preview shows the file.
        expect(distance(written, source)).toBeGreaterThan(4)
        expect(distance(shown, written)).toBeLessThan(1.5)
        expect(distance(shown, source)).toBeGreaterThan(4)
      }).pipe(Effect.provide(services)),
    )
  }
})
