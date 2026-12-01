import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Cutout } from "../packages/cli/src/cutout.ts"
import { Faces } from "../packages/cli/src/faces.ts"
import { encode } from "../packages/core/src/internal/png.ts"

const onMac = process.platform === "darwin"
const services = Layer.provideMerge(Layer.mergeAll(Cutout.layer, Faces.layer), BunServices.layer)

const size = 256
const red = [220, 40, 30]
const grey = [235, 235, 235]

/** A red disc of radius 60 centered at (128, 140) on light grey, its edge antialiased as a photo's would be. */
const disc = (background = grey) => {
  const rgba = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cover = Math.min(1, Math.max(0, 60.5 - Math.hypot(x - 128, y - 140)))
      rgba.set(
        [...red.map((value, channel) => Math.round(value * cover + (background[channel] ?? 0) * (1 - cover))), 255],
        (y * size + x) * 4,
      )
    }
  }
  return encode({ width: size, height: size, rgba })
}

/** A PNG's pixels, straight RGBA, as FFmpeg decodes them. */
const pixels = Effect.fnUntraced(function* (file: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const raw = `${file}.rgba`
  const code = yield* spawner.exitCode(
    ChildProcess.make("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      "-y",
      "-i",
      file,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      raw,
    ]),
  )
  if (Number(code) !== 0) return yield* Effect.die(`FFmpeg could not read ${file}`)
  return yield* (yield* FileSystem.FileSystem).readFile(raw)
})

describe.runIf(onMac)("corte cutout", () => {
  it.effect(
    "lifts the subject, says where it stood, and keeps the background out of its edge",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const directory = yield* fs.makeTempDirectoryScoped()
        yield* fs.writeFile(`${directory}/disc.png`, disc())
        const cutout = yield* Cutout
        const lifted = yield* cutout.lift({
          input: `${directory}/disc.png`,
          output: `${directory}/out/disc.png`,
          crop: false,
        })
        expect(lifted).toMatchObject({
          width: size,
          height: size,
          subjects: 1,
          output: { x: 0, y: 0, width: size, height: size },
        })
        expect(lifted.box.x).toBeGreaterThanOrEqual(66)
        expect(lifted.box.x + lifted.box.width).toBeLessThanOrEqual(190)

        const rgba = yield* pixels(`${directory}/out/disc.png`)
        const at = (x: number, y: number) => [...rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]
        expect(at(128, 140)).toEqual([...red, 255])
        expect(at(5, 5)[3]).toBe(0)
        // Across the edge, every pixel that shows at all is the subject's red, never the grey behind it.
        const edge = Array.from({ length: 16 }, (_, step) => at(184 + step, 140)).filter(
          ([, , , alpha = 0]) => alpha > 8,
        )
        expect(edge.length).toBeGreaterThan(0)
        for (const [r = 0, g = 0, b = 0] of edge) {
          expect(r - g).toBeGreaterThan(120)
          expect(r - b).toBeGreaterThan(120)
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.effect(
    "crops to the subject, with a margin for its soft edge",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const directory = yield* fs.makeTempDirectoryScoped()
        yield* fs.writeFile(`${directory}/disc.png`, disc())
        const lifted = yield* (yield* Cutout).lift({
          input: `${directory}/disc.png`,
          output: `${directory}/disc-crop.png`,
          crop: true,
        })
        const { box, output } = lifted
        expect(output).toEqual({ x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 })
        const rgba = yield* pixels(`${directory}/disc-crop.png`)
        expect(rgba.length).toBe(output.width * output.height * 4)
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.effect(
    "fails with CutoutFailed when there is nothing to lift",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const directory = yield* fs.makeTempDirectoryScoped()
        yield* fs.writeFile(
          `${directory}/flat.png`,
          encode({ width: 64, height: 64, rgba: new Uint8Array(64 * 64 * 4).fill(200) }),
        )
        const error = yield* Effect.flip(
          (yield* Cutout).lift({ input: `${directory}/flat.png`, output: `${directory}/flat-out.png`, crop: false }),
        )
        expect(error._tag).toBe("CutoutFailed")
        expect(error.message).toMatch(/no subject/)
        expect(yield* fs.exists(`${directory}/flat-out.png`)).toBe(false)
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )
})

describe.runIf(onMac)("faces", () => {
  it.effect(
    "finds no face in a disc, and gives the picture's size as it is seen",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const directory = yield* fs.makeTempDirectoryScoped()
        yield* fs.writeFile(`${directory}/disc.png`, disc())
        expect(yield* (yield* Faces).find(`${directory}/disc.png`)).toEqual({ width: size, height: size, faces: [] })
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )
})
