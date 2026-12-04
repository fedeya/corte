import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { BunServices } from "@effect/platform-bun"
import { Effect, Layer } from "effect"
import { Assets, Pixels, Resvg, type Scene, Speech } from "corte"
import { inter } from "../examples/hello-video/settings.ts"

export const mono = { path: new URL("./fixtures/JetBrainsMono-Medium.ttf", import.meta.url), family: "JetBrains Mono" }

/** The platform and corte's GPU, for tests that draw 3D or shaders. */
export const withGpu = Pixels.Gpu.layer.pipe(Layer.provideMerge(BunServices.layer))

/** What the command provides an entry: the platform, the GPU, and the speech models' synthesizer. */
export const provided = Layer.mergeAll(Pixels.Gpu.layer, Speech.layer()).pipe(Layer.provideMerge(BunServices.layer))

/** Inter, the default, and JetBrains Mono under its own name. */
export const fonts: Assets.Options = { fonts: { Inter: inter, [mono.family]: mono.path }, defaultFont: "Inter" }

/** resvg over these assets, to look at frames: their SVG, their pixels, and where they have ink. */
export const resvg = Effect.fnUntraced(function* <const Sources extends ReadonlyArray<Pixels.Any> = readonly []>(
  options?: Assets.Options<Sources>,
) {
  const format = { fps: 30, width: 1920 }
  return resvgOver(yield* options === undefined ? Assets.load(fonts, format) : Assets.load(options, format))
})

/** resvg over assets already loaded, such as a prepared composition's. */
export const resvgOver = (loaded: Assets.Loaded) => {
  const canvas = Resvg.prepare(loaded)
  const toSvg = Resvg.svg(loaded)
  const look = Effect.fnUntraced(function* (scene: Scene.Frame) {
    const pixels = yield* canvas.rgba(scene)
    const { width, height } = scene
    const at = (x: number, y: number) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)]
    /** Columns with a bright pixel, left to right. */
    const inkColumns = () => {
      const columns: Array<number> = []
      for (let x = 0; x < width; x++) {
        for (let y = 0; y < height; y++) {
          if ((pixels[(y * width + x) * 4] ?? 0) > 128) {
            columns.push(x)
            break
          }
        }
      }
      return columns
    }
    /** Rows with a bright pixel, top to bottom. */
    const inkRows = () => {
      const rows: Array<number> = []
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if ((pixels[(y * width + x) * 4] ?? 0) > 128) {
            rows.push(y)
            break
          }
        }
      }
      return rows
    }
    return { svg: yield* toSvg(scene), pixels, at, inkColumns, inkRows }
  })
  return { loaded, canvas, look }
}

/**
 * Whether Space's GPU renderer is built here: only on macOS ARM64, with `bun run build:space`.
 * Elsewhere, such as Linux CI, tests that draw 3D are skipped.
 */
export const spaceBuild =
  process.platform === "darwin" &&
  process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/space-darwin-arm64/corte_space.node", import.meta.url)))
