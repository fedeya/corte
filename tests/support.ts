import * as Png from "../packages/core/src/assets/png.ts"
import { readFileSync } from "node:fs"
import { BunServices } from "@effect/platform-bun"
import { ConfigProvider, Effect, FileSystem, Layer } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { Assets, type Pixels, Scene, Skia } from "corte-video"
import { Rasterizer } from "corte-video/Rasterizer"
import { inter } from "../examples/hello-video/settings.ts"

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

/** What the command provides an entry. */
export const provided = services

/** Inter SemiBold, from a file. */
export const Inter = Assets.font("Inter", inter)
/** JetBrains Mono, from a file, under its own family's name. */
export const Mono = Assets.font(mono.family, mono.path)

/** Inter, the default, and JetBrains Mono. */
export const fonts = { fonts: [Inter, Mono] } satisfies Assets.Options

/** A sample of narrow letters whose ink reveals which face was used. */
export const fontLine = (family?: string) =>
  Scene.Frame({
    width: 320,
    height: 80,
    root: Scene.Group({
      children: [
        Scene.Rect({ at: { x: 0, y: 0 }, width: 320, height: 80, fill: "#000000" }),
        Scene.Text({
          at: { x: 10, y: 55 },
          anchor: { y: "baseline" },
          fontSize: 40,
          fill: "#FFFFFF",
          ...(family === undefined ? {} : { family }),
          text: "iiiiiiii",
        }),
      ],
    }),
  })

/** Skia, as a render draws with it. */
const drawing = Skia.layer.pipe(Layer.provide(BunServices.layer))

/** Skia over these assets, to look at frames: their SVG, their pixels, and where they have ink. */
export const skia = Effect.fnUntraced(function* <Sources extends Pixels.Any = never>(
  options?: Assets.Options<Sources>,
) {
  const format = { fps: 30, width: 1920 }
  return yield* skiaOver(yield* options === undefined ? Assets.load(fonts, format) : Assets.load(options, format))
})

/** Skia over assets already loaded, such as a prepared film's, for as long as the scope is open. */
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
    return { pixels, at, inkColumns, inkRows }
  })
  return { loaded, canvas, look }
})

/** An in-memory PNG for tests that embed or load an image. */
export const solidPng = (width: number, height: number, color: readonly [number, number, number, number]) => {
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < rgba.length; i += 4) rgba.set(color, i)
  return Png.encode({ width, height, rgba })
}
