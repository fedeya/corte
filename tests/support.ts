import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { BunServices } from "@effect/platform-bun"
import { ConfigProvider, Effect, FileSystem, Layer } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { Assets, Pixels, type Scene, Skia, Speech } from "corte-video"
import { Rasterizer } from "corte-video/Rasterizer"
import { inter } from "../examples/hello-video/settings.ts"
import { nativePlatform } from "../packages/core/src/internal/native.ts"

export const mono = { path: new URL("./fixtures/JetBrainsMono-Medium.ttf", import.meta.url), family: "JetBrains Mono" }

/** HTTP that never reaches the network: tests run offline, and a Google face not cached fails. */
export const offline = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({ request, description: "tests run offline" }),
      }),
    ),
  ),
)

/**
 * Google Fonts as tests see it: each face, `"Inter 700"` or `"Lora 500 italic"`, served from a file
 * here; any other is a face Google doesn't have.
 */
export const google = (faces: Readonly<Record<string, URL>>) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      const respond = (body: string | Uint8Array | null, status: number) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response(body, { status })))
      if (url.hostname === "fonts.gstatic.com") {
        const file = faces[decodeURIComponent(url.pathname.slice(1))]
        return file === undefined ? respond(null, 404) : respond(readFileSync(file), 200)
      }
      const [family = "", axes = ""] = (url.searchParams.get("family") ?? "").split(":")
      const italic = axes.startsWith("ital")
      const face = `${family} ${axes.split(italic ? ",wght@1," : "wght@")[1] ?? ""}${italic ? " italic" : ""}`
      return faces[face] === undefined
        ? respond("Bad Request", 400)
        : respond(
            `@font-face { src: url(https://fonts.gstatic.com/${encodeURIComponent(face)}) format('truetype'); }`,
            200,
          )
    }),
  )

/** Runs with an empty cache of its own, as on a machine that has downloaded no font yet. */
export const withCache = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
    return yield* effect.pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ CORTE_CACHE: directory })),
    )
  })

/** The platform, offline. */
export const services = Layer.merge(BunServices.layer, offline)

/** The platform and corte's GPU, for tests that draw 3D or shaders. */
export const withGpu = Pixels.Gpu.layer.pipe(Layer.provideMerge(services))

/** What the command provides an entry: the platform, the GPU, and the speech models' synthesizer. */
export const provided = Layer.mergeAll(Pixels.Gpu.layer, Speech.layer()).pipe(Layer.provideMerge(services))

/** Inter SemiBold, from a file. */
export const Inter = Assets.font("Inter", inter)
/** JetBrains Mono, from a file, under its own family's name. */
export const Mono = Assets.font(mono.family, mono.path)

/** Inter, the default, and JetBrains Mono. */
export const fonts: Assets.Options = { fonts: [Inter, Mono] }

/** Skia, as a render draws with it. */
const drawing = Skia.layer.pipe(Layer.provide(BunServices.layer))

/** Skia over these assets, to look at frames: their SVG, their pixels, and where they have ink. */
export const skia = Effect.fnUntraced(function* <Sources extends Pixels.Any = never>(
  options?: Assets.Options<Sources>,
) {
  const format = { fps: 30, width: 1920 }
  return yield* skiaOver(yield* options === undefined ? Assets.load(fonts, format) : Assets.load(options, format))
})

/** Skia over assets already loaded, such as a prepared composition's, for as long as the scope is open. */
export const skiaOver = Effect.fnUntraced(function* (loaded: Assets.Loaded) {
  const canvas = yield* Rasterizer.pipe(
    Effect.flatMap((rasterizer) => rasterizer.prepare(loaded)),
    Effect.provide(drawing),
  )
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
    return { svg: yield* canvas.svg(scene), pixels, at, inkColumns, inkRows }
  })
  return { loaded, canvas, look }
})

/**
 * Whether Space's GPU renderer is built here (`bun run build:space`), in its package for this
 * machine's platform. Where it isn't, such as CI without a GPU, tests that draw 3D are skipped.
 */
export const spaceBuild = existsSync(
  fileURLToPath(
    new URL(`../packages/natives/space-${Effect.runSync(nativePlatform)}/corte_space.node`, import.meta.url),
  ),
)
